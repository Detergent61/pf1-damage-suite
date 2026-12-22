import { CFG } from './config.mjs';

const NAS_ID = 'nevelas-automation-suite';
const NAS_DAMAGE_MODULE_PATH = `modules/${NAS_ID}/src/features/automation/damage/systemApplyDamage.js`;
const NAS_REACTIVE_FLAGS = 'itemReactiveEffects';

let damageModulePromise = null;
let warnedImportFailure = false;
let warnedApplyFailure = false;

function warnApplyFailure(err, { fallback = true } = {}) {
	const suffix = fallback
		? 'falling back to PF1 damage.'
		: 'NAS already accepted the damage tick, so PF1 fallback will be skipped to avoid duplicate damage.';
	if (!warnedApplyFailure) {
		console.warn(`${CFG.label} | NAS damage automation failed; ${suffix}`, err);
		warnedApplyFailure = true;
	}
	else {
		console.debug(`${CFG.label} | NAS damage automation failed.`, err);
	}
}

function isNasDamageAutomationEnabled() {
	if (game.modules.get(NAS_ID)?.active !== true) return false;

	const key = `${NAS_ID}.enableDamageAutomation`;
	if (game.settings.settings?.has?.(key) === false) return false;

	try {
		return game.settings.get(NAS_ID, 'enableDamageAutomation') === true;
	}
	catch (_err) {
		return false;
	}
}

function getSetting(moduleId, key, fallback = false) {
	try {
		return game.settings.get(moduleId, key);
	}
	catch (_err) {
		return fallback;
	}
}

function collectionHasEntries(value) {
	if (value == null) return false;
	if (typeof value === 'number') return Number.isFinite(value) && value > 0;
	if (typeof value === 'string') return value.trim().length > 0;
	if (Array.isArray(value) && value.length > 0) return true;
	if ((value instanceof Set || value instanceof Map) && value.size > 0) return true;
	if (typeof value.size === 'number' && value.size > 0) return true;
	if (typeof value.length === 'number' && value.length > 0) return true;

	if (typeof value === 'object') {
		return collectionHasEntries(value.standard) ||
			collectionHasEntries(value.custom) ||
			collectionHasEntries(value.value) ||
			collectionHasEntries(value.values) ||
			collectionHasEntries(value.total);
	}

	return false;
}

function actorHasPf1DamageDefenses(actor, defenses) {
	if (defenses) {
		return collectionHasEntries(defenses.dr) ||
			collectionHasEntries(defenses.er) ||
			collectionHasEntries(defenses.eres) ||
			collectionHasEntries(defenses.di) ||
			collectionHasEntries(defenses.dv) ||
			collectionHasEntries(defenses.h);
	}

	const traits = actor?.system?.traits ?? {};
	return collectionHasEntries(traits.dr) ||
		collectionHasEntries(traits.eres) ||
		collectionHasEntries(traits.di) ||
		collectionHasEntries(traits.dv) ||
		collectionHasEntries(traits.hardness);
}

function actorHasNasDamagePoolData(actor) {
	for (const item of actor?.items ?? []) {
		const reactive = item?.flags?.[NAS_ID]?.[NAS_REACTIVE_FLAGS];
		if (reactive?.absorption || reactive?.temporaryHp) return true;
	}
	return false;
}

function actorUsesWoundsAndVigor(actor) {
	const healthConfig = getSetting('pf1', 'healthConfig', null);
	if (typeof healthConfig?.getActorConfig !== 'function') return true;
	try {
		return healthConfig.getActorConfig(actor)?.rules?.useWoundsAndVigor === true;
	}
	catch (_err) {
		return true;
	}
}

function isNasAbilityDamageType(typeId) {
	const type = pf1?.registry?.damageTypes?.get?.(typeId);
	return type?.flags?.[NAS_ID]?.vsAbility === true;
}

/**
 * Snapshot the actor-wide decisions used by every periodic damage source in a
 * tick. This intentionally avoids a long-lived cache: actor preparation may
 * replace traits after any health update.
 */
export function createPeriodicDamageProfile(actor) {
	const nasEnabled = isNasDamageAutomationEnabled();
	let defenses = null;
	let defensesUnknown = false;
	try {
		defenses = actor?.getDefenses?.() ?? null;
	}
	catch (_err) {
		defensesUnknown = true;
	}

	return {
		actor,
		defenses,
		defensesUnknown,
		nasEnabled,
		hasPf1Defenses: defensesUnknown || actorHasPf1DamageDefenses(actor, defenses),
		hasNasDamagePools: nasEnabled && actorHasNasDamagePoolData(actor),
		massiveDamage: nasEnabled && getSetting(NAS_ID, 'massiveDamage', false) === true,
		useWoundsAndVigor: actorUsesWoundsAndVigor(actor),
	};
}

/**
 * Select the least expensive damage path that retains the features relevant
 * to this source and target.
 *
 * @returns {'direct'|'pf1'|'nas'}
 */
