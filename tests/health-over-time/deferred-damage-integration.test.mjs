import assert from 'node:assert/strict';

let recorded = null;

globalThis.game = {
	modules: new Map([
		['pf1-damage-suite', {
			active: true,
			api: {
				damageRecorder: {
					recordDamageForActor(actor, damageTaken, options) {
						recorded = { actor, damageTaken, options };
						return [{ itemId: 'tracked', value: damageTaken }];
					},
				},
			},
		}],
	]),
};

const { getDamageTaken, recordDeferredDamage } = await import('../../src/health-over-time/damage-recorder-integration.mjs');

const before = { value: 20, temp: 3, nonlethal: 1 };
const after = { value: 16, temp: 0, nonlethal: 4 };
assert.equal(getDamageTaken(before, after), 10);

const actor = { uuid: 'Actor.target' };
const options = { reference: 'Bleeding Wound' };
const changes = await recordDeferredDamage(actor, before, after, options);
assert.deepEqual(changes, [{ itemId: 'tracked', value: 10 }]);
assert.deepEqual(recorded, { actor, damageTaken: 10, options });

recorded = null;
await recordDeferredDamage(actor, after, after, options);
assert.equal(recorded, null);

console.log('All deferred damage integration tests passed.');
