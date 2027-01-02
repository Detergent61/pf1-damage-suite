import {
  ACTIVE_MODULE_ID,
  CONFIG_FLAG,
  MODULE_ID,
  MODULE_TITLE,
} from "./constants.js";
import "./item-hints.js";
import { exposeSuiteApi } from "../shared/module-ids.js";
import { invalidateItemConfigCache } from "./config.js";
import { captureHealthState, getDamageTaken } from "./health.js";
import {
  applyActorRecordedDamageRollData,
  applyItemRecordedDamageRollData,
  forgetItemRecords,
  getActorRecordedDamageTotal,
  getActorRecordedOutgoingDamageTotal,
  getItemRecordedDamage,
  getItemRecordedOutgoingDamage,
  invalidateActorRecordableCache,
  recordOutgoingDamageForTarget,
  recordDamageForActor,
  registerSocket,
  resetAfterDot,
  resetActionRecord,
  resetTurnEnd,
  resetRest,
  resetTurnStart,
} from "./state.js";
import { registerItemSheetHooks } from "./item-sheet.js";

const combatTurnState = new Map();
const HEALTH_OVER_TIME_MODULE_ID = "pf1-health-over-time";
const HEALTH_OVER_TIME_COMBAT_STATE = `flags.${HEALTH_OVER_TIME_MODULE_ID}.combatState`;
const activeTimings = new WeakMap();

function beginTiming(actor) {
  if (!game.settings.get(ACTIVE_MODULE_ID, "debugLogging")) return null;
  const timing = { start: performance.now(), calls: 0, rollDataMs: 0 };
  activeTimings.set(actor, timing);
  return timing;
}

function registerApplyDamageWrapper() {
  const wrapperApi = globalThis.libWrapper;
  if (!wrapperApi?.register) {
    console.error(`${MODULE_TITLE} | libWrapper is unavailable; damage recording was not registered.`);
    return false;
  }

  wrapperApi.register(
    ACTIVE_MODULE_ID,
    "pf1.documents.ActorPF.prototype.applyDamage",
    async function recordPostMitigationDamage(wrapped, value = 0, options = {}) {
      const timing = beginTiming(this);
      const before = captureHealthState(this);
      let result;
      try {
        result = await wrapped.call(this, value, options);
      } finally {
        if (timing) activeTimings.delete(this);
      }
      const applied = timing && performance.now();
      const after = captureHealthState(this, { useWoundsAndVigor: before.useWoundsAndVigor });
      const damageTaken = getDamageTaken(before, after);

      if (result && damageTaken > 0) {
        // The incoming path also records outgoing damage from the same context.
        recordDamageForActor(this, damageTaken, options);
      }
      if (timing) {
        const ms = n => Number(n.toFixed(2));
        console.log("PF1 Damage Suite | Apply", this.name, {
          unlinked: !!this.isToken,
          actorApplyMs: ms(applied - timing.start),
          suiteRollDataCalls: timing.calls,
          suiteRollDataMsWithinApply: ms(timing.rollDataMs),
          recorderAfterApplyMs: ms(performance.now() - applied),
        });
      }
      return result;
    },
    wrapperApi.WRAPPER,
  );

  return true;
}

function itemFromRollDataDocument(doc) {
  if (!doc) return null;
  if (doc.documentName === "Item" || doc.constructor?.documentName === "Item") return doc;
  if (doc.item?.documentName === "Item" || doc.item?.constructor?.documentName === "Item") return doc.item;
  return null;
}

function registerRollDataHook() {
  globalThis.Hooks?.on("pf1.rollData", (doc, rollData) => {
    const item = itemFromRollDataDocument(doc);
    const timing = activeTimings.get(item ? item.actor : doc);
    const start = timing && performance.now();
    if (item) {
      applyItemRecordedDamageRollData(item, rollData);
    } else if (doc?.documentName === "Actor" || doc?.constructor?.documentName === "Actor") {
      applyActorRecordedDamageRollData(doc, rollData);
    }
    if (timing) {
      timing.calls++;
      timing.rollDataMs += performance.now() - start;
    }
  });
}

function combatState(combat) {
  const combatant = combat?.combatant;
  return {
    key: combatant ? `${combat.round}.${combat.turn}.${combatant.id}` : "",
    combatantId: combatant?.id ?? "",
  };
}

function rememberCombatTurn(combat) {
  if (!combat?.id) return;
  combatTurnState.set(combat.id, combatState(combat));
}

