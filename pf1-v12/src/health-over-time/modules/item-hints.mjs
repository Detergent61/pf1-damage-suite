import { formatDamageTypes, normalizeBleedConfig } from '../bleed-config.mjs';
import { CFG } from '../config.mjs';
import { getFlagData } from '../../../scripts/shared/flags.js';
import { registerDamageSuiteItemHintProvider } from '../../../scripts/shared/item-hints.js';

function localize(key) {
	return globalThis.game?.i18n?.localize?.(key) ?? key;
}

function format(key, data, fallback) {
	const formatted = globalThis.game?.i18n?.format?.(key, data);
	if (formatted && formatted !== key) return formatted;
	return fallback;
}

function hasItemBooleanFlag(item, flag) {
	if (typeof item?.hasItemBooleanFlag === 'function') return item.hasItemBooleanFlag(flag);
	return item?.system?.flags?.boolean?.has?.(flag) === true;
}

/**
 * @param {Item} item
 * @returns {object[]}
 */
export function getHealthOverTimeItemHintData(item) {
	const bRegen = hasItemBooleanFlag(item, CFG.FLAGS.regen),
		bDot = hasItemBooleanFlag(item, CFG.FLAGS.dot) || hasItemBooleanFlag(item, CFG.LEGACY_FLAGS.bleed),
		bFastHeal = hasItemBooleanFlag(item, CFG.FLAGS.fastHeal);

	if (!bRegen && !bDot && !bFastHeal) return [];

	const itemData = item.system;
	const rawRegen = bRegen ? (getFlagData(item, CFG.id, CFG.FLAGS.regen) ?? itemData.level) : null;
	const rawDotValue = getFlagData(item, CFG.id, CFG.FLAGS.dot) ?? getFlagData(item, CFG.id, CFG.LEGACY_FLAGS.bleed);
	const rawDot = bDot
		? normalizeBleedConfig(rawDotValue, {
			preferBleedType: typeof rawDotValue === 'string' || typeof rawDotValue === 'number',
			fallback: typeof rawDotValue === 'string' || typeof rawDotValue === 'number',
		})
		: null;
	const rawFastHeal = bFastHeal ? (getFlagData(item, CFG.id, CFG.FLAGS.fastHeal) ?? itemData.level) : null;

	const hints = [];
	if (rawRegen) hints.push({
		classes: ['regen'],
		icon: ['fas', 'fa-heartbeat'],
		label: localize('HealthOverTime.ItemHint.Regen'),
		tooltip: format(
			'HealthOverTime.ItemHint.RegenHint',
			{ formula: rawRegen },
			`Regenerate: ${rawRegen}`,
		),
	});
	if (rawFastHeal) hints.push({
		classes: ['regen'],
		icon: ['fas', 'fa-heartbeat'],
		label: localize('HealthOverTime.ItemHint.FastHeal'),
		tooltip: format(
			'HealthOverTime.ItemHint.FastHealHint',
			{ formula: rawFastHeal },
			`Fast Healing: ${rawFastHeal}`,
		),
	});
	if (rawDot?.formula) hints.push({
		classes: ['dot'],
		icon: ['fas', 'fa-tint'],
		label: localize('HealthOverTime.ItemHint.Dot'),
		tooltip: format(
			'HealthOverTime.ItemHint.DotHint',
			{
				formula: rawDot.formula,
				types: rawDot.types.length ? ` (${formatDamageTypes(rawDot.types)})` : '',
			},
			`DoT: ${rawDot.formula}${rawDot.types.length ? ` (${formatDamageTypes(rawDot.types)})` : ''}`,
		),
	});
	return hints;
}

export function createHealthOverTimeItemHints(hintClass, item) {
	return getHealthOverTimeItemHintData(item).map((hint) => hintClass.create(
		hint.label,
		hint.classes,
		{ hint: hint.tooltip, icon: hint.icon },
	));
}

export const healthOverTimeItemHintProvider = {
	id: 'healthOverTime',
	createHints: ({ hintClass, item }) => createHealthOverTimeItemHints(hintClass, item),
};

registerDamageSuiteItemHintProvider(healthOverTimeItemHintProvider);
