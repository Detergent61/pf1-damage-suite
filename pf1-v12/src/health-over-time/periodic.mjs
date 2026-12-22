import { damagePart, resolveTypedDamage } from "../../scripts/shared/damage.js";
import { prepareOutgoingHealingInput } from "../../scripts/phm/adjustments.js";
import { applyHealingConditions } from "../../scripts/phm/healing-conditions.js";
import { actorUsesWoundsAndVigor } from "../../scripts/damage-recorder/health.js";
import { recordDamageForActor, resetAfterDot } from "../../scripts/damage-recorder/state.js";
import { resolveLinkedSourceActor } from "./source-link-integration.mjs";
import { HealthState } from "./data/regen-data.mjs";
import { CFG } from "./config.mjs";

function sourceOptions(source) {
  const item = source?.document;
  const sourceActor = resolveLinkedSourceActor(source);
  // The affected actor generally owns the buff. Credit only its explicit source.
  return {
    _pf1DsPeriodic: true,
    _pf1PhmSourceItem: item,
    sourceActor,
    reference: source?.reference,
    interactive: false, dialog: false,
  };
}

export function outgoingHealing(source) {
  if (!source?.value) return 0;
  const options = sourceOptions(source);
  return -prepareOutgoingHealingInput(options.sourceActor, -source.value, options).value;
}

export function incomingHealing(actor, amount) {
  const options = { value: -amount, isHealing: true, _pf1PhmItemPrepared: true, _pf1PhmOutgoingPrepared: true };
  applyHealingConditions(actor, options);
  return options;
}

// Ordinary HP uses one document update for the whole turn. Defenses are resolved
// per source before batching, so two different hits never share a DR allowance.
export class Tick {
  constructor(data) {
    this.data = data;
    this.actor = data.actor;
    this.useVigor = actorUsesWoundsAndVigor(this.actor);
    this.records = [];
    this.wounds = 0;
    this.initial = this.read();
    data.past = new HealthState(this.initial);
    data.post = new HealthState(this.initial);
  }

  read() {
    const attributes = this.actor.system.attributes;
    return new HealthState(this.useVigor ? attributes.vigor : attributes.hp);
  }

  async damage(source) {
    const types = source.resolvedTypes ?? [];
    if (!(source.value > 0)) return;
    const hit = resolveTypedDamage(this.actor, source.value, {
      ...sourceOptions(source),
      instances: [damagePart(source.value, types)],
      asNonlethal: types.includes("nonlethal"),
    });
    if (hit.value <= 0) return;
    await this.apply(hit.value, hit.options);
  }

  async apply(value, options) {
    if (!value) return;
    const d = this.data;
    const before = new HealthState(d.post);
    const wounds = this.actor.system.attributes.wounds?.value ?? 0;
    if (this.useVigor) {
      // PF1 owns vigor overflow, critical wounds and nonlethal handling.
      await this.actor.applyDamage(value, { ...options, _pf1DsResolved: true });
      d.post = this.read();
      this.wounds += (this.actor.system.attributes.wounds?.value ?? 0) - wounds;
    } else {
      const input = { ...options, value, ratio: 1, reduction: 0, _pf1DsResolved: true,
        dualHeal: game.settings.get("pf1", "dualHeal") };
      Hooks.callAll("pf1.damage.configure", this.actor, input);
      let amount = Math.floor(input.value * input.ratio);
      amount -= Math.sign(amount) * Math.min(Math.abs(amount), input.reduction);
      const hp = d.post;
      if (amount < 0) {
        if (input.dualHeal || input.asNonlethal) hp.nonlethal = Math.max(0, hp.nonlethal + amount);
        if (!input.asNonlethal) hp.value = Math.min(hp.max, hp.value - amount);
      } else {
        if (input.asNonlethal) {
          const absorbed = Math.min(Math.max(0, hp.max - hp.nonlethal), amount);
          hp.nonlethal += absorbed;
          amount -= absorbed;
        }
        const temp = Math.min(hp.temp, amount);
        hp.temp -= temp;
        hp.value -= amount - temp;
      }
    }
    const losses = {
      normal: Math.max(0, before.value - d.post.value),
      temp: Math.max(0, before.temp - d.post.temp),
      nonlethal: Math.max(0, d.post.nonlethal - before.nonlethal),
    };
    const damage = losses.normal + losses.temp + losses.nonlethal +
      (this.useVigor ? Math.max(0, wounds - this.actor.system.attributes.wounds.value) : 0);
    if (damage > 0) {
      for (const key of Object.keys(losses)) d.status.bleed[key] += losses[key];
      d.status.bleed.total += damage;
      if (!this.useVigor) this.records.push({ damage, options });
    }
  }

  async commit() {
    const d = this.data;
    if (!d.post.valid) throw new Error("Invalid Health Over Time result");
    const update = {};
    for (const field of ["value", "nonlethal", "temp"]) {
      d.delta[field] = d.post[field] - this.initial[field];
      if (!this.useVigor && d.delta[field]) update["system.attributes.hp." + field] = d.post[field];
    }
    d.delta.wounds = this.wounds;
    d.status.update = !!(d.delta.value || d.delta.temp || d.delta.nonlethal || this.wounds);
    if (d.combat) update["flags." + CFG.id + "." + CFG.FLAGS.combatState] = {
      id: d.combat.id, round: d.round ?? d.combat.round,
    };
    if (Object.keys(update).length && !await this.actor.update(update)) return false;
    // Publish only committed hits, even when healing cancels their net HP delta.
    for (const {damage, options} of this.records) recordDamageForActor(this.actor, damage, options);
    if (d.combat && this.records.length) resetAfterDot(this.actor, { broadcast: true });
    return true;
  }
}
