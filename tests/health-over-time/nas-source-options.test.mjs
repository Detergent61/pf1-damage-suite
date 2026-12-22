import assert from 'node:assert/strict';

let uuidReads = 0;
globalThis.foundry = {
	utils: {
		fromUuidSync() {
			uuidReads += 1;
			return null;
		},
	},
};

const {
	getNasDamageSourceOptions,
	getNasPeriodicDamageOptions,
} = await import('../../src/health-over-time/nas-integration.mjs');

const sourceActor = {
	uuid: 'Actor.source',
};
const targetActor = {
	uuid: 'Actor.target',
	items: new Map(),
};
const sourceItem = {
	documentName: 'Item',
	actor: sourceActor,
};

assert.deepEqual(
	getNasDamageSourceOptions({ document: sourceItem }, targetActor),
	{ item: sourceItem },
);
assert.equal(uuidReads, 0);

sourceItem.defaultAction = { actor: sourceActor };
assert.deepEqual(
	getNasDamageSourceOptions({ document: sourceItem }, targetActor),
	{ action: sourceItem.defaultAction },
);
assert.equal(uuidReads, 0);

globalThis.pf1 = {
	registry: {
		damageTypes: new Map([
			['custom-precision', { name: 'Precision' }],
		]),
	},
};
assert.deepEqual(
	getNasPeriodicDamageOptions(['fire']),
	{
		_nasReactiveEffect: true,
		_nasFortificationApplied: true,
	},
);
assert.deepEqual(
	getNasPeriodicDamageOptions(new Set(['precision'])),
	{ _nasReactiveEffect: true },
);
assert.deepEqual(
	getNasPeriodicDamageOptions(['custom-precision']),
	{ _nasReactiveEffect: true },
);

console.log('All NAS source option tests passed.');
