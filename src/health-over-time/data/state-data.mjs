import { CFG } from '../config.mjs';
import * as data from './regen-data.mjs';
import { DocWrapper } from '../doc-wrapper.mjs';

export class HealthOverTimeState {
	trigger;

	/** @type {number} */
	time;

	card = {
		css: CFG.id,
		// round: game.i18n.format('HealthOverTime.Round', { round: combat.round }),
	};

	/** @type {Combat} */
	combat;

	/** @type {Combatant} */
	combatant;

	/** @type {Actor} */
	actor;

	/** @type {Token} */
	token;

	fastheal = {
		value: new data.HealthChange,
		actor: new data.HoTSource,
		sources: [],
	};

	regen = {
		value: new data.HealthChange,
		actor: new data.HoTSource,
		sources: [],
	};

	bleed = {
		value: new data.HealthChange,
		source: null,
		sources: [],
	};

	itemFlags = {
		get any() {
			return this.bleeding || this.regen || this.dying || this.fastHeal;
		},
		bleeding: false,
		regen: false,
		fastHeal: false,
		dying: false,
	};

	dead = false; // Dead in general
	diedNow = false; // Died on this pass

	past = new data.HealthState();
	post = new data.HealthState();
	delta = new data.HealthDelta();
	conditions = new data.ConditionState();

	stabilization = null;

	debug = {};

	status = {
		update: false, // Update happened
		nop: false, // Nothing was done
		repeat: false, // Repeat attempt to heal
		potential: 0, // Potential change
		leftover: 0, // Leftover healing
		awaken: undefined, // Did the character awaken?
		dead: false, // Is dead
		bleed: { temp: 0, normal: 0, nonlethal: 0, total: 0, typesLabel: '' }, // Where bleeding was applied to
	};

	items = {};

	constructor(actor, { combat, token, time, trigger } = {}) {
		this.trigger = trigger;
		this.actor = actor;
		this.combat = combat;
		this.combatant = combat?.combatant;
		this.token = token ?? this.combatant?.token?.object ?? this.actor.token?.object;
		this.time = time;

		const actorData = actor.system;
		this.past = new data.HealthState(actorData.attributes.hp);
		this.post = new data.HealthState(actorData.attributes.hp);

		const booleanFlags = actor.itemFlags.boolean;
		this.itemFlags.bleeding = booleanFlags[CFG.FLAGS.dot] != null || booleanFlags[CFG.LEGACY_FLAGS.bleed] != null;
		this.itemFlags.regen = booleanFlags[CFG.FLAGS.regen] != null;
		this.itemFlags.fastHeal = booleanFlags[CFG.FLAGS.fastHeal] != null;
		this.itemFlags.dying = booleanFlags[CFG.FLAGS.dying] != null;

		for (const flag of [CFG.FLAGS.regen, CFG.FLAGS.dot, CFG.FLAGS.fastHeal]) {
			this.items[flag] = [];
			const items = this.items[flag];
			const flagged = [
				...(booleanFlags[flag]?.sources ?? []),
				...(flag === CFG.FLAGS.dot ? (booleanFlags[CFG.LEGACY_FLAGS.bleed]?.sources ?? []) : []),
			];
			for (const item of flagged) {
				if (!item.isActive) continue;
				items.push(new DocWrapper(item));
			}
		}
	}
}

