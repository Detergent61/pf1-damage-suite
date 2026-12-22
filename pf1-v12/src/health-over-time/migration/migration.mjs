import { pruneBleedConfig, normalizeBleedConfig } from '../bleed-config.mjs';
import { CFG } from '../config.mjs';
import { getFlagData } from '../../../scripts/shared/flags.js';

function limitPrecision(number, decimals = 2) {
	const mult = Math.pow(10, decimals);
	return Math.floor(number * mult) / mult;
}

/**
 * @param {Item} item
 */
export async function migrateItem(item) {
	const bRegen = item.hasItemBooleanFlag(CFG.FLAGS.regen);
	const bDot = item.hasItemBooleanFlag(CFG.FLAGS.dot);
	const bLegacyBleed = item.hasItemBooleanFlag(CFG.LEGACY_FLAGS.bleed);
	const bFastHeal = item.hasItemBooleanFlag(CFG.FLAGS.fastHeal);

	const rawDot = getFlagData(item, CFG.id, CFG.FLAGS.dot);
	const rawLegacyBleed = getFlagData(item, CFG.id, CFG.LEGACY_FLAGS.bleed);

	const dRegen = item.getItemDictionaryFlag(CFG.FLAGS.regen);
	const dLegacyBleed = item.getItemDictionaryFlag(CFG.LEGACY_FLAGS.bleed);
	const dFastHeal = item.getItemDictionaryFlag(CFG.FLAGS.fastHeal);

	const normalizedDot = rawDot === undefined
		? undefined
		: pruneBleedConfig(normalizeBleedConfig(rawDot, { preferBleedType: true }));
	const normalizedLegacyDot = rawLegacyBleed === undefined && dLegacyBleed === undefined
		? undefined
		: pruneBleedConfig(normalizeBleedConfig(rawLegacyBleed ?? dLegacyBleed, { preferBleedType: true }));

	const hasLegacyDotData = bLegacyBleed || rawLegacyBleed !== undefined || dLegacyBleed !== undefined;
	const hasAnyRelevantData = bRegen || bDot || hasLegacyDotData || bFastHeal || rawDot !== undefined || dRegen !== undefined || dFastHeal !== undefined;
	if (!hasAnyRelevantData) return null;

	let changed = false;
	const enabled = new Set(item.system.flags?.boolean ?? []);
	const updateData = { system: { flags: { dictionary: {} } }, flags: { [CFG.id]: {} } };

	if (bRegen && dRegen !== undefined) {
		updateData.system.flags.dictionary[`-=${CFG.FLAGS.regen}`] = null;
		updateData.flags[CFG.id][CFG.FLAGS.regen] = getFlagData(item, CFG.id, CFG.FLAGS.regen) ?? dRegen;
		changed = true;
	}

	const finalDotConfig = normalizedDot ?? normalizedLegacyDot;
	if (normalizedDot && !foundry.utils.deepEqual(normalizedDot, rawDot)) {
		updateData.flags[CFG.id][CFG.FLAGS.dot] = normalizedDot;
		changed = true;
	}
	else if (!normalizedDot && normalizedLegacyDot) {
		updateData.flags[CFG.id][CFG.FLAGS.dot] = normalizedLegacyDot;
		changed = true;
	}

	if ((bDot || bLegacyBleed || finalDotConfig) && !bDot) {
		enabled.add(CFG.FLAGS.dot);
		changed = true;
	}

	if (rawLegacyBleed !== undefined) {
		updateData.flags[CFG.id][`-=${CFG.LEGACY_FLAGS.bleed}`] = null;
		changed = true;
	}

	if (bLegacyBleed) {
		enabled.delete(CFG.LEGACY_FLAGS.bleed);
		changed = true;
	}

	if (dLegacyBleed !== undefined) {
		updateData.system.flags.dictionary[`-=${CFG.LEGACY_FLAGS.bleed}`] = null;
		changed = true;
	}

	if (bFastHeal && dFastHeal !== undefined) {
		updateData.system.flags.dictionary[`-=${CFG.FLAGS.fastHeal}`] = null;
		updateData.flags[CFG.id][CFG.FLAGS.fastHeal] = getFlagData(item, CFG.id, CFG.FLAGS.fastHeal) ?? dFastHeal;
		changed = true;
	}

	if (!changed) return null;

	console.debug(CFG.label, '| Migrating |', item.name, item.uuid);
	updateData.system.flags.boolean = [...enabled];
	return item.update(updateData);
}

export async function migrateActor(actor, state = { migrated: 0 }) {
	for (const item of actor.items) {
		try {
			const rv = await migrateItem(item);
			if (rv) state.migrated += 1;
		}
		catch (err) {
			console.error(CFG.label, '| Migration |', item.uuid, '| Error:', err);
		}
	}
}

export async function migrateWorld() {
	const actors = [...game.actors];
	console.log(CFG.label, '| Migration | Actors |', actors.length);
	let pct10 = Math.max(25, Math.floor(actors.length / 10));
	if (actors.length < 50) pct10 = 100;
	let i = 0;
	const state = { migrated: 0 };
	for (const item of game.items) {
		if (item.isOwner && await migrateItem(item)) state.migrated++;
	}
	for (const actor of actors) {
		if (!actor.isOwner) continue;

		i += 1;
		if (i % pct10 === 0) console.log(CFG.label, '| Migration |', limitPrecision((i / actors.length) * 100, 1), '% |', i, 'out of', actors.length);
		await migrateActor(actor, state);
	}

	/** @type {Scene[]} */
	const scenes = [...game.scenes];
	console.log(CFG.label, '| Migration | Scenes |', scenes.length);
	i = 0;
	pct10 = Math.max(3, Math.floor(scenes.length / 10));
	for (const scene of scenes) {
		i += 1;
		if (i % pct10 === 0) console.log(CFG.label, '| Migration |', limitPrecision((i / scenes.length) * 100, 1), '% |', i, 'out of', scenes.length);
		/** @type {TokenDocument[]} */
		const tokens = scene.tokens;
		for (const token of tokens) {
			if (!token.actorId) continue;
			if (token.actorLink) continue;

			const actor = token.actor;
			if (!actor) continue;

			await migrateActor(actor, state);
		}
	}

	const { migrated } = state;
	console.log(CFG.label, '| Migration | Complete |', migrated, 'Items Adjusted');
	const mod = game.modules.get(CFG.packageId);
	await game.settings.set(CFG.packageId, 'migration', mod.version);
	return state;
}

// PF1 v12 migrates its own sets. Legacy suite data is read in place.
// The public migration API remains available for explicit bulk conversion.
