import assert from 'node:assert/strict';

const NAS_ID = 'nevelas-automation-suite';
const hookCallbacks = [];

globalThis.Hooks = {
	callAll(name, actor, options) {
		hookCallbacks.push([name, actor, options]);
	},
};

globalThis.game = {
	modules: new Map([
		[NAS_ID, { active: true }],
	]),
	settings: {
		settings: new Map([
			[`${NAS_ID}.enableDamageAutomation`, {}],
		]),
		get(moduleId, key) {
			if (moduleId === NAS_ID && key === 'enableDamageAutomation') return true;
			if (moduleId === NAS_ID && key === 'massiveDamage') return false;
			if (moduleId === 'pf1' && key === 'dualHeal') return false;
			if (moduleId === 'pf1' && key === 'healthConfig') {
				return {
					getActorConfig() {
						return { rules: { useWoundsAndVigor: false } };
					},
				};
			}
			throw new Error(`Unexpected setting ${moduleId}.${key}`);
		},
	},
};

globalThis.pf1 = {
	registry: {
		damageTypes: new Map([
			['precision', { id: 'precision', name: 'Precision' }],
			['strength', {
				id: 'strength',
				flags: { [NAS_ID]: { vsAbility: true } },
			}],
		]),
	},
};

const {
	createPeriodicDamageProfile,
	getNasFastDamageOptions,
	getPeriodicDamageRoute,
} = await import('../../src/health-over-time/nas-integration.mjs');
const { applyDirectHealthDamage } = await import('../../src/health-over-time/damage-fast-path.mjs');

function actor({ traits = {}, items = [] } = {}) {
	return {
		system: {
			traits: {
				dr: [],
				eres: [],
				di: new Set(),
				dv: new Set(),
				hardness: 0,
				...traits,
			},
		},
		items,
	};
}

const plainProfile = createPeriodicDamageProfile(actor());
assert.equal(plainProfile.hasPf1Defenses, false);
assert.equal(plainProfile.hasNasDamagePools, false);
assert.equal(plainProfile.useWoundsAndVigor, false);
assert.equal(getPeriodicDamageRoute(plainProfile, ['fire']), 'direct');

const defendedProfile = createPeriodicDamageProfile(actor({
	traits: { eres: [{ formula: '5', types: new Set(['fire']) }] },
}));
assert.equal(defendedProfile.hasPf1Defenses, true);
assert.equal(getPeriodicDamageRoute(defendedProfile, ['fire']), 'nas');

game.modules.set(NAS_ID, { active: false });
const defendedNoNasProfile = createPeriodicDamageProfile(actor({
	traits: { eres: [{ formula: '5', types: new Set(['fire']) }] },
}));
assert.equal(defendedNoNasProfile.hasPf1Defenses, true);
assert.equal(getPeriodicDamageRoute(defendedNoNasProfile, ['fire']), 'pf1');
game.modules.set(NAS_ID, { active: true });

const vehicleProfile = createPeriodicDamageProfile({
	system: { traits: {} },
	items: [],
	getDefenses() {
		return { h: 10 };
	},
});
assert.equal(vehicleProfile.hasPf1Defenses, true);
assert.equal(getPeriodicDamageRoute(vehicleProfile, ['fire']), 'nas');

const absorptionProfile = createPeriodicDamageProfile(actor({
	items: [{
		flags: {
			[NAS_ID]: {
				itemReactiveEffects: { absorption: { enabled: true } },
			},
		},
	}],
}));
assert.equal(absorptionProfile.hasNasDamagePools, true);
assert.equal(getPeriodicDamageRoute(absorptionProfile, ['fire']), 'nas');

const temporaryHpProfile = createPeriodicDamageProfile(actor({
	items: [{
		flags: {
			[NAS_ID]: {
				itemReactiveEffects: { temporaryHp: { enabled: true, remaining: 10 } },
			},
		},
	}],
}));
assert.equal(getPeriodicDamageRoute(temporaryHpProfile, ['fire']), 'nas');
assert.equal(getPeriodicDamageRoute(plainProfile, ['precision']), 'nas');
assert.equal(getPeriodicDamageRoute(plainProfile, ['strength']), 'nas');
assert.equal(getPeriodicDamageRoute(plainProfile, ['fire'], { item: {} }), 'nas');

assert.deepEqual(getNasFastDamageOptions(), {
	_nasReactiveEffect: true,
	_nasFortificationApplied: true,
	_nasAbsorptionApplied: true,
	_nasTemporaryHpApplied: true,
});

const target = actor();
const lethalState = { value: 20, max: 20, temp: 5, nonlethal: 0 };
assert.equal(applyDirectHealthDamage(target, lethalState, 8), true);
assert.deepEqual(lethalState, { value: 17, max: 20, temp: 0, nonlethal: 0 });

const nonlethalState = { value: 20, max: 20, temp: 5, nonlethal: 0 };
assert.equal(applyDirectHealthDamage(target, nonlethalState, 8, { asNonlethal: true }), true);
assert.deepEqual(nonlethalState, { value: 20, max: 20, temp: 5, nonlethal: 8 });

Hooks.callAll = (_name, _actor, options) => {
	options.value = 10;
	options.ratio = 0.5;
	options.reduction = 2;
};
const adjustedState = { value: 20, max: 20, temp: 0, nonlethal: 0 };
assert.equal(applyDirectHealthDamage(target, adjustedState, 100), true);
assert.equal(adjustedState.value, 17);

console.log('All periodic damage fast-path tests passed.');
