import { Tick, outgoingHealing, incomingHealing } from "./periodic.mjs";
import { CFG } from './config.mjs';
import { formatDamageTypes, normalizeBleedConfig, resolveBleedTypes } from './bleed-config.mjs';
import { setDefeated, sanitizeNum } from './common.mjs';
import { getSettings } from './utility.mjs';
import * as chat from './chat.mjs';
import * as data from './data/regen-data.mjs';
import { printRegenLog } from './debug.mjs';
import { Stabilization } from './data/regen-data.mjs';

import { getFlagData } from '../../scripts/shared/flags.js';

class SanityCheckError extends Error { }

const AUTO_BLEED_TYPES = Object.freeze(['bleed']);

function getBiggestChangeInstance(list) {
	return list.reduce((best, current) => {
		if (!current?.isActive) return best;
		if (!best || current.value > best.value) return current;
		return best;
	}, null);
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

	if (CONFIG.statusEffects?.stable && !actor?.statuses?.has?.('stable')) {
		await actor.toggleStatusEffect('stable', { active: true });
	}
}

export function sanityCheck(updateData) {
	const numbers = ['system.attributes.hp.value', 'system.attributes.hp.nonlethal', 'system.attributes.hp.temp'];

	const foundNonNumber = numbers.find(k => k in updateData && !Number.isFinite(updateData[k]));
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
	const tick = new Tick(d);

	const combat = d.combat;

	if (combat) {
		const lastState = getFlagData(actor, CFG.id, CFG.FLAGS.combatState);
		if (lastState?.id === combat.id && lastState?.round === (d.round ?? combat.round)) {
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
				? getFlagData(item, CFG.id, CFG.FLAGS.dot) ?? getFlagData(item, CFG.id, CFG.LEGACY_FLAGS.bleed) ?? item.system.flags?.dictionary?.dot ?? item.system.flags?.dictionary?.bleed
				: getFlagData(item, CFG.id, flag) ?? item.system.flags?.dictionary?.[flag];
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
				await dying.setActive(false);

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


  for (const source of bleedSources) await tick.damage(source);

  const threshold = -(actorData.abilities?.con?.total ?? 0);
  const dead = hp => !tick.useVigor && hp.effective <= threshold;
  d.past.dead = dead(d.past);
  const regen = outgoingHealing(regenSource);
  const fast = settings.autoDefeat && dead(d.post) && !regen ? 0 : outgoingHealing(fastHealSource);
  const healing = regen + fast;
  if (healing > 0) {
    const options = incomingHealing(actor, healing);
    d.status.potential = -options.value;
    await tick.apply(options.value, options);
  }
  d.post.dead = dead(d.post);
  d.diedNow = settings.autoDefeat && d.post.dead && !d.past.dead;
  d.status.dead = d.post.dead;
  d.status.awaken = d.past.effective < d.past.nonlethal && d.post.effective >= d.post.nonlethal;
  if (!await tick.commit()) return;
  if (d.status.update) {
    if (settings.chatcard) msgs.push(await chat.generateCard(d, settings));
    printRegenLog(actor, d, settings);
  }
  if (d.diedNow) {
    if (settings.bleedoutCard) msgs.push(await chat.generateBleedoutCard(d, settings));
    if (d.combatant && !d.combatant.defeated) await setDefeated(d, true);
  }
  if (msgs.length) await ChatMessage.create(msgs);
}