export function getPeriodicDamageRoute(profile, types, sourceOptions = {}) {
	const hasNasSource = !!(sourceOptions.action || sourceOptions.item || sourceOptions.message);
	let requiresNas = profile?.nasEnabled && (
		profile.hasPf1Defenses ||
		profile.hasNasDamagePools ||
		profile.massiveDamage ||
		hasNasSource
	);

	if (!requiresNas && profile?.nasEnabled) {
		for (const typeId of Array.isArray(types) || types instanceof Set ? types : []) {
			if (isPrecisionDamageType(typeId) || isNasAbilityDamageType(typeId)) {
				requiresNas = true;
				break;
			}
		}
	}

	if (requiresNas) return 'nas';
	return profile?.hasPf1Defenses ? 'pf1' : 'direct';
}

export function getNasFastDamageOptions() {
	return {
		// The fast path is selected only after proving these NAS features do
		// not apply. Marking them complete prevents the ActorPF wrapper from
		// rescanning every owned item.
		_nasReactiveEffect: true,
		_nasFortificationApplied: true,
		_nasAbsorptionApplied: true,
		_nasTemporaryHpApplied: true,
	};
}

function moduleRoute(path) {
	const normalized = String(path ?? '').replace(/^\/+/, '');
	const route = foundry.utils.getRoute?.(normalized) ?? `/${normalized}`;
	return route.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(route) ? route : `/${route}`;
}

async function getNasDamageModule() {
	if (!isNasDamageAutomationEnabled()) return null;

	damageModulePromise ??= import(moduleRoute(NAS_DAMAGE_MODULE_PATH));

	try {
		const module = await damageModulePromise;
		return typeof module?.applyNasHeadlessDamage === 'function' ? module : null;
	}
	catch (err) {
		damageModulePromise = null;
		if (!warnedImportFailure) {
			console.warn(`${CFG.label} | NAS damage automation could not be loaded; falling back to PF1 damage.`, err);
			warnedImportFailure = true;
		}
		return null;
	}
}

async function settleNasResult(applied) {
	if (applied?.result && typeof applied.result.then === 'function') {
		try {
			applied.result = await applied.result;
		}
		catch (err) {
			warnApplyFailure(err, { fallback: false });
			return { ...applied, handled: true, error: err };
		}
	}
	return applied;
}

export async function applyNasHeadlessDamage(value, options = {}) {
	const module = await getNasDamageModule();
	if (!module) return { handled: false };

	try {
		return await settleNasResult(await module.applyNasHeadlessDamage(value, options));
	}
	catch (err) {
		warnApplyFailure(err);
		return { handled: false, error: err };
	}
}

export function preloadNasDamageModule() {
	return getNasDamageModule();
}

function fromUuidSyncSafe(uuid) {
	if (!uuid || typeof uuid !== 'string') return null;

	try {
		return foundry.utils.fromUuidSync?.(uuid) ?? globalThis.fromUuidSync?.(uuid) ?? null;
	}
	catch (_err) {
		return null;
	}
}

function getSourceItem(source, targetActor) {
	const sourceDocument = source?.document;
	if (sourceDocument?.documentName === 'Item') return sourceDocument;

	const origin = String(source?.origin ?? '').trim();
	if (!origin) return null;

	const ownedItem = targetActor?.items?.get?.(origin);
	if (ownedItem) return ownedItem;

	const document = fromUuidSyncSafe(origin);
	return document?.documentName === 'Item' ? document : null;
}

function isPrecisionDamageType(typeId) {
	const normalized = String(typeId ?? '').trim().toLowerCase();
	if (!normalized) return false;
	if (normalized === 'precision') return true;

	const type = pf1?.registry?.damageTypes?.get?.(typeId);
	return [type?.id, type?.name, type?.shortName]
		.some(value => String(value ?? '').trim().toLowerCase() === 'precision');
}

export function getNasPeriodicDamageOptions(types) {
	const values = Array.isArray(types) || types instanceof Set ? types : [];
	const options = {
		// A periodic tick has a damage source, but it is not a new attack hit.
		// Without this marker, supplying Source Link attribution for PHM also
		// makes NAS run its on-hit/on-struck pipeline for every tick.
		_nasReactiveEffect: true,
	};

	// NAS fortification only changes critical or precision damage. Periodic
	// damage has no critical component, so ordinary typed ticks can skip both
	// of NAS's granted-defense scans without changing the resolved damage.
	let hasPrecision = false;
	for (const typeId of values) {
		if (isPrecisionDamageType(typeId)) {
			hasPrecision = true;
			break;
		}
	}
	if (!hasPrecision) {
		options._nasFortificationApplied = true;
	}
	return options;
}

export function getNasDamageSourceOptions(source, targetActor) {
	const sourceItem = getSourceItem(source, targetActor);
	const sourceActor = sourceItem?.actor ?? null;

	// HoT source items are usually owned by the damaged actor. Passing those to NAS
	// would make reactive "attacker" effects point back at the target.
	if (!sourceActor || sourceActor.uuid === targetActor?.uuid) return {};

	const action = sourceItem.defaultAction ?? null;
	return action ? { action } : { item: sourceItem };
}
