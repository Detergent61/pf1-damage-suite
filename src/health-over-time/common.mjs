import { CFG } from './config.mjs';
import { HealthOverTimeState } from './data/state-data.mjs';

const HEALTH_OVER_TIME_FLAGS = Object.freeze([
	CFG.FLAGS.regen,
	CFG.FLAGS.dot,
	CFG.LEGACY_FLAGS.bleed,
	CFG.FLAGS.fastHeal,
	CFG.FLAGS.dying,
]);

export const signNum = new Intl.NumberFormat(undefined, { signDisplay: 'always' }).format;

/**
 * @param {Actor|Item} thing
 * @param {any} permission
 * @returns {User[]}
 */
export const getUsers = (thing, permission) => game.users.filter(user => thing.testUserPermission(user, permission));

export async function setDefeated(d, defeated) {
	try {
		await d.combat.updateEmbeddedDocuments('Combatant', [{ _id: d.combatant.id, defeated }]);
		const status = CONFIG.statusEffects.find(ae => ae.id === CONFIG.specialStatusEffects.DEFEATED);
		const effect = d.token.actor && status ? status : CONFIG.controlIcons.defeated;
		return d.token.toggleEffect(effect, { active: true, overlay: true });
	}
	catch (err) {
		console.error('Error marking combatant defeated:', err);
	}
};

/**
 * TODO: Turn this into a class.
 *
 * @param {Actor} actor
 * @param {object} [options]
 * @param {Combat} [options.combat]
 * @param {number} [options.time]
 */
export const initHoTData = (actor, { combat, time } = {}) => new HealthOverTimeState(actor, { combat, time });

/**
 * Tests if an item is relevant to this module's functionality.
 *
 * @param {Item} item
 * @returns {boolean}
 */
export const isRelevantItem = (item) => item.getItemBooleanFlags().some(flag => HEALTH_OVER_TIME_FLAGS.includes(flag));

/**
 * Cheap combat-update filter before constructing a full tick state.
 *
 * @param {Actor} actor
 * @returns {boolean}
 */
export function hasHealthOverTimeWork(actor) {
	if (actor?.statuses?.has?.('dying')) return true;

	const traits = actor?.system?.traits;
	if (`${traits?.regen ?? ''}`.trim() || `${traits?.fastHealing ?? ''}`.trim()) {
		return true;
	}

	const booleanFlags = actor?.itemFlags?.boolean;
	return HEALTH_OVER_TIME_FLAGS.some(flag => booleanFlags?.[flag] != null);
}

/**
 * Make sure number is actually a number.
 *
 * @param {any} num
 * @returns {number}
 */
export const sanitizeNum = (num) => Number.isFinite(num) ? num : 0;

