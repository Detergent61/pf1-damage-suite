import assert from 'node:assert/strict';

globalThis.game = { combats: [] };
globalThis.Hooks = {
	once: () => {},
	on: () => {},
};

const { sanityCheck: sanityCheckHeal } = await import('../../src/health-over-time/heal.mjs');

const originalError = console.error;
console.error = () => {};
try {
	assert.throws(
		() => sanityCheckHeal({ 'system.attributes.hp.value': 'bad' }),
		/Health Over Time: Internal Error/,
	);
	assert.throws(
		() => sanityCheckHeal({ 'system.attributes.hp.temp': NaN }),
		/Health Over Time: Internal Error/,
	);
}
finally {
	console.error = originalError;
}

console.log('All PF1 Health Over Time sanity check tests passed.');
