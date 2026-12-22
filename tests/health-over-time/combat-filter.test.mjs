import assert from 'node:assert/strict';

globalThis.game = {};

const { hasHealthOverTimeWork } = await import('../../src/health-over-time/common.mjs');

function actor({ statuses = [], regen = '', fastHealing = '', flags = {} } = {}) {
	return {
		statuses: new Set(statuses),
		system: {
			traits: { regen, fastHealing },
		},
		itemFlags: {
			boolean: flags,
		},
	};
}

assert.equal(hasHealthOverTimeWork(actor()), false);
assert.equal(hasHealthOverTimeWork(actor({ statuses: ['dying'] })), true);
assert.equal(hasHealthOverTimeWork(actor({ regen: '5' })), true);
assert.equal(hasHealthOverTimeWork(actor({ fastHealing: '3' })), true);
assert.equal(hasHealthOverTimeWork(actor({
	flags: { regen: { sources: [] } },
})), true);
assert.equal(hasHealthOverTimeWork(actor({
	flags: { bleed: { sources: [] } },
})), true);

console.log('All combat filter tests passed.');
