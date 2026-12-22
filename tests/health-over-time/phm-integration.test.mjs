import assert from 'node:assert/strict';

const actor = { id: 'target' };
const calls = [];
let convertHealing = false;
const hookCallbacks = new Map();

globalThis.Hooks = {
	on(name, callback) {
		const callbacks = hookCallbacks.get(name) ?? [];
		callbacks.push(callback);
		hookCallbacks.set(name, callbacks);
	},
};

const api = {
	getItemModifierFormulas(item) {
		calls.push(['itemFormulas', item]);
		return item?.phm ?? {};
	},
	prepareOutgoingDamageInput(source, value, options) {
		calls.push([
			'outgoingDamage',
			source,
			value,
			options._pf1PhmSourceItem ?? null,
		]);
		const itemMultiplier = options._pf1PhmSourceItem ? 1.5 : 1;
		const outgoingMultiplier = source ? 2 : 1;
		options.instances[0].value *= itemMultiplier * outgoingMultiplier;
		return {
			value: value * itemMultiplier * outgoingMultiplier,
			options: {
				...options,
				value: value * itemMultiplier * outgoingMultiplier,
				_pf1PhmItemPrepared: true,
				_pf1PhmOutgoingPrepared: source != null,
			},
		};
	},
	prepareOutgoingHealingInput(source, value, options) {
		calls.push([
			'outgoingHealing',
			source,
			value,
			options._pf1PhmSourceItem ?? null,
		]);
		const itemMultiplier = options._pf1PhmSourceItem ? 1.5 : 1;
		const outgoingMultiplier = source ? 2 : 1;
		return {
			value: value * itemMultiplier * outgoingMultiplier,
			options: {
				...options,
				value: value * itemMultiplier * outgoingMultiplier,
				_pf1PhmItemPrepared: true,
				_pf1PhmOutgoingPrepared: source != null,
			},
		};
	},
	prepareNasHealthInput(target, value, options) {
		calls.push(['incoming', target, value]);
		const adjusted = Math.floor(value * 1.5);
		if (options.instances?.length) options.instances[0].value *= 1.5;
		return {
			value: adjusted,
			options: { ...options, value: adjusted, _pf1PhmPrepared: true },
		};
	},
	applyHealingConditions(target, options) {
		calls.push(['condition', target, options.value]);
		if (!convertHealing) return;
		options.value = Math.abs(options.value);
		options._pf1PhmHealingConditionResolved = true;
	},
};

globalThis.game = {
	modules: new Map([
		['pf1-damage-suite', { active: true, api: { phm: api } }],
		['nevelas-automation-suite', { active: true }],
		['pf1-source-link', { active: true }],
	]),
	settings: {
		get(moduleId, key) {
			return moduleId === 'nevelas-automation-suite' &&
				key === 'enableDamageAutomation';
		},
	},
};

const {
	preparePhmDamage,
	preparePhmHealing,
	preparePhmOutgoingHealing,
} = await import('../../src/health-over-time/phm-integration.mjs');

const damagePart = { value: 10 };
const sourceActor = { id: 'source', documentName: 'Actor' };
const sourceItem = {
	id: 'source-item',
	documentName: 'Item',
	phm: {
		itemDamage: 50,
		itemHealing: 50,
	},
};
const damage = preparePhmDamage(actor, 10, {
	sourceActor,
	source: { document: sourceItem },
	instances: [damagePart],
});
assert.equal(damage.value, 45);
assert.equal(damagePart.value, 45);
assert.equal(damage.options._pf1PhmItemPrepared, true);
assert.equal(damage.options._pf1PhmOutgoingPrepared, true);
assert.equal(damage.options._pf1PhmPrepared, true);
assert.equal('_pf1PhmSourceItem' in damage.options, false);
assert.deepEqual(calls.map(([name]) => name), [
	'itemFormulas',
	'outgoingDamage',
	'incoming',
]);
calls.length = 0;