function registerCombatHooks() {
  for (const combat of globalThis.game?.combats ?? []) rememberCombatTurn(combat);

  globalThis.Hooks?.on("createCombat", rememberCombatTurn);
  globalThis.Hooks?.on("deleteCombat", (combat) => {
    if (!combat?.id) return;

    const previous = combatTurnState.get(combat.id);
    const actor = previous?.combatantId
      ? combat.combatants?.get?.(previous.combatantId)?.actor
      : combat.combatant?.actor;
    if (actor) resetTurnEnd(actor);

    combatTurnState.delete(combat.id);
  });

  globalThis.Hooks?.on("updateCombat", (combat, changed) => {
    if (!combat?.started) return;
    if (changed.round === undefined && changed.turn === undefined && changed.started === undefined) return;

    const current = combatState(combat);
    const previous = combatTurnState.get(combat.id);
    if (previous?.key === current.key) return;

    const previousActor = previous?.combatantId
      ? combat.combatants?.get?.(previous.combatantId)?.actor
      : null;
    if (previousActor) resetTurnEnd(previousActor);

    const currentActor = combat.combatant?.actor;
    if (currentActor) resetTurnStart(currentActor);

    combatTurnState.set(combat.id, current);
  });
}

function registerActionResetHook() {
  globalThis.Hooks?.on("pf1.action.finished", (actionUse) => {
    resetActionRecord(actionUse);
  });
}

function registerActorRestResetHook() {
  globalThis.Hooks?.on("pf1.rest", (actor) => {
    resetRest(actor);
  });
}

function hasChangedProperty(changes, path) {
  if (!changes) return false;
  if (Object.prototype.hasOwnProperty.call(changes, path)) return true;
  if (Object.keys(changes).some((key) => key.startsWith(`${path}.`))) return true;

  let current = changes;
  for (const part of path.split(".")) {
    if (!current || !Object.prototype.hasOwnProperty.call(current, part)) return false;
    current = current[part];
  }
  return true;
}

function registerHealthOverTimeResetHook() {
  globalThis.Hooks?.on("updateActor", (actor, changes) => {
    if (!hasChangedProperty(changes, HEALTH_OVER_TIME_COMBAT_STATE)) return;
    resetAfterDot(actor);
  });
}

function itemActor(item) {
  if (item?.actor) return item.actor;
  if (item?.parent?.documentName === "Actor" || item?.parent?.constructor?.documentName === "Actor") return item.parent;
  return null;
}

function invalidateItemCaches(item) {
  invalidateItemConfigCache(item);
  invalidateActorRecordableCache(itemActor(item));
}

function hasRecorderConfigChange(changes) {
  return (
    hasChangedProperty(changes, `flags.${MODULE_ID}`) ||
    hasChangedProperty(changes, `flags.${MODULE_ID}.${CONFIG_FLAG}`) ||
    hasChangedProperty(changes, `flags.${MODULE_ID}.-=${CONFIG_FLAG}`)
  );
}

function handleItemUpdate(item, changes) {
  if (!hasRecorderConfigChange(changes)) return;
  invalidateItemCaches(item);
}

function handleItemDelete(item) {
  forgetItemRecords(item);
  invalidateItemCaches(item);
}

function registerCacheInvalidationHooks() {
  globalThis.Hooks?.on("createItem", invalidateItemCaches);
  globalThis.Hooks?.on("updateItem", handleItemUpdate);
  globalThis.Hooks?.on("deleteItem", handleItemDelete);
}

globalThis.Hooks?.once("init", () => {
  registerItemSheetHooks();
});

globalThis.Hooks?.once("pf1.ready", () => {
  registerSocket();
  registerRollDataHook();
  registerCombatHooks();
  registerActionResetHook();
  registerActorRestResetHook();
  registerHealthOverTimeResetHook();
  registerCacheInvalidationHooks();
  registerApplyDamageWrapper();

  const moduleRecord = exposeSuiteApi("damageRecorder", {
    featureId: MODULE_ID,
    getActorRecordedDamageTotal,
    getActorRecordedOutgoingDamageTotal,
    getItemRecordedDamage,
    getItemRecordedOutgoingDamage,
    recordDamageForActor,
    recordOutgoingDamageForTarget,
    resetActionRecord,
    resetRest,
  });

  console.log(`${MODULE_TITLE} | ${moduleRecord?.version ?? "unknown"} | Ready`);
});
