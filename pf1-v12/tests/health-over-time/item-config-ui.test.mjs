import assert from 'node:assert/strict';

globalThis.Hooks = { once: () => {} };
globalThis.game = { i18n: { localize: (key) => key } };

const { beginItemSheetUiSelectionCommit } = await import('../../scripts/shared/item-sheet-ui.js');
const { healthOverTimeItemSheetProvider } = await import('../../src/health-over-time/item-config-ui.mjs');

function setPath(root, path, value) {
	const parts = path.split('.');
	let target = root;
	for (const part of parts.slice(0, -1)) {
		if (part.startsWith('-=')) {
			delete target[part.slice(2)];
			return;
		}
		target[part] ??= {};
		target = target[part];
	}

	const key = parts.at(-1);
	if (key.startsWith('-=')) delete target[key.slice(2)];
	else target[key] = value;
}

function applyObjectUpdate(target, update, path = '') {
	for (const [key, value] of Object.entries(update)) {
		const nextPath = path ? `${path}.${key}` : key;
		if (key.startsWith('-=')) {
			setPath(target, nextPath, value);
			continue;
		}

		if (value && typeof value === 'object' && !Array.isArray(value)) {
			applyObjectUpdate(target, value, nextPath);
		} else {
			setPath(target, nextPath, value);
		}
	}
}

function makeItem() {
	const updates = [];
	const item = {
		flags: {
			'pf1-health-over-time': {
				dot: { formula: '1d6', types: ['bleed'] },
			},
		},
		system: {
			level: 1,
			flags: {
				boolean: new Set(["dot", "other"]),
			},
		},
		hasItemBooleanFlag(flag) {
			return new Set(this.system.flags.boolean).has(flag);
		},
		async update(update) {
			updates.push(update);
			applyObjectUpdate(this, update);
		},
	};
	return { item, updates };
}

const { item, updates } = makeItem();

const releaseSelectionCommit = beginItemSheetUiSelectionCommit(item, { healthOverTime: [] });
try {
	const dotOption = healthOverTimeItemSheetProvider
		.getPickerGroups(item)[0]
		.options
		.find((option) => option.key === 'dot');
	assert.equal(dotOption.checked, false);
} finally {
	releaseSelectionCommit();
}

await healthOverTimeItemSheetProvider.saveSelection(item, []);

assert.deepEqual(item.system.flags.boolean, ["other"]);
assert.equal(item.flags['pf1-health-over-time'].dot, undefined);

const dotOption = healthOverTimeItemSheetProvider
	.getPickerGroups(item)[0]
	.options
	.find((option) => option.key === 'dot');

assert.equal(dotOption.checked, false);
assert.ok(
	updates.some((update) => update.system?.flags?.boolean?.includes('other')),
);

delete globalThis.Hooks;
delete globalThis.game;

console.log('All PF1 Health Over Time item config UI tests passed.');