const unlinkedDamagePart = { value: 10 };
const unlinkedDamage = preparePhmDamage(actor, 10, {
	source: { document: sourceItem },
	instances: [unlinkedDamagePart],
});
assert.equal(unlinkedDamage.value, 22);
assert.equal(unlinkedDamagePart.value, 22.5);
assert.deepEqual(calls.map(([name]) => name), [
	'outgoingDamage',
	'incoming',
]);
assert.equal(calls[0][1], null);
assert.equal(calls[0][3], sourceItem);
calls.length = 0;

const healing = preparePhmHealing(actor, -10);
assert.equal(healing.value, -15);
assert.deepEqual(calls.map(([name]) => name), [
	'incoming',
	'condition',
]);
calls.length = 0;

const outgoingHealing = preparePhmOutgoingHealing(sourceActor, -10);
assert.equal(outgoingHealing.value, -20);
assert.deepEqual(calls.map(([name]) => name), [
	'outgoingHealing',
]);
calls.length = 0;

const itemHealing = preparePhmOutgoingHealing(
	{ document: sourceItem },
	-10,
);
assert.equal(itemHealing.value, -15);
assert.equal('_pf1PhmSourceItem' in itemHealing.options, false);
assert.deepEqual(calls.map(([name]) => name), [
	'outgoingHealing',
]);
assert.equal(calls[0][1], null);
assert.equal(calls[0][3], sourceItem);
calls.length = 0;

const plainSourceItem = {
	id: 'plain-source-item',
	documentName: 'Item',
	phm: {},
};
const plainDamagePart = { value: 10 };
const plainDamage = preparePhmDamage(actor, 10, {
	source: { document: plainSourceItem },
	instances: [plainDamagePart],
});
assert.equal(plainDamage.value, 15);
assert.equal(plainDamage.options._pf1PhmItemPrepared, true);
assert.deepEqual(calls.map(([name]) => name), [
	'itemFormulas',
	'incoming',
]);
calls.length = 0;

preparePhmDamage(actor, 10, {
	source: { document: plainSourceItem },
	instances: [{ value: 10 }],
});
assert.deepEqual(calls.map(([name]) => name), ['incoming']);
calls.length = 0;

plainSourceItem.phm.itemDamage = 100;
for (const callback of hookCallbacks.get('updateItem') ?? []) {
	callback(plainSourceItem, {
		'flags.pf1-phm.modifiers.itemDamage': 100,
	});
}
const updatedItemDamage = preparePhmDamage(actor, 10, {
	source: { document: plainSourceItem },
	instances: [{ value: 10 }],
});
assert.equal(updatedItemDamage.value, 22);
assert.deepEqual(calls.map(([name]) => name), [
	'itemFormulas',
	'outgoingDamage',
	'incoming',
]);
calls.length = 0;

convertHealing = true;
const converted = preparePhmHealing(actor, -10);
assert.equal(converted.value, 15);
assert.equal(converted.options._pf1PhmHealingConditionResolved, true);
assert.deepEqual(calls.map(([name]) => name), [
	'incoming',
	'condition',
]);
calls.length = 0;

game.settings.get = () => false;
let lazySourceReads = 0;
const lazySource = {
	document: {
		documentName: 'Item',
		getFlag() {
			lazySourceReads += 1;
			return { uuid: 'Actor.source' };
		},
	},
};
const disabledDamagePart = { value: 10 };
const disabledDamage = preparePhmDamage(actor, 10, {
	source: lazySource,
	instances: [disabledDamagePart],
});
assert.equal(disabledDamage.value, 10);
assert.equal(disabledDamagePart.value, 10);
assert.deepEqual(calls, []);
assert.equal(lazySourceReads, 0);

game.modules.set('pf1-damage-suite', { active: false, api: { phm: api } });
assert.equal(preparePhmOutgoingHealing(lazySource, -10).value, -10);
assert.equal(lazySourceReads, 0);
const inactive = preparePhmHealing(actor, -10);
assert.equal(inactive.value, -10);
assert.equal(inactive.options.isHealing, true);

console.log('All PF1 PHM integration tests passed.');
