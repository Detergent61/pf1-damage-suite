import { CFG } from './config.mjs';
import { getSettings } from './utility.mjs';
import { hasHealthOverTimeWork } from './common.mjs';
import { healTick } from './heal.mjs';
import { HealthOverTimeState } from './data/state-data.mjs';
import { getFlagData } from '../../scripts/shared/flags.js';

class SanityCheckError extends Error { }

export function sanityCheck(updateData) {
	const numbers = ['data.attributes.hp.value', 'data.attributes.hp.nonlethal', 'data.attributes.hp.temp'];
	const booleans = ['data.attributes.conditions.bleed'];

	const foundNonNumber = numbers.find(k => k in updateData && typeof updateData[k] !== 'number');
	const nB = booleans.find(k => k in updateData && typeof updateData[k] !== 'boolean');
	if (nB || foundNonNumber) {
		const et = new Error(); // for adjusting line number
		console.error('ERROR', nB, updateData[nB], foundNonNumber, updateData[foundNonNumber]);
		throw new SanityCheckError('Health Over Time: Internal Error: Sanity check failed', undefined, et.lineNumber - 1);
	}
}

/**
 * @param {Combat} combat
 * @param {object} changed
 * @param {object} _options
 * @param {string} userId
 */
export function onCombatUpdate(combat, changed, _options, userId) {
	if (!combat.started) return;

	// Turns aren't moving
	if (changed.round === undefined && changed.turn === undefined) return;

	/** @type {Combatant} */
	const combatant = combat.combatant,
		actor = combatant?.actor;

	// Combatant has no actor or current user is not its owner
	if (!actor?.isOwner) return;

	// Skip unsupported actor types
	if (!['character', 'npc'].includes(actor.type)) return;

	const defeated = combatant?.isDefeated ?? false;
	// Don't process tokens that are defeated.
	if (defeated) return;
	if (!hasHealthOverTimeWork(actor)) return;

	// Figure out who should update
	const owner = actor.activeOwner;
	if (owner) {
		// Has active owner, but it's not us
		if (!owner.isSelf) return;
	}
	else {
		throw new Error('No owner detected!');
	}

	const settings = getSettings();
	if (settings.debug) {
		console.debug(CFG.label, '| Combat | Round:', changed.round ?? combat.round, '| Turn:', combat.turn ?? combat.turn, '| ID:', combat.id);
		console.debug(CFG.label, '| Settings:', settings);
	}

	// TODO: Make this work better when combat is rapidly updated
	const lastState = getFlagData(actor, CFG.id, CFG.FLAGS.combatState);
	if (lastState?.id === combat.id && lastState?.round === combat.round) {
		console.warn(CFG.label, `| Already applied to ${actor.name} this round.`);
		return;
	}

	const { round, turn } = combat;
	if (trackCombatant(combatant, { round, turn, combat })) {
		processCombatUpdate({ combatant, actor, combat, turn, round });
	}
}

async function processCombatUpdate({ combatant, actor, combat, turn, round } = {}) {
	try {
		const state = new HealthOverTimeState(actor, { trigger: 'combatUpdate', combat, token: combatant.token, time: CONFIG.time.roundTime });

		await healTick(state);
	}
	finally {
		untrackCombatant(combatant, { combat, round, turn });
	}
}

// The following is excessive safeguards against repeated handlings

function trackCombatant(combatant, { round, turn, combat }) {
	const tracking = tickTracker[combat.id];
	if (!tracking) {
		console.debug(CFG.label, '| Combat not tracked!', { combatant: combatant.name });
		return false;
	}

	/** @type {Set} */
	const set = tracking[combatant.id];
	if (!set) {
		console.debug(CFG.label, '| Combatant not tracked!', { combatant: combatant.name });
		return false;
	}

	const tick = `${round}.${turn}`;
	if (set.has(tick)) {
		console.debug(CFG.label, '| Duplicate combat update (per memory tracker)', { round, turn, combatant: combatant.name });
		return false;
	}

	const last = getFlagData(combatant, CFG.id, 'last');
	if (last && last.round === round && last.turn === turn) {
		console.debug(CFG.label, '| Duplicate combat update (per combatant flag)', { round, turn, last, combatant: combatant.name });
		return false;
	}

	set.add(tick);
	return true;
}

function untrackCombatant(combatant, { round, turn, combat }) {
	const tracking = tickTracker[combat.id];
	if (!tracking) return false;

	/** @type {Set} */
	const set = tracking[combatant.id];
	if (!set) return false;

	return set.delete(`${round}.${turn}`);
}

function setupCombatTickTracker(combat) {
	tickTracker[combat.id] = {};
	for (const c of combat.combatants) {
		tickTracker[combat.id][c.id] = new Set();
	}
}

// Init tick tracker
Hooks.once('setup', () => {
	for (const combat of game.combats) {
		setupCombatTickTracker(combat);
	}
});

Hooks.on('createCombat', (combat) => {
	setupCombatTickTracker(combat);
});

Hooks.on('createCombatant', (combatant) => {
	const combat = combatant.combat;
	tickTracker[combat.id][combatant.id] = new Set();
});

Hooks.on('deleteCombat', (combat) => {
	delete tickTracker[combat.id];
});

const tickTracker = {};

