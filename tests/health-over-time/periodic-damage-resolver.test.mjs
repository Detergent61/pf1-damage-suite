import assert from 'node:assert/strict';

globalThis.pf1 = {
	registry: {
		damageTypes: new Map([
			['fire', { id: 'fire', name: 'Fire', isEnergy: true, isPhysical: false }],
			['cold', { id: 'cold', name: 'Cold', isEnergy: true, isPhysical: false }],
			['force', { id: 'force', name: 'Force', isEnergy: false, isPhysical: false, isUtility: true, resist: true }],
			['raw', { id: 'raw', name: 'Raw', isEnergy: false, isPhysical: false, isUtility: true, resist: false }],
			['slashing', { id: 'slashing', name: 'Slashing', isEnergy: false, isPhysical: true }],
			['bleed', { id: 'bleed', name: 'Bleed', isEnergy: false, isPhysical: false }],
			['nonlethal', { id: 'nonlethal', name: 'Nonlethal', isEnergy: false, isPhysical: false }],
		]),
		materials: new Map(),
	},
};

const { resolvePeriodicDamage } = await import('../../src/health-over-time/periodic-damage-resolver.mjs');

function actor(defenses) {
	return {
		system: { traits: {} },
		getDefenses() {
			return defenses;
		},
	};
}

function profile(defenses) {
	return {
		defenses,
		defensesUnknown: false,
	};
}

function resolve(defenses, { value = 10, types = ['fire'], vulnerabilityEntries = null } = {}) {
	return resolvePeriodicDamage(actor(defenses), {
		value,
		types,
		instances: [{ value, types }],
		profile: profile(defenses),
		vulnerabilityEntries,
	});
}

let result = resolve({ er: [{ amount: 5, types: ['fire'] }] }, { value: 12 });
assert.equal(result.value, 7);
assert.equal(result.reduction.energy, 5);

result = resolve({ eres: [{ amount: 5, types: ['cold'] }] }, { value: 12, types: ['cold'] });
assert.equal(result.value, 7);
assert.equal(result.reduction.energy, 5);

result = resolve({ er: [{ amount: 5, types: ['force'] }] }, { value: 12, types: ['force'] });
assert.equal(result.value, 7);
assert.equal(result.reduction.energy, 5);

result = resolve({ er: [{ amount: 5, types: ['raw'] }] }, { value: 12, types: ['raw'] });
assert.equal(result.value, 12);
assert.equal(result.reduction.energy, 0);

result = resolve({ di: { standard: ['fire'], custom: [] } });
assert.equal(result.value, 0);
assert.equal(result.reduction.immunized, 10);

result = resolve({ di: { standard: new Set(['fire']), custom: new Set() } });
assert.equal(result.value, 0);
assert.equal(result.reduction.immunized, 10);

result = resolve({ dv: { standard: ['fire'], custom: [] } });
assert.equal(result.value, 15);
assert.equal(result.amplification.total, 5);

result = resolve(
	{ dv: { standard: [], custom: ['Bleed'] } },
	{ types: ['bleed'], vulnerabilityEntries: { standard: [], custom: ['Bleed'] } },
);
assert.equal(result.value, 15);

result = resolve({ dr: [{ amount: 5, types: [] }] }, { types: ['slashing'] });
assert.equal(result.value, 5);
assert.equal(result.reduction.physical, 5);

result = resolve({ dr: [{ amount: 5, types: [] }] }, { types: ['fire'] });
assert.equal(result.value, 10);
assert.equal(result.reduction.physical, 0);

result = resolve({ h: 3 }, { types: ['slashing'] });
assert.equal(result.value, 7);
assert.equal(result.reduction.hardness, 3);

result = resolve({ h: { total: 3 } }, { types: ['slashing'] });
assert.equal(result.value, 7);
assert.equal(result.reduction.hardness, 3);

result = resolve({ h: 3 }, { types: ['bleed'] });
assert.equal(result.value, 10);
assert.equal(result.reduction.hardness, 0);

result = resolve({}, { types: ['nonlethal'] });
assert.equal(result.asNonlethal, true);

result = resolvePeriodicDamage({
	system: {
		traits: {
			eres: [{ amount: 4, types: ['cold'] }],
		},
	},
	getDefenses() {
		return null;
	},
}, {
	value: 10,
	types: ['cold'],
	instances: [{ value: 10, types: ['cold'] }],
	profile: { defenses: null, defensesUnknown: false },
});
assert.equal(result.value, 6);
assert.equal(result.reduction.energy, 4);

console.log('All periodic damage resolver tests passed.');
