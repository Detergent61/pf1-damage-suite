import assert from 'node:assert/strict';

globalThis.game = { combats: [] };
globalThis.Hooks = {
	once: () => {},
	on: () => {},
};

const { sanityCheck: sanityCheckHeal } = await import('../../src/health-over-time/heal.mjs');
const { sanityCheck: sanityCheckCombat } = await import('../../src/health-over-time/update-combat.mjs');

const originalError = console.error;
console.error = () => {};
try {
	assert.throws(
		() => sanityCheckHeal({ 'system.attributes.hp.value': 'bad' }),
		/Health Over Time: Internal Error/,
	);
	assert.throws(
		() => sanityCheckCombat({ 'data.attributes.conditions.bleed': 'bad' }),
		/Health Over Time: Internal Error/,
	);
}
finally {
	console.error = originalError;
}

console.log('All PF1 Health Over Time sanity check tests passed.');
