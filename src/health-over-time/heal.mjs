import { CFG } from './config.mjs';
import { formatDamageTypes, normalizeBleedConfig, resolveBleedTypes } from './bleed-config.mjs';
import { setDefeated, sanitizeNum } from './common.mjs';
import { getSettings } from './utility.mjs';
import * as chat from './chat.mjs';
import * as data from './data/regen-data.mjs';
import { printRegenLog } from './debug.mjs';
import { Stabilization } from './data/regen-data.mjs';
import {
	applyNasHeadlessDamage,
	createPeriodicDamageProfile,
	getNasDamageSourceOptions,
	getNasFastDamageOptions,
	getNasPeriodicDamageOptions,
	getPeriodicDamageRoute,
} from './nas-integration.mjs';
import { applyDirectHealthDamage } from './damage-fast-path.mjs';
import { recordDeferredDamage } from './damage-recorder-integration.mjs';
import { resolvePeriodicDamage } from './periodic-damage-resolver.mjs';
import {
	createPhmContext,
	preparePhmDamage,
	preparePhmHealing,
	preparePhmOutgoingHealing,
} from './phm-integration.mjs';
import { getFlagData, setFlagData } from '../../scripts/shared/flags.js';

class SanityCheckError extends Error { }

const AUTO_BLEED_TYPES = Object.freeze(['bleed']);

function getBiggestChangeInstance(list) {
	return list.reduce((best, current) => {
		if (!current?.isActive) return best;
		if (!best || current.value > best.value) return current;
		return best;
	}, null);
}

function updateBleedStatus(d, before, after) {
	d.status.bleed.temp += Math.max(0, sanitizeNum(before.temp) - sanitizeNum(after.temp));
	d.status.bleed.normal += Math.max(0, sanitizeNum(before.value) - sanitizeNum(after.value));
	d.status.bleed.nonlethal += Math.max(0, sanitizeNum(after.nonlethal) - sanitizeNum(before.nonlethal));
	d.status.bleed.total = d.status.bleed.temp + d.status.bleed.normal + d.status.bleed.nonlethal;
}

function createAutoBleedSource() {
	const instance = new data.HealthChangeInstance(1, 'dying');
	instance.types = [...AUTO_BLEED_TYPES];
	instance.reference = game.i18n.localize('HealthOverTime.Bleed.Auto');
	return instance;
}

function isActorDying(actor, d) {
	return !!(d?.itemFlags?.dying || actor?.statuses?.has?.('dying'));
}

async function applyStabilizedState(actor) {
	if (actor?.statuses?.has?.('dying')) {
		await actor.toggleStatusEffect('dying', { active: false });
	}

	if (CONFIG.statusEffects?.some?.(effect => effect.id === 'stable') && !actor?.statuses?.has?.('stable')) {
		await actor.toggleStatusEffect('stable', { active: true });
	}
}

function getDamageTypeEntries(rawValues) {
	const values = Array.isArray(rawValues)
		? rawValues
		: rawValues instanceof Set
			? [...rawValues]
			: typeof rawValues === 'string'
				? rawValues.split(';')
				: rawValues && typeof rawValues[Symbol.iterator] === 'function'
					? [...rawValues]
				: rawValues == null
					? []
					: [rawValues];

	return values
		.map(value => `${value ?? ''}`.trim())
		.filter(Boolean);
}

function getActorVulnerabilityEntries(actor) {
	const damageVulnerabilities = actor?.system?.traits?.dv;
	if (!damageVulnerabilities) return null;

	const standard = getDamageTypeEntries(damageVulnerabilities.standard);
	const custom = getDamageTypeEntries(damageVulnerabilities.custom);
	if (!standard.length && !custom.length) return null;

	return { standard, custom };
}

function isDamageTimingEnabled() {
	return game.modules.get(CFG.packageId)?.api?.healthOverTime?.debug?.time === true;
}

function getTimestamp() {
	return globalThis.performance?.now?.() ?? Date.now();
}

function logDamageTiming(source, timing) {
	console.debug(CFG.label, '| Damage timing', {
		source: source?.document?.name ?? source?.reference ?? source?.origin ?? 'unknown',
		route: timing.route,
		phm: `${timing.phm.toFixed(2)} ms`,
		nas: `${timing.nas.toFixed(2)} ms`,
		fallback: `${timing.fallback.toFixed(2)} ms`,
		total: `${(getTimestamp() - timing.started).toFixed(2)} ms`,
	});
}

