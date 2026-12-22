function asArray(value) {
	if (Array.isArray(value)) return value;
	if (value instanceof Set) return [...value];
	if (value == null) return [];
	if (typeof value[Symbol.iterator] === 'function' && typeof value !== 'string') return [...value];
	return [value];
}

function typeId(value) {
	if (value == null) return '';
	if (typeof value === 'string') return value.trim();
	return `${value.id ?? value.value ?? value.name ?? ''}`.trim();
}

function typeIds(value) {
	const values = typeof value === 'string' ? value.split(';') : asArray(value);
	return values.map(typeId).filter(Boolean);
}

function damageType(typeId) {
	return pf1?.registry?.damageTypes?.get?.(typeId) ?? null;
}

function isMiscResistableDamageType(typeId) {
	const type = damageType(typeId);
	return type?.isUtility === true && type?.isModifier !== true && type?.resist !== false;
}

function materialType(typeId) {
	return pf1?.registry?.materials?.get?.(typeId) ?? null;
}

function defenseValues(value) {
	if (!value) return [];
	if (Array.isArray(value)) return value;
	if (value instanceof Set) return [...value];
	if (typeof value[Symbol.iterator] === 'function' && typeof value !== 'string') return [...value];
	if (Array.isArray(value.standard) || Array.isArray(value.custom)) {
		return [...asArray(value.standard), ...asArray(value.custom)];
	}
	return [value];
}

function defenseAmount(entry) {
	const value = Number(entry?.amount ?? entry?.value ?? entry?.total ?? entry?.formula ?? 0);
	return Number.isFinite(value) ? value : 0;
}

function defenseTypeIds(entry) {
	return typeIds(entry?.types ?? entry?.typeIds ?? entry?.type ?? []);
}

function normalizeDefenses(actor, defenses) {
	const traits = actor?.system?.traits ?? {};
	return {
		dr: defenses?.dr ?? traits.dr ?? null,
		er: defenses?.er ?? defenses?.eres ?? traits.eres ?? null,
		di: defenses?.di ?? traits.di ?? null,
		dv: defenses?.dv ?? traits.dv ?? null,
		h: defenses?.h ?? defenses?.hardness ?? traits.hardness ?? 0,
	};
}

function numericDefenseValue(value) {
	const resolved = Number(value?.total ?? value?.value ?? value ?? 0);
	return Number.isFinite(resolved) ? resolved : 0;
}

function intersects(a, b) {
	for (const value of a) {
		if (b.has(value)) return true;
	}
	return false;
}

function createDamageInstance(instance, fallbackValue, fallbackTypes) {
	const ids = typeIds(instance?.types ?? instance?.typeIds ?? fallbackTypes);
	const types = new Set(ids);
	const value = Number(instance?.value ?? fallbackValue) || 0;
	const metas = ids.map(id => damageType(id) ?? { id, isPhysical: false, isEnergy: false });
	const isPhysical = metas.some(type => type?.isPhysical === true);
	const isEnergy = metas.some(type => type?.isEnergy === true);

	return {
		...instance,
		value,
		total: Math.floor(value),
		types,
		typeIds: types,
		isPhysical,
		isEnergy,
		isMixed: isPhysical && isEnergy,
		isUntyped: !isPhysical && !isEnergy,
	};
}

function createDamageInstances(instances, value, types) {
	const source = asArray(instances).filter(Boolean);
	const resolved = source.length
		? source.map(instance => createDamageInstance(instance, value, types))
		: [createDamageInstance({ value, types: ['untyped'] }, value, ['untyped'])];

	return resolved.filter(instance => instance.total !== 0);
}

function relevantDamageChoices(trait, damageIds, { vulnerabilities = false } = {}) {
	const choices = [];
	if (!trait) return choices;

	const standard = trait.standard ?? (
		Array.isArray(trait) || trait instanceof Set || (typeof trait !== 'string' && typeof trait[Symbol.iterator] === 'function')
			? trait
			: []
	);
	const custom = trait.custom ?? [];

	for (const rawType of asArray(standard)) {
		const id = typeId(rawType);
		if (!id || !damageIds.has(id)) continue;
		const type = damageType(id);
		if (vulnerabilities && type?.isEnergy !== true) continue;
		choices.push({ id, active: true });
	}

	for (const customType of asArray(custom)) {
		const id = typeId(customType);
		if (id) choices.push({ label: id, active: true });
	}

	return choices;
}

function vulnerabilityChoices(trait, damageIds, vulnerabilityEntries) {
	const choices = relevantDamageChoices(trait, damageIds, { vulnerabilities: true });
	const seen = new Set(choices.map(choice => choice.id).filter(Boolean));

	for (const rawType of asArray(vulnerabilityEntries?.standard)) {
		const id = typeId(rawType);
		if (!id || !damageIds.has(id) || seen.has(id)) continue;
		choices.push({ id, active: true });
		seen.add(id);
	}

	for (const rawType of asArray(vulnerabilityEntries?.custom)) {
		const raw = typeId(rawType);
		if (!raw) continue;
		const match = [...damageIds].find(id => {
			const meta = damageType(id) ?? materialType(id);
			const normalized = raw.toLowerCase();
			return id.toLowerCase() === normalized ||
				meta?.name?.toLowerCase?.() === normalized ||
				meta?.shortName?.toLowerCase?.() === normalized;
		});
		if (!match || seen.has(match)) continue;
		choices.push({ id: match, active: true });
		seen.add(match);
	}

	return choices;
}

