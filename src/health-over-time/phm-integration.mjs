import { resolveLinkedSourceActor } from './source-link-integration.mjs';
import { SUITE_MODULE_ID } from '../../scripts/shared/module-ids.js';

const NAS_ID = 'nevelas-automation-suite';

let itemModifierUsageCache = new WeakMap();

function getPhmApi() {
	const suite = game.modules.get(SUITE_MODULE_ID);
	if (suite?.active !== true || game.modules.get(NAS_ID)?.active !== true) return null;
	return suite.api?.phm ?? null;
}

function isNasDamageAutomationEnabled() {
	try {
		return game.settings.get(NAS_ID, 'enableDamageAutomation') === true;
	}
	catch (_err) {
		return false;
	}
}

export function createPhmContext() {
	const api = getPhmApi();
	return {
		api,
		nasDamageEnabled: !!api && isNasDamageAutomationEnabled(),
	};
}

function normalizePrepared(result, value, options) {
	return {
		value: Number.isFinite(Number(result?.value)) ? Number(result.value) : value,
		options: result?.options ?? options,
	};
}

function resolveSourceItem(source) {
	const document = source?.document;
	return document?.documentName === 'Item' ? document : null;
}

function isZeroFormula(formula) {
	if (typeof formula === 'number') return !Number.isFinite(formula) || formula === 0;
	if (typeof formula !== 'string') return true;
	const normalized = formula.trim();
	return !normalized || /^[+-]?(?:0+(?:\.0*)?|\.0+)$/.test(normalized);
}

function getItemModifierUsage(api, item) {
	if (!item) return null;

	const cached = itemModifierUsageCache.get(item);
	if (cached?.api === api) return cached;

	let formulas;
	try {
		formulas = api?.getItemModifierFormulas?.(item);
	}
	catch (_err) {
		formulas = null;
	}

	// Older PHM APIs cannot expose their item configuration. Preserve their
	// behavior by conservatively treating the item as configured.
	const usage = {
		api,
		damage: formulas ? !isZeroFormula(formulas.itemDamage) : true,
		healing: formulas ? !isZeroFormula(formulas.itemHealing) : true,
	};
	itemModifierUsageCache.set(item, usage);
	return usage;
}

function clearItemModifierUsage(item) {
	if (item && typeof item === 'object') itemModifierUsageCache.delete(item);
}

function clearAllItemModifierUsage() {
	itemModifierUsageCache = new WeakMap();
}

function registerItemModifierCacheHooks() {
	if (!globalThis.Hooks?.on) return;
	Hooks.on('updateItem', clearItemModifierUsage);
	Hooks.on('deleteItem', clearItemModifierUsage);
	Hooks.on('deleteActor', clearAllItemModifierUsage);
}

function withoutSourceItem(options) {
	if (!Object.prototype.hasOwnProperty.call(options ?? {}, '_pf1PhmSourceItem')) {
		return options;
	}
	const { _pf1PhmSourceItem: _sourceItem, ...remaining } = options;
	return remaining;
}

function getContext(context) {
	return context ?? createPhmContext();
}

/**
 * Apply PHM's outgoing and incoming damage modifiers before PF1 defenses.
 *
 * @param {Actor} actor
 * @param {number} value
 * @param {object} options
 * @param {import("./data/regen-data.mjs").HealthChangeInstance|null} [options.source]
 * @param {Actor|null} [options.sourceActor] Explicit Source Link actor.
 * @param {{api: object|null, nasDamageEnabled: boolean}|null} [context]
 */
export function preparePhmDamage(actor, value, options = {}, context = null) {
	const { api, nasDamageEnabled } = getContext(context);
	const { source = null, sourceActor: explicitSourceActor = null, ...healthOptions } = options;
	let prepared = {
		value,
		options: { ...healthOptions, value, isHealing: false },
	};
	if (!api || !nasDamageEnabled) return prepared;

	const sourceActor = explicitSourceActor ?? resolveLinkedSourceActor(source);
	const sourceItem = resolveSourceItem(source);
	const itemModifierApplies = getItemModifierUsage(api, sourceItem)?.damage === true;
	if (itemModifierApplies) {
		prepared.options._pf1PhmSourceItem = sourceItem;
	}
	else if (sourceItem) {
		prepared.options._pf1PhmItemPrepared = true;
	}

	if (
		(sourceActor || itemModifierApplies) &&
		typeof api.prepareOutgoingDamageInput === 'function'
	) {
		prepared = normalizePrepared(
			api.prepareOutgoingDamageInput(sourceActor, prepared.value, prepared.options),
			prepared.value,
			prepared.options,
		);
		prepared.options = withoutSourceItem(prepared.options);
	}

	if (typeof api.prepareNasHealthInput === 'function') {
		prepared = normalizePrepared(
			api.prepareNasHealthInput(actor, prepared.value, prepared.options),
			prepared.value,
			prepared.options,
		);
	}

	return prepared;
}

/**
 * Apply PHM's outgoing healing modifier for an explicitly resolved source.
 *
 * @param {Actor|import("./data/regen-data.mjs").HealthChangeInstance|null} source
 * @param {number} value
 * @param {object} options
 * @param {{api: object|null, nasDamageEnabled: boolean}|null} [context]
 */
export function preparePhmOutgoingHealing(source, value, options = {}, context = null) {
	const { api } = getContext(context);
	let prepared = {
		value,
		options: { ...options, value, isHealing: true, healing: true },
	};
	if (!api || typeof api.prepareOutgoingHealingInput !== 'function') {
		return prepared;
	}

	const sourceActor = source?.documentName === 'Actor'
		? source
		: resolveLinkedSourceActor(source);
	const sourceItem = source?.documentName === 'Actor'
		? null
		: resolveSourceItem(source);
	const itemModifierApplies = getItemModifierUsage(api, sourceItem)?.healing === true;
	if (itemModifierApplies) {
		prepared.options._pf1PhmSourceItem = sourceItem;
	}
	else if (sourceItem) {
		prepared.options._pf1PhmItemPrepared = true;
	}
	if (!sourceActor && !itemModifierApplies) return prepared;

	prepared = normalizePrepared(
		api.prepareOutgoingHealingInput(sourceActor, prepared.value, prepared.options),
		prepared.value,
		prepared.options,
	);
	prepared.options = withoutSourceItem(prepared.options);
	return prepared;
}

/**
 * Apply PHM's incoming healing modifier and healing conditions.
 *
 * The returned value remains signed: negative heals and positive values deal
 * damage when PHM converts healing through the Decaying condition.
 *
 * @param {Actor} actor
 * @param {number} value
 * @param {object} options
 * @param {{api: object|null, nasDamageEnabled: boolean}|null} [context]
 */
export function preparePhmHealing(actor, value, options = {}, context = null) {
	const { api } = getContext(context);
	let prepared = {
		value,
		options: { ...options, value, isHealing: true, healing: true },
	};
	if (!api) return prepared;

	if (typeof api.prepareNasHealthInput === 'function') {
		prepared = normalizePrepared(
			api.prepareNasHealthInput(actor, prepared.value, prepared.options),
			prepared.value,
			prepared.options,
		);
	}

	prepared.options.value = prepared.value;
	if (typeof api.applyHealingConditions === 'function') {
		api.applyHealingConditions(actor, prepared.options);
		prepared.value = Number(prepared.options.value);
	}

	if (!Number.isFinite(prepared.value)) prepared.value = value;
	return prepared;
}

registerItemModifierCacheHooks();