async function applyTypedBleed(d, phmContext) {
	const damageProfile = createPeriodicDamageProfile(d.actor);
	const activeSources = d.bleed.sources.filter(source => source?.isActive).map(source => {
		const types = source.resolvedTypes ??= resolveBleedTypes(source.types, { fallback: false });
		const sourceOptions = getNasDamageSourceOptions(source, d.actor);
		return { source, types, sourceOptions, route: getPeriodicDamageRoute(damageProfile, types, sourceOptions) };
	});
	// NAS reads and writes live HP. A tick must not mix those writes with an
	// uncommitted health snapshot, or the next NAS source discards earlier damage.
	const canDeferUpdate = !damageProfile.useWoundsAndVigor && activeSources.every(entry => entry.route !== 'nas');
	const vulnerabilityEntries = getActorVulnerabilityEntries(d.actor);
	const autoReference = game.i18n.localize('HealthOverTime.Bleed.Auto');
	const timeDamage = isDamageTimingEnabled();
	let deferred = false;

	for (const { source, types, sourceOptions, route } of activeSources) {
		const timing = timeDamage
			? { started: getTimestamp(), route: 'unknown', phm: 0, nas: 0, fallback: 0 }
			: null;
		const before = new data.HealthState(canDeferUpdate ? d.post : d.actor.system.attributes.hp);
		const part = new pf1.models.action.DamagePartModel({
			formula: `${source.value}`,
			types,
		});
		part.value = source.value;
		const reference = source.reference ?? autoReference;
		const phmStarted = timeDamage ? getTimestamp() : 0;
		const prepared = preparePhmDamage(d.actor, source.value, {
			source,
			instances: [part],
			reference,
			interactive: false,
			dialog: false,
		}, phmContext);
		if (timeDamage) timing.phm = getTimestamp() - phmStarted;
		const preparedValue = Math.max(0, Number(prepared.value) || 0);
		const asNonlethal = types.includes('nonlethal');
		const damageOptions = {
			...prepared.options,
			value: preparedValue,
			reduction: 0,
			targets: [d.actor],
			instances: [part],
			asNonlethal,
			reference,
			interactive: false,
			dialog: false,
		};

		if (preparedValue <= 0) {
			if (timeDamage) logDamageTiming(source, timing);
			continue;
		}

		if (timeDamage) timing.route = route;

		if (route === 'nas') {
			Object.assign(
				damageOptions,
				getNasPeriodicDamageOptions(types),
				sourceOptions,
			);
			const nasStarted = timeDamage ? getTimestamp() : 0;
			const nasApplied = await applyNasHeadlessDamage(preparedValue, damageOptions);
			if (timeDamage) timing.nas = getTimestamp() - nasStarted;
			if (nasApplied?.handled) {
				const after = new data.HealthState(d.actor.system.attributes.hp);
				updateBleedStatus(d, before, after);
				d.post = after;
				if (timeDamage) logDamageTiming(source, timing);
				continue;
			}
		}

		const fallbackStarted = timeDamage ? getTimestamp() : 0;
		let resolvedValue = preparedValue;
		let resolvedAsNonlethal = asNonlethal;
		let resolvedInstances = [part];

		if (route !== 'direct') {
			const target = resolvePeriodicDamage(d.actor, {
				value: preparedValue,
				types,
				instances: [part],
				profile: damageProfile,
				vulnerabilityEntries,
			});
			resolvedValue = Math.max(0, Number(target.value) || 0);
			resolvedInstances = target.instances ?? resolvedInstances;
			resolvedAsNonlethal = target.asNonlethal ?? resolvedAsNonlethal;
		}

		const fastOptions = {
			...damageOptions,
			...sourceOptions,
			...getNasFastDamageOptions(),
			value: resolvedValue,
			ratio: 1,
			reduction: 0,
			instances: resolvedInstances,
			asNonlethal: resolvedAsNonlethal,
		};

		let after;
		if (resolvedValue > 0 && canDeferUpdate) {
			const applied = applyDirectHealthDamage(d.actor, d.post, resolvedValue, fastOptions);
			after = new data.HealthState(d.post);
			if (applied) await recordDeferredDamage(d.actor, before, after, fastOptions);
			deferred = true;
		}
		else {
			if (resolvedValue > 0) {
				await d.actor.applyDamage(resolvedValue, fastOptions);
			}
			after = new data.HealthState(d.actor.system.attributes.hp);
			d.post = after;
		}
		if (timeDamage) timing.fallback = getTimestamp() - fallbackStarted;

		updateBleedStatus(d, before, after);
		d.post = after;
		if (timeDamage) logDamageTiming(source, timing);
	}

	return { deferred, damageProfile };
}

