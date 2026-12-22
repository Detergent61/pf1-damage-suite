const DEFAULT_BLEED_TYPE = 'bleed';
const DEFAULT_UNDEFINED_TYPE = 'undefined';
const DEFAULT_UNTYPED_TYPE = 'untyped';

export function getDefaultBleedTypes() {
	return pf1?.registry?.damageTypes?.has(DEFAULT_BLEED_TYPE) ? [DEFAULT_BLEED_TYPE] : [];
}

export function getUndefinedDamageTypes() {
	return pf1?.registry?.damageTypes?.has(DEFAULT_UNDEFINED_TYPE) ? [DEFAULT_UNDEFINED_TYPE] : [];
}

export function getUntypedDamageTypes() {
	return pf1?.registry?.damageTypes?.has(DEFAULT_UNTYPED_TYPE) ? [DEFAULT_UNTYPED_TYPE] : [];
}

export function normalizeDamageTypes(types) {
	const values = Array.isArray(types) ? types : types instanceof Set ? [...types] : [];

	return [...new Set(values
		.flatMap(type => typeof type === 'string' ? type.split(';') : [])
		.map(type => type.trim())
		.filter(type => !!type))];
}

export function resolveBleedTypes(types, { preferBleedType = false, fallback = true } = {}) {
	const normalized = normalizeDamageTypes(types);
	if (normalized.length) return normalized;
	if (!fallback) return normalized;

	if (preferBleedType) {
		const defaults = getDefaultBleedTypes();
		if (defaults.length) return defaults;
	}

	const undefinedTypes = getUndefinedDamageTypes();
	if (undefinedTypes.length) return undefinedTypes;

	return getUntypedDamageTypes();
}

export function normalizeBleedConfig(raw, { preferBleedType = false, fallback = true } = {}) {
	if (typeof raw === 'number') {
		raw = `${raw}`;
	}

	if (typeof raw === 'string') {
		return {
			formula: raw.trim(),
			types: resolveBleedTypes([], { preferBleedType, fallback }),
		};
	}

	if (!raw || typeof raw !== 'object') {
		return {
			formula: '',
			types: resolveBleedTypes([], { preferBleedType, fallback }),
		};
	}

	const rawTypes = raw.types ?? (() => {
		if (!raw.type) return undefined;

		const values = raw.type?.values ?? [];
		const custom = typeof raw.type?.custom === 'string'
			? raw.type.custom.split(';').map(type => type.trim())
			: [];
		return [...values, ...custom];
	})();

	return {
		formula: typeof raw.formula === 'string' ? raw.formula.trim() : '',
		types: resolveBleedTypes(rawTypes, { preferBleedType, fallback }),
	};
}

export function pruneBleedConfig(config, { preferBleedType = false, fallback = true } = {}) {
	const formula = `${config?.formula ?? ''}`.trim();
	const types = resolveBleedTypes(config?.types, { preferBleedType, fallback });
	if (!formula && !types.length) return null;

	const result = { formula };
	if (types.length) {
		result.types = types;
	}

	return result;
}

export function getDamageTypeLabel(type) {
	if (type === DEFAULT_UNDEFINED_TYPE) {
		return game.i18n.localize('HealthOverTime.Item.DotTypes.None');
	}
	return pf1?.registry?.damageTypes?.get(type)?.name ?? type;
}

function getEmptyDamageTypeLabel() {
	return getDamageTypeLabel(DEFAULT_UNDEFINED_TYPE) || game.i18n.localize('HealthOverTime.Item.DotTypes.None');
}

export function formatDamageTypes(types, { emptyLabel = getEmptyDamageTypeLabel() } = {}) {
	const normalized = normalizeDamageTypes(types);
	if (!normalized.length) return emptyLabel;

	return normalized.map(getDamageTypeLabel).join(', ');
}