function prepareReductions(entries, instances, { physical = false } = {}) {
	const allDamageTypes = new Set(instances.flatMap(instance => [...instance.typeIds]));
	const reductions = [];

	for (const entry of defenseValues(entries)) {
		const value = defenseAmount(entry);
		if (value <= 0) continue;

		const ids = new Set(defenseTypeIds(entry));
		const hasGeneric = physical && (ids.size === 0 || ids.has(''));
		const custom = ids.size === 0 && !hasGeneric;
		let active = false;

		if (hasGeneric) {
			active = true;
		}
		else if (custom) {
			active = false;
		}
		else if (physical) {
			active = !intersects(ids, allDamageTypes);
		}
		else {
			active = intersects(ids, allDamageTypes);
		}

		if (!active) continue;

		reductions.push({
			value,
			available: value,
			typeIds: ids,
			hasGeneric,
			custom,
			physical,
		});
	}

	return reductions;
}

function isReducedBy(instance, reduction) {
	if (reduction.physical && !instance.isPhysical) return false;
	if (!reduction.physical && !instance.isEnergy && ![...instance.typeIds].some(isMiscResistableDamageType)) return false;
	if (reduction.hasGeneric || reduction.custom) return true;

	const match = intersects(reduction.typeIds, instance.typeIds);
	return reduction.physical ? !match : match;
}

function applyReduction(instance, reduction) {
	if (instance.total <= 0 || reduction.available <= 0) return 0;

	const available = reduction.available;
	reduction.available -= instance.total;

	let overflow = 0;
	if (reduction.available < 0) {
		overflow = Math.abs(reduction.available);
		reduction.available = 0;
	}

	instance.total = overflow;
	return available - reduction.available;
}

function processReductions(instances, reductions) {
	let total = 0;
	for (const reduction of reductions) {
		for (const instance of instances) {
			if (!isReducedBy(instance, reduction)) continue;
			total += applyReduction(instance, reduction);
			if (reduction.available <= 0) break;
		}
	}
	return total;
}

function processImmunities(instances, choices) {
	const active = choices.filter(choice => choice.active && choice.id).map(choice => choice.id);
	if (!active.length) return 0;

	const full = new Set(active.filter(id => damageType(id)?.isModifier === true));
	const conditional = new Set(active.filter(id => !full.has(id)));
	let immunized = 0;

	for (const instance of instances) {
		const ids = [...instance.typeIds];
		const immune = ids.some(id => full.has(id)) ||
			(ids.length > 0 && ids.every(id => conditional.has(id)));
		if (!immune) continue;

		immunized += instance.total;
		instance.total = 0;
		instance.immune = true;
	}

	return immunized;
}

function processVulnerabilities(instances, choices) {
	const active = new Set(choices.filter(choice => choice.active && choice.id).map(choice => choice.id));
	if (!active.size) return 0;

	let amplified = 0;
	for (const instance of instances) {
		if (!intersects(instance.typeIds, active)) continue;

		const amp = Math.floor(Math.max(0, instance.total) * 0.5);
		if (!amp) continue;

		instance.total += amp;
		amplified += amp;
	}

	return amplified;
}

function processHardness(instances, defenses) {
	const hardness = numericDefenseValue(defenses?.h);
	if (hardness <= 0) return 0;

	const reduction = { available: hardness };
	let reduced = 0;
	for (const instance of instances) {
		if (instance.isUntyped) continue;
		reduced += applyReduction(instance, reduction);
		if (reduction.available <= 0) break;
	}
	return reduced;
}

export function resolvePeriodicDamage(actor, {
	value = 0,
	types = [],
	instances = [],
	profile = null,
	vulnerabilityEntries = null,
} = {}) {
	const rawDefenses = profile?.defensesUnknown || profile?.defenses == null
		? actor?.getDefenses?.() ?? profile?.defenses ?? null
		: profile?.defenses;
	const defenses = normalizeDefenses(actor, rawDefenses);
	const resolvedInstances = createDamageInstances(instances, value, types);
	const damageIds = new Set(resolvedInstances.flatMap(instance => [...instance.typeIds]));
	const reduction = {
		total: 0,
		immunized: 0,
		physical: 0,
		energy: 0,
		hardness: 0,
	};

	const dv = vulnerabilityChoices(defenses?.dv, damageIds, vulnerabilityEntries);
	const amplified = processVulnerabilities(resolvedInstances, dv);

	const di = relevantDamageChoices(defenses?.di, damageIds);
	reduction.immunized = processImmunities(resolvedInstances, di);
	reduction.total += reduction.immunized;

	reduction.physical = processReductions(
		resolvedInstances,
		prepareReductions(defenses?.dr, resolvedInstances, { physical: true }),
	);
	reduction.total += reduction.physical;

	reduction.energy = processReductions(
		resolvedInstances,
		prepareReductions(defenses?.er, resolvedInstances),
	);
	reduction.total += reduction.energy;

	reduction.hardness = processHardness(resolvedInstances, defenses);
	reduction.total += reduction.hardness;

	const total = resolvedInstances.reduce((sum, instance) => sum + Math.max(0, Number(instance.total) || 0), 0);

	return {
		value: total,
		total,
		instances: resolvedInstances,
		asNonlethal: resolvedInstances.length
			? resolvedInstances.every(instance => instance.typeIds?.has?.('nonlethal'))
			: typeIds(types).includes('nonlethal'),
		amplification: { total: amplified },
		reduction,
	};
}