export function sanityCheck(updateData) {
	const numbers = ['system.attributes.hp.value', 'system.attributes.hp.nonlethal', 'system.attributes.hp.temp'];

	const foundNonNumber = numbers.find(k => k in updateData && typeof updateData[k] !== 'number');
	if (foundNonNumber) {
		const et = new Error(); // for adjusting line number
		console.error('ERROR', foundNonNumber, updateData[foundNonNumber]);
		throw new SanityCheckError('Health Over Time: Internal Error: Sanity check failed', undefined, et.lineNumber - 1);
	}
}

/**
 * @param {Actor} actor
 * @param {number} delta
 * @param {import("./data/state-data.mjs").HealthOverTimeState} d
 */
export async function healTick(d) {
	const actor = d.actor;
	if (actor.hasPlayerOwner) {
		// Process with player owner if they exist
		const owner = actor.activeOwner;
		if (owner && owner.id !== game.user.id)
			return;
	}

	const settings = getSettings();
	const phmContext = createPhmContext();

	const combat = d.combat;

	if (combat) {
		const lastState = getFlagData(actor, CFG.id, CFG.FLAGS.combatState);
		if (lastState?.id === combat.id && lastState?.round === combat.round) {
			console.warn(CFG.label, `| Already applied to ${actor.name} this round.`);
			d.status.nop = true;
			d.status.repeat = true;
			return;
		}
	}

	// Sanitize PF1 data
	d.past.value = sanitizeNum(d.past.value);
	d.past.temp = sanitizeNum(d.past.temp);
	d.past.nonlethal = sanitizeNum(d.past.nonlethal);

	const actorData = actor.system;

	// --- Collect data ---
	try {
		if (settings.debug) {
			console.log('Actor:', actor.name, `[${actor.id}]\n`, actor);
		}

		d.past.bleeding = d.conditions.bleeding = d.itemFlags.bleeding;
		d.past.staggered = d.conditions.staggered = actor.statuses.has('staggered');

		d.regen.actor.parse(actorData.traits?.regen, settings, 'actor');
		if (d.regen.actor.value) {
			d.regen.sources.push(new data.HealthChangeInstance(d.regen.actor.value, 'actor'));
		}

		d.fastheal.actor.parse(actorData.traits?.fastHealing, settings, 'actor');
		if (d.fastheal.actor.value) {
			d.fastheal.sources.push(new data.HealthChangeInstance(d.fastheal.actor.value, 'actor'));
		}

		async function addToHoTList(flag, iw, sources) {
			const item = iw.document;
			const raw = flag === CFG.FLAGS.dot
				? getFlagData(item, CFG.id, CFG.FLAGS.dot) ?? getFlagData(item, CFG.id, CFG.LEGACY_FLAGS.bleed)
				: getFlagData(item, CFG.id, flag);
			const bleedConfig = flag === CFG.FLAGS.dot
				? normalizeBleedConfig(raw, {
					preferBleedType: typeof raw === 'string' || typeof raw === 'number',
					fallback: typeof raw === 'string' || typeof raw === 'number',
				})
				: null;
			const formula = flag === CFG.FLAGS.dot
				? bleedConfig.formula || `${item.system.level || 0}`
				: raw || `${item.system.level || 0}`;

			const instance = new data.HealthChangeInstance(formula, item.id, iw);
			if (flag === CFG.FLAGS.dot) {
				instance.types = bleedConfig.types;
				instance.reference = item.name;
			}
			if (!instance.possiblyValid) return;

			const r = await instance.parse();
			if (r.isActive) sources.push(r);
		};

		// Parse sources
		const sourcePromises = [];
		for (const iw of d.items.regen) {
			sourcePromises.push(addToHoTList(CFG.FLAGS.regen, iw, d.regen.sources));
		}
		for (const iw of d.items.fastHeal) {
			sourcePromises.push(addToHoTList(CFG.FLAGS.fastHeal, iw, d.fastheal.sources));
		}
		for (const iw of d.items[CFG.FLAGS.dot]) {
			sourcePromises.push(addToHoTList(CFG.FLAGS.dot, iw, d.bleed.sources));
		}
		await Promise.all(sourcePromises);

		if (settings.debug) {
			console.log('Initial state:', foundry.utils.deepClone(d));
		}
	}
	finally {
		if (settings.debug) {
			console.groupEnd();
		}
	}

	// if (!token.actorLink) return; // don't handle unlinked tokens
	// TODO: Hook into options.advanceTime if it's ever used?
	// --- Process everything ---

	const msgs = [];

	// Dying condition treatment
	if (isActorDying(actor, d)) {
		d.status.dying = true;

		if (settings.autoStabilize) {
			d.stabilization = new Stabilization(10 - d.post.value);

			// Stabilize
			await d.stabilization.stabilize(actor);

			if (settings.stabilizeCard && d.stabilization.roll) {
				msgs.push(await chat.generateStabilizationCard(d, settings));
			}
		}

		// Apply bleeding damage
		if (settings.autoBleed && !d.stabilization?.stabilized) {
			d.bleed.sources.push(createAutoBleedSource());
		}

		// Disable dying buff if successfully stabilized
		if (settings.autoStabilize && d.stabilization.stabilized) {
			const dyingSources = actor.itemFlags.boolean.dying?.sources ?? [];
			for (const dying of dyingSources)
				dying.setActive(false);

			await applyStabilizedState(actor);
		}
	}

	// --- Regeneration & Fast Healing ---
	// Configure
	const regenSource = getBiggestChangeInstance(d.regen.sources);
	const fastHealSource = getBiggestChangeInstance(d.fastheal.sources);
	const bleedSources = d.bleed.sources.filter(source => source?.isActive);

	d.regen.value.increase(sanitizeNum(regenSource?.value));
	d.fastheal.value.increase(sanitizeNum(fastHealSource?.value));
	d.bleed.sources = bleedSources;
	for (const source of bleedSources) {
		d.bleed.value.adjust(sanitizeNum(source?.value));
	}
	const bleedTypeIds = new Set();
	for (const source of bleedSources) {
		source.resolvedTypes ??= resolveBleedTypes(source?.types, { fallback: false });
		for (const typeId of source.resolvedTypes) bleedTypeIds.add(typeId);
	}
	d.status.bleed.typesLabel = formatDamageTypes([...bleedTypeIds]);

	d.status.effective = {
		regen: d.regen.value.isActive ? d.regen.value : null,
		fastheal: d.fastheal.value.isActive ? d.fastheal.value : null,
		bleed: d.bleed.value.isActive ? d.bleed.value : null,
	};

	// Apply bleed through PF1's normal typed damage flow.
	let bleedResult = null;
	if (d.bleed.value.isActive) {
		d.status.bleed.temp = 0;
		d.status.bleed.normal = 0;
		d.status.bleed.nonlethal = 0;
		d.status.bleed.total = 0;
		bleedResult = await applyTypedBleed(d, phmContext);
	}

	// REGEN & FASTHEAL
	let leftoverHealing = d.regen.value.volume; // ADD IN REGEN

	d.past.dead = d.past.effective <= -actorData.abilities.con.total;

	// Check if auto-defeat conditions apply
	// BUG: This works only on bleed of 1
	if (settings.autoDefeat) {
		const newCurHP = d.post.effective + leftoverHealing;
		d.post.dead = newCurHP <= -actorData.abilities.con.total;
		d.diedNow = d.post.dead && d.past.dead !== d.post.dead;
	}

	// Check if character died from bleed
	if (d.post.dead && !d.diedNow && d.regen.value.volume <= 0) {
		if (bleedResult?.deferred) {
			const liveState = new data.HealthState(actor.system.attributes.hp);
			const deferredUpdate = {};
			if (d.post.nonlethal !== liveState.nonlethal) {
				deferredUpdate['system.attributes.hp.nonlethal'] = d.post.nonlethal;
			}
			if (d.post.value !== liveState.value) {
				deferredUpdate['system.attributes.hp.value'] = d.post.value;
			}
			if (d.post.temp !== liveState.temp) {
				deferredUpdate['system.attributes.hp.temp'] = d.post.temp;
			}
			sanityCheck(deferredUpdate);
			if (Object.keys(deferredUpdate).length) await actor.update(deferredUpdate);
			bleedResult.deferred = false;
		}
		if (settings.debug) {
			console.debug(CFG.label, '|', actor.name, `[${actor.id}]`, 'was found dead.');
		}
		d.status.dead = true;
		// Should be marked defeated but isn't?
		d.status.nop = true;
		return; // They're kinda dead
	}

	// Add in fast healing
	// Fast healing does not work when dead
	if (d.regen.value.volume > 0) {
		const preparedRegen = preparePhmOutgoingHealing(
			regenSource,
			-d.regen.value.volume,
			{},
			phmContext,
		);
		leftoverHealing = Math.max(0, -preparedRegen.value);
	}
	if (!d.post.dead && d.fastheal.value.volume > 0) {
		const preparedFastHeal = preparePhmOutgoingHealing(
			fastHealSource,
			-d.fastheal.value.volume,
			{},
			phmContext,
		);
		leftoverHealing += Math.max(0, -preparedFastHeal.value);
	}

	const updateData = {};
	let phmAppliedDamage = 0;

	if (leftoverHealing > 0) {
		const prepared = preparePhmHealing(actor, -leftoverHealing, {}, phmContext);
		if (prepared.value > 0) {
			phmAppliedDamage = prepared.value;
			if (bleedResult?.deferred && !bleedResult.damageProfile?.useWoundsAndVigor) {
				const before = new data.HealthState(d.post);
				const directOptions = {
					...prepared.options,
					...getNasFastDamageOptions(),
				};
				const applied = applyDirectHealthDamage(actor, d.post, phmAppliedDamage, directOptions);
				if (applied) await recordDeferredDamage(actor, before, new data.HealthState(d.post), directOptions);
			}
			else {
				await actor.applyDamage(phmAppliedDamage, prepared.options);
				d.post = new data.HealthState(actor.system.attributes.hp);
			}
			leftoverHealing = 0;
		}
		else {
			leftoverHealing = Math.max(0, -prepared.value);
		}
	}

	// Figure out if they have actually any fast healing or regeneration to do.
	if (
		!phmAppliedDamage &&
		leftoverHealing == 0 &&
		!d.itemFlags.any &&
		!d.stabilization?.roll &&
		!bleedResult?.deferred
	) {
		if (settings.debug) {
			console.debug(CFG.label, '|', actor.name, `[${actor.id}]`, 'is a sad puppy and gets no cookie.');
		}
		d.status.nop = true;
	}
	else {
		d.status.potential = phmAppliedDamage ? -phmAppliedDamage : leftoverHealing;

		if (!phmAppliedDamage) {
			// Apply regeneration
			// Nonlethal healing
			if (d.past.nonlethal > 0) {
				const v = d.post.nonlethal;
				d.post.nonlethal -= leftoverHealing;
				if (d.post.nonlethal < 0)
					d.post.nonlethal = 0;
				leftoverHealing -= d.past.nonlethal - v;
			}

			// Normal health healing
			if (d.post.value < d.past.max) {
				const v = d.post.value;
				d.post.value += leftoverHealing;
				if (d.post.value > d.post.max)
					d.post.value = d.post.max;
				leftoverHealing = d.post.value - v;
			}
		}

		// --- Update Actor ---
		if (!d.post.valid) {
			console.error(CFG.label, '| SOMETHING WENT WRONG:', actor.name, d);
			d.status.error = true;
			return;
		}

		const liveState = new data.HealthState(actor.system.attributes.hp);

		// Update HP
		if (d.post.nonlethal !== liveState.nonlethal)
			updateData['system.attributes.hp.nonlethal'] = d.post.nonlethal;
		if (d.post.value !== liveState.value)
			updateData['system.attributes.hp.value'] = d.post.value;
		if (d.post.temp !== liveState.temp)
			updateData['system.attributes.hp.temp'] = d.post.temp;

		sanityCheck(updateData);

		d.delta.value = d.post.value - d.past.value;
		d.delta.nonlethal = -(d.past.nonlethal - d.post.nonlethal);
		d.delta.temp = d.post.temp - d.past.temp;

		// setFlag replacement to avoid effective double update
		if (combat) {
			updateData[`flags.${CFG.id}.${CFG.FLAGS.combatState}`] = { id: combat.id, round: combat.round };
		}

		if (d.delta.value !== 0 || d.delta.temp !== 0 || d.delta.nonlethal !== 0) {
			d.status.awaken = d.past.effective < d.past.nonlethal && d.post.effective >= d.post.nonlethal;
			d.status.leftover = leftoverHealing;
			d.status.update = true;
		}
	}

	// TODO: Move output and updates out so it can be batched for long duration heals

	if (d.status.update) {
		d.updateData = updateData;
		if (Object.keys(updateData).length)
			await actor.update(updateData);

		if (d.combatant && d.combat) {
			await setFlagData(d.combatant, CFG.id, 'last', { round: d.combat.round, turn: d.combat.turn });
		}

		// Print a chatcard about the changes
		if (settings.chatcard) {
			msgs.push(await chat.generateCard(d, settings));
		}

		printRegenLog(actor, d, settings);
	}

	if (d.diedNow) {
		// Bled out chat card
		if (settings.bleedoutCard) {
			msgs.push(await chat.generateBleedoutCard(d, settings));
		}

		// Automatic defeat
		if (settings.autoDefeat && !d.combatant.defeated) {
			await setDefeated(d, true);
		}
	}

	if (msgs.length)
		await ChatMessage.create(msgs);
};
