import { CFG } from './config.mjs';
import { formatDamageTypes, normalizeBleedConfig, pruneBleedConfig, resolveBleedTypes } from './bleed-config.mjs';
import { migrateItem } from './migration/migration.mjs';
import { getFlagData } from '../../scripts/shared/flags.js';
import {
	getItemSheetUiSelection,
	isItemSheetUiSelectionAuthoritative,
	setItemSheetUiSelection,
} from '../../scripts/shared/item-sheet-ui.js';
import { registerDamageSuiteItemSheetProvider } from '../../scripts/shared/damage-suite-item-sheet.js';

let itemConfigTemplate;
const UI_FEATURE_KEY = 'healthOverTime';
const IGNORED_ITEM_TYPES = Object.freeze(['race', 'consumable', 'spell', 'class', 'container']);

function isApplicableItem(item) {
	return !!item && !IGNORED_ITEM_TYPES.includes(item.type);
}

function configuredKeysFromData({ bRegen, bFastheal, bDot, bLegacyBleed, regenFormula, fastHealFormula, dot }) {
	const keys = [];
	if (bRegen || regenFormula) keys.push('regen');
	if (bFastheal || fastHealFormula) keys.push('fastHeal');
	if (bDot || bLegacyBleed || dot.formula || dot.types.length > 0) keys.push('dot');
	return keys;
}

function buildFlagUpdate(item, flag, value) {
	const updateData = { system: { flags: { boolean: {} } }, flags: { [CFG.id]: {} } };
	if (value) {
		updateData.flags[CFG.id][flag] = value;
		updateData.system.flags.boolean[flag] = true;
	}
	else {
		updateData.flags[CFG.id][`-=${flag}`] = null;
		updateData.system.flags.boolean[`-=${flag}`] = null;
	}

	updateData.flags[CFG.id][`-=${CFG.LEGACY_FLAGS.bleed}`] = null;
	updateData.system.flags.boolean[`-=${CFG.LEGACY_FLAGS.bleed}`] = null;
	return updateData;
}

async function clearUnselectedHotFields(item, selectedKeys, currentKeys, updateOptions = {}) {
	const selected = new Set(selectedKeys);
	for (const key of currentKeys) {
		if (selected.has(key)) continue;
		const flag = CFG.FLAGS[key];
		if (!flag) continue;
		await item.update(buildFlagUpdate(item, flag, ''), updateOptions);
	}
}

function getHealthOverTimeState(item) {
	const bRegen = item.hasItemBooleanFlag(CFG.FLAGS.regen);
	const bFastheal = item.hasItemBooleanFlag(CFG.FLAGS.fastHeal);
	const bDot = item.hasItemBooleanFlag(CFG.FLAGS.dot);
	const bLegacyBleed = item.hasItemBooleanFlag(CFG.LEGACY_FLAGS.bleed);
	const dot = normalizeBleedConfig(
		getFlagData(item, CFG.id, CFG.FLAGS.dot) ?? getFlagData(item, CFG.id, CFG.LEGACY_FLAGS.bleed),
		{ fallback: false },
	);
	const regenFormula = getFlagData(item, CFG.id, CFG.FLAGS.regen);
	const fastHealFormula = getFlagData(item, CFG.id, CFG.FLAGS.fastHeal);
	const configuredKeys = configuredKeysFromData({
		bRegen,
		bFastheal,
		bDot,
		bLegacyBleed,
		regenFormula,
		fastHealFormula,
		dot,
	});
	const uiSelection = getItemSheetUiSelection(item, UI_FEATURE_KEY);
	const visibleKeys = new Set(
		isItemSheetUiSelectionAuthoritative(item, UI_FEATURE_KEY)
			? uiSelection
			: [
				...uiSelection,
				...configuredKeys,
			],
	);

	return {
		bRegen,
		bFastheal,
		bDot,
		bLegacyBleed,
		configuredKeys,
		dot,
		fastHealFormula,
		regenFormula,
		visibleKeys,
	};
}

