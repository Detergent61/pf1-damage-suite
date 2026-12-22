import { CFG } from "./config.mjs";
import { hasHealthOverTimeWork } from "./common.mjs";
import { healTick } from "./heal.mjs";
import { HealthOverTimeState } from "./data/state-data.mjs";
import { getFlagData } from "../../scripts/shared/flags.js";

// Combat documents keep changing during asynchronous rolls and updates.
// Serialize turns on the affected actor, including multiple linked combatants.
const queues = new WeakMap();

export function onCombatUpdate(combat, changed) {
  if (!combat.started || (changed.round === undefined && changed.turn === undefined)) return;
  const { combatant, round, id } = combat;
  const actor = combatant?.actor;
  if (!actor?.isOwner || combatant.isDefeated || !["character", "npc"].includes(actor.type)) return;
  if (!hasHealthOverTimeWork(actor) || actor.activeOwner?.id !== game.user.id) return;

  const previous = queues.get(actor);
  if (previous?.id === id && previous.round === round) return previous.promise;

  const promise = (previous?.promise ?? Promise.resolve()).then(async () => {
    const last = getFlagData(actor, CFG.id, CFG.FLAGS.combatState);
    if (last?.id === id && last.round === round) return;
    const state = new HealthOverTimeState(actor, {
      trigger: "combatUpdate", combat, combatant, round,
      token: combatant.token?.object ?? combatant.token, time: CONFIG.time.roundTime,
    });
    await healTick(state);
  }).catch(error => {
    console.error(CFG.label, actor.uuid, error);
  }).finally(() => {
    if (queues.get(actor)?.promise === promise) queues.delete(actor);
  });
  queues.set(actor, { id, round, promise });
  return promise;
}