export function buildConfigSection(item, sheet) {
	sheet._healthOverTimeDotLayoutCleanup?.();
	delete sheet._healthOverTimeDotLayoutCleanup;

	if (!isApplicableItem(item) || typeof itemConfigTemplate !== 'function') return null;

	const state = getHealthOverTimeState(item);

	// On-the-spot migration
	if (sheet.isEditable && (
		(state.bRegen && item.getItemDictionaryFlag(CFG.FLAGS.regen) !== undefined) ||
		(state.bDot && typeof getFlagData(item, CFG.id, CFG.FLAGS.dot) === 'string') ||
		(state.bLegacyBleed && (
			item.getItemDictionaryFlag(CFG.LEGACY_FLAGS.bleed) !== undefined ||
			getFlagData(item, CFG.id, CFG.LEGACY_FLAGS.bleed) !== undefined
		)) ||
		(state.bFastheal && item.getItemDictionaryFlag(CFG.FLAGS.fastHeal) !== undefined)
	)) {
		void migrateItem(item);
		return null;
	}

	if (state.visibleKeys.size === 0) return null;

	const templateData = {
		regen: {
			formula: state.regenFormula,
			visible: state.visibleKeys.has('regen'),
		},
		dot: {
			formula: state.dot.formula,
			typesLabel: formatDamageTypes(state.dot.types),
			visible: state.visibleKeys.has('dot'),
		},
		fastHeal: {
			formula: state.fastHealFormula,
			visible: state.visibleKeys.has('fastHeal'),
		},
	};

	const template = document.createElement('template');
	template.innerHTML = itemConfigTemplate(templateData);
	const dot = state.dot;

	const dotTypeButton = template.content.querySelector('.dot-types-button');

	function getDamageTypeMeta(typeId) {
		return pf1.registry.damageTypes.get(typeId) ?? pf1.registry.materials.get(typeId) ?? null;
	}

	function createDamageTypeIcon(typeId) {
		const meta = getDamageTypeMeta(typeId);
		if (meta?.img) {
			const img = document.createElement('img');
			img.className = 'pf-icon';
			img.alt = '';
			img.src = meta.img;
			return img;
		}

		if (meta?.icon) {
			const icon = document.createElement('i');
			icon.className = `pf-icon ${meta.icon}`;
			if (meta.color) icon.style.color = meta.color;
			return icon;
		}

		return null;
	}

	function refreshDotTypeButton() {
		if (!dotTypeButton) return;
		const types = resolveBleedTypes(dot.types, { fallback: false });
		const label = formatDamageTypes(types);
		dotTypeButton.title = label;
		dotTypeButton.classList.toggle('empty', types.length === 0);
		dotTypeButton.replaceChildren();

		const content = document.createElement('span');
		content.className = 'damage-type';

		if (types.length > 1) {
			content.classList.add('multi-type');
			for (const typeId of types) {
				const icon = createDamageTypeIcon(typeId);
				if (icon) content.append(icon);
			}

			if (!content.childElementCount) {
				const text = document.createElement('span');
				text.className = 'dot-type-label';
				text.textContent = label;
				content.append(text);
			}
		}
		else {
			const icon = types.length === 1 ? createDamageTypeIcon(types[0]) : null;
			if (icon) content.append(icon);

			const text = document.createElement('span');
			text.className = 'dot-type-label';
			text.textContent = label;
			content.append(text);
		}

		dotTypeButton.append(content);
	}

	function setupDotResolvedLayout(root) {
		const dotConfig = root?.querySelector('.dot-config');
		if (!dotConfig) return () => {};
		const dotGroup = root.querySelector('.dot-group');
		const nativePrototype = root.querySelector('.form-group:not(.dot-group)');
		const dotInput = dotConfig.querySelector('.dot-input');

		let resizeObserver = null;
		let observedResolved = null;
		let disposed = false;

		const clearResizeObserver = () => {
			resizeObserver?.disconnect();
			resizeObserver = null;
			observedResolved = null;
		};

		const sync = () => {
			if (disposed || !root.isConnected) return;

			const resolved = dotConfig.querySelector('.lil-resolved-formula');
			if (!resolved) {
				dotConfig.style.removeProperty('--dot-extension-left');
				clearResizeObserver();
				return;
			}

			const measureNativeInputLeft = () => {
				if (!nativePrototype) return null;

				const probeHost = document.createElement('div');
				probeHost.style.position = 'absolute';
				probeHost.style.left = '-10000px';
				probeHost.style.top = '0';
				probeHost.style.visibility = 'hidden';
				probeHost.style.pointerEvents = 'none';
				probeHost.style.width = `${nativePrototype.getBoundingClientRect().width}px`;
				const row = nativePrototype.cloneNode(true);
				row.style.width = '100%';
				row.querySelectorAll('.lil-resolved-formula').forEach((el) => el.remove());
				const input = row.querySelector('input.formula');
				if (!input) return null;
				input.after(resolved.cloneNode(true));
				probeHost.append(row);
				root.append(probeHost);
				const left = input.getBoundingClientRect().left - row.getBoundingClientRect().left;
				probeHost.remove();
				return left;
			};

			const targetLeft = measureNativeInputLeft();
			if (targetLeft === null || !dotInput || !dotGroup) return;

			dotConfig.style.setProperty('--dot-extension-left', '0px');
			const currentLeft = dotInput.getBoundingClientRect().left - dotGroup.getBoundingClientRect().left;
			const extension = Math.max(0, currentLeft - targetLeft);
			dotConfig.style.setProperty('--dot-extension-left', `${extension}px`);

			if ('ResizeObserver' in window && observedResolved !== resolved) {
				clearResizeObserver();
				resizeObserver = new ResizeObserver(() => sync());
				resizeObserver.observe(resolved);
				observedResolved = resolved;
			}
		};

		const mutationObserver = new MutationObserver(() => sync());
		mutationObserver.observe(dotConfig, { childList: true, subtree: true, characterData: true });

		const frame = requestAnimationFrame(sync);

		return () => {
			disposed = true;
			cancelAnimationFrame(frame);
			mutationObserver.disconnect();
			clearResizeObserver();
		};
	}

	/**
	 * @param {Event} ev
	 */
	async function updateValue(ev) {
		ev.preventDefault();
		ev.stopImmediatePropagation();

		const el = ev.target;

		const flag = CFG.FLAGS[el.dataset.target];
		if (!flag) return;

		if (flag === CFG.FLAGS.dot) {
			dot.formula = el.value.trim();
			return item.update(buildFlagUpdate(item, flag, pruneBleedConfig(dot, { fallback: false })));
		}

		const value = el.value.trim();
		item.update(buildFlagUpdate(item, flag, value));
	}

	template.content.querySelectorAll('input').forEach(el => {
		if (sheet.isEditable) {
			el.addEventListener('change', updateValue);
		}
		else {
			el.readOnly = true;
			el.disabled = true;
		}
	});

	if (dotTypeButton) {
		if (sheet.isEditable) {
			dotTypeButton.addEventListener('click', (ev) => {
				ev.preventDefault();
				ev.stopImmediatePropagation();

				new pf1.applications.DamageTypeSelector(item, `flags.${CFG.id}.${CFG.FLAGS.dot}.types`, new Set(dot.types), {
					updateCallback: async (allTypes) => {
						dot.types = resolveBleedTypes(allTypes, { fallback: false });
						refreshDotTypeButton();
						await item.update(buildFlagUpdate(item, CFG.FLAGS.dot, pruneBleedConfig(dot, { fallback: false })));
					},
				}).render(true);
			});
		}
		else {
			dotTypeButton.disabled = true;
		}
	}

	refreshDotTypeButton();
	const root = template.content.firstElementChild;
	if (root) sheet._healthOverTimeDotLayoutCleanup = setupDotResolvedLayout(root);
	return root;
}

Hooks.once('setup', () => {
	getTemplate(`modules/${CFG.packageId}/template/item-config.hbs`).then(t => itemConfigTemplate = t);
});

function getPickerGroups(item) {
	const state = getHealthOverTimeState(item);
	const selected = state.visibleKeys;
	return [
		{
			label: game.i18n.localize('HealthOverTime.Item.Label'),
			options: [
				{
					key: 'regen',
					label: game.i18n.localize('HealthOverTime.Item.RegenFormula.Label'),
					checked: selected.has('regen'),
				},
				{
					key: 'fastHeal',
					label: game.i18n.localize('HealthOverTime.Item.FastHealFormula.Label'),
					checked: selected.has('fastHeal'),
				},
				{
					key: 'dot',
					label: game.i18n.localize('HealthOverTime.Item.DotFormula.Label'),
					checked: selected.has('dot'),
				},
			],
		},
	];
}

async function saveSelection(item, selectedKeys, _sheet = null, { updateOptions = {} } = {}) {
	const state = getHealthOverTimeState(item);
	await setItemSheetUiSelection(item, UI_FEATURE_KEY, selectedKeys, updateOptions);
	await clearUnselectedHotFields(item, selectedKeys, state.configuredKeys, updateOptions);
}

export const healthOverTimeItemSheetProvider = {
	id: UI_FEATURE_KEY,
	isApplicable: isApplicableItem,
	buildContent: buildConfigSection,
	getPickerGroups,
	saveSelection,
};

registerDamageSuiteItemSheetProvider(healthOverTimeItemSheetProvider);
