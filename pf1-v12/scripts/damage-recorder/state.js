import {
  RECORD_INCOMING,
  RECORD_OUTGOING,
  RESET_AFTER_DOT,
  RESET_ACTION,
  RESET_REST,
  RESET_TURN_END,
  RESET_TURN_START,
  SKIP_OUTGOING_RECORDING,
  SOCKET_NAME,
} from "./constants.js";
import {
  getActionTag,
  getActionUuid,
  getDirectionRecorderConfig,
  getItemRollDataKey,
  getRecorderConfig,
} from "./config.js";
import {
  createDamageSourceContext,
  damageRecordingTargetMatchesAllowedUuids,
  damageSourceMatchesAllowedUuids,
  damageTargetMatchesAllowedUuids,
  getDamageSourceActors,
} from "./source-matching.js";

const incomingRecordsByActorUuid = new Map();
const outgoingRecordsByActorUuid = new Map();
const incomingRecordTotalsByActorUuid = new Map();
const outgoingRecordTotalsByActorUuid = new Map();
let recordableEntriesByActor = new WeakMap();
const EMPTY_ENTRIES = Object.freeze([]);

function toRecordValue(value) {
  return Math.max(0, Number(value) || 0);
}

export function getActorUuid(actor) {
  if (!actor) return "";
  return actor.uuid ?? (actor.id ? `Actor.${actor.id}` : "");
}

function recordsForDirection(direction = RECORD_INCOMING) {
  return direction === RECORD_OUTGOING ? outgoingRecordsByActorUuid : incomingRecordsByActorUuid;
}

function totalsForDirection(direction = RECORD_INCOMING) {
  return direction === RECORD_OUTGOING ? outgoingRecordTotalsByActorUuid : incomingRecordTotalsByActorUuid;
}

function actorRecordMap(actorUuid, { create = false, direction = RECORD_INCOMING } = {}) {
  if (!actorUuid) return null;
  const recordsByActorUuid = recordsForDirection(direction);
  let records = recordsByActorUuid.get(actorUuid);
  if (!records && create) {
    records = new Map();
    recordsByActorUuid.set(actorUuid, records);
  }
  return records ?? null;
}

export function getRecordedDamage(actorUuid, itemId, { direction = RECORD_INCOMING } = {}) {
  return actorRecordMap(actorUuid, { direction })?.get(itemId) ?? 0;
}

export function getItemRecordedDamage(item, { direction = RECORD_INCOMING } = {}) {
  return getRecordedDamage(getActorUuid(item?.actor), item?.id, { direction });
}

export function getItemRecordedOutgoingDamage(item) {
  return getItemRecordedDamage(item, { direction: RECORD_OUTGOING });
}

export function getActorRecordedDamageTotal(actor, { direction = RECORD_INCOMING } = {}) {
  return totalsForDirection(direction).get(getActorUuid(actor)) ?? 0;
}

export function getActorRecordedOutgoingDamageTotal(actor) {
  return getActorRecordedDamageTotal(actor, { direction: RECORD_OUTGOING });
}

function collectionSize(collection) {
  if (!collection) return 0;
  if (typeof collection.size === "number") return collection.size;
  if (typeof collection.length === "number") return collection.length;
  return null;
}

export function invalidateActorRecordableCache(actor) {
  if (!actor || (typeof actor !== "object" && typeof actor !== "function")) return;
  recordableEntriesByActor.delete(actor);
}

function getRecordableItemEntries(actor, direction = RECORD_INCOMING) {
  if (!actor || (typeof actor !== "object" && typeof actor !== "function")) return EMPTY_ENTRIES;

  const items = actor.items;
  const itemCount = collectionSize(items);
  const cached = recordableEntriesByActor.get(actor);
  if (cached && cached.items === items && cached.itemCount === itemCount) return cached[direction];

  // Attackers also become defenders. Index both directions in the same pass.
  const index = { items, itemCount, [RECORD_INCOMING]: [], [RECORD_OUTGOING]: [] };
  for (const item of items ?? []) {
    const config = getRecorderConfig(item);
    if (!(config.incoming.enabled || config.outgoing.enabled) || !item.actor) continue;
    if (config.incoming.enabled) index[RECORD_INCOMING].push({ item, directionConfig: config.incoming });
    if (config.outgoing.enabled) index[RECORD_OUTGOING].push({ item, directionConfig: config.outgoing });
  }
  recordableEntriesByActor.set(actor, index);
  return index[direction];
}

function itemCanRecordDamage(item) {
  return item?.isActive !== false;
}

function actionMatchesDirectionConfig(config, action) {
  if (!config.enabled || !config.resets.includes(RESET_ACTION)) return false;
  if (config.actionUuid) return getActionUuid(action) === config.actionUuid;
  if (!config.actionTag) return false;
  return getActionTag(action) === config.actionTag;
}

// PF1 calls this hook even for cached roll data. Resolve the owner and read
// the two running totals once, including for the legacy incoming alias.
function writeRecordTotals(rollData, uuid) {
  rollData.damage ??= {};
  const record = rollData.damage.record ??= {};
  record.incoming ??= {};
  record.outgoing ??= {};
  record.total = record.incoming.total = incomingRecordTotalsByActorUuid.get(uuid) ?? 0;
  record.outgoing.total = outgoingRecordTotalsByActorUuid.get(uuid) ?? 0;
  return record;
}

export function applyActorRecordedDamageRollData(actor, rollData) {
  writeRecordTotals(rollData, getActorUuid(actor));
}

export function applyItemRecordedDamageRollData(item, rollData) {
  const uuid = getActorUuid(item?.actor);
  const record = writeRecordTotals(rollData, uuid);
  const config = getRecorderConfig(item);
  if (!config.incoming.enabled && !config.outgoing.enabled) return;

  const key = getItemRollDataKey(item);
  if (config.incoming.enabled) {
    const value = getRecordedDamage(uuid, item.id);
    record.item = record.incoming.item = value;
    if (key) record[key] = record.incoming[key] = value;
  }
  if (config.outgoing.enabled) {
    const value = getRecordedDamage(uuid, item.id, { direction: RECORD_OUTGOING });
    record.outgoing.item = value;
    if (key) record.outgoing[key] = value;
  }
}

export function invalidateActorRollData(actor) {
  if (!actor) return;
  if ("_rollData" in actor) actor._rollData = null;
  if (actor.system && "_rollData" in actor.system) actor.system._rollData = null;
}

function resolveActor(actorUuid) {
  if (!actorUuid) return null;

  try {
    const resolved =
      globalThis.foundry?.utils?.fromUuidSync?.(actorUuid) ??
      globalThis.fromUuidSync?.(actorUuid);
    if (resolved?.documentName === "Actor") return resolved;
    if (resolved?.actor?.documentName === "Actor") return resolved.actor;
  } catch (_error) {
    // Fall through to world actor lookup.
  }

  const actorId = actorUuid.startsWith("Actor.") ? actorUuid.slice(6) : actorUuid;
  return globalThis.game?.actors?.get?.(actorId) ?? null;
}

function escapeAttributeValue(value) {
  return String(value ?? "").replaceAll("\\", "\\\\").replaceAll("\"", "\\\"");
}

function updateRenderedCounters(actorUuid, itemId, value, direction = RECORD_INCOMING) {
  const doc = globalThis.document;
  if (!doc?.querySelectorAll) return;

  const selector = [
    "[data-pf1-dr-current]",
    `[data-actor-uuid="${escapeAttributeValue(actorUuid)}"]`,
    `[data-item-id="${escapeAttributeValue(itemId)}"]`,
    `[data-pf1-dr-direction="${escapeAttributeValue(direction)}"]`,
  ].join("");

  for (const element of doc.querySelectorAll(selector)) {
    element.textContent = String(value);
  }
}

function emitChanges(actorUuid, changes, direction = RECORD_INCOMING) {
  if (!changes.length) return;
  const socket = globalThis.game?.socket;
  if (!socket?.emit) return;

  socket.emit(SOCKET_NAME, {
    type: "records",
    sender: globalThis.game?.user?.id,
    actorUuid,
    direction,
    changes,
  });
}

function updateActorRecordTotal(actorUuid, delta, direction = RECORD_INCOMING) {
  if (!delta) return;

  const totalsByActorUuid = totalsForDirection(direction);
  const nextTotal = (totalsByActorUuid.get(actorUuid) ?? 0) + delta;
  if (nextTotal > 0) {
    totalsByActorUuid.set(actorUuid, nextTotal);
  } else {
    totalsByActorUuid.delete(actorUuid);
  }
}

function commitRecordResult(actorUuid, itemId, value, { actor = null, direction = RECORD_INCOMING } = {}) {
  value = toRecordValue(value);
  const previousValue = getRecordedDamage(actorUuid, itemId, { direction });
  if (previousValue === value) return { value, changed: false };

  const recordsByActorUuid = recordsForDirection(direction);
  const records = actorRecordMap(actorUuid, { create: value > 0, direction });

  if (value > 0) {
    records.set(itemId, value);
  } else if (records) {
    records.delete(itemId);
    if (records.size === 0) recordsByActorUuid.delete(actorUuid);
  }

  updateActorRecordTotal(actorUuid, value - previousValue, direction);

  const liveActor = actor ?? resolveActor(actorUuid);
  invalidateActorRollData(liveActor);
  updateRenderedCounters(actorUuid, itemId, value, direction);
  globalThis.Hooks?.callAll?.("pf1DamageRecorderChanged", liveActor, itemId, value, direction);
  return { value, changed: true };
}

function commitRecord(actorUuid, itemId, value, { actor = null, direction = RECORD_INCOMING } = {}) {
  const result = commitRecordResult(actorUuid, itemId, value, { actor, direction });
  return result.value;
}

function commitItemRecordChange(actorUuid, itemId, value, options = {}) {
  const result = commitRecordResult(actorUuid, itemId, value, options);
  return result.changed ? { itemId, value: result.value } : null;
}

function hasOutgoingSourceHint(options) {
  if (!options) return false;
  if (options.sourceActor || options.action || options.item || options._pf1PhmSourceItem) return true;
  if (options.message || options.reference) return true;
  if (options._pf1DamageRecorderSourceActorUuid) return true;
  if (options._pf1DamageRecorderSourceItemUuid) return true;
  if (options._pf1PhmFinalSourceActorUuid || options._pf1PhmFinalSourceItemUuid) return true;
  if (options._pf1PhmOutgoingAdjustment?.sourceUuids) return true;
  if (options._pf1PhmItemAdjustment?.sourceUuids) return true;
  return false;
}

function recordOutgoingDamageFromIncomingCall(actor, damageTaken, options, sourceContext) {
  if (options?.[SKIP_OUTGOING_RECORDING]) return [];
  if (!hasOutgoingSourceHint(options)) return [];
  return recordOutgoingDamageForTarget(actor, damageTaken, options, sourceContext);
}

export function setItemRecordedDamage(item, value, { broadcast = true, direction = RECORD_INCOMING } = {}) {
  const actor = item?.actor;
  const actorUuid = getActorUuid(actor);
  if (!actorUuid || !item?.id) return 0;

  const result = commitRecordResult(actorUuid, item.id, value, { actor, direction });
  if (broadcast && result.changed) emitChanges(actorUuid, [{ itemId: item.id, value: result.value }], direction);
  return result.value;
}

export function resetItemRecordedDamage(item, options = {}) {
  return setItemRecordedDamage(item, 0, options);
}

/** Every client sees the deletion, so each one clears its own counters. */
export function forgetItemRecords(item) {
  for (const direction of [RECORD_INCOMING, RECORD_OUTGOING]) {
    resetItemRecordedDamage(item, { broadcast: false, direction });
  }
}

export function recordDamageForActor(actor, damageTaken, options = {}) {
  damageTaken = toRecordValue(damageTaken);
  if (damageTaken <= 0) return [];

  const actorUuid = getActorUuid(actor);
  if (!actorUuid) {
    recordOutgoingDamageFromIncomingCall(actor, damageTaken, options);
    return [];
  }

  const entries = getRecordableItemEntries(actor, RECORD_INCOMING);
  if (!entries.length) {
    recordOutgoingDamageFromIncomingCall(actor, damageTaken, options);
    return [];
  }

  const changes = [];
  const needsSourceContext = entries.some(({ directionConfig }) => directionConfig.allowedSourceUuids.length > 0);
  const sourceContext = needsSourceContext ? createDamageSourceContext(actor, options) : null;
  for (const { item, directionConfig } of entries) {
    if (!itemCanRecordDamage(item)) continue;
    if (
      directionConfig.allowedSourceUuids.length > 0 &&
      !damageSourceMatchesAllowedUuids(directionConfig.allowedSourceUuids, sourceContext)
    ) continue;

    const nextValue = getRecordedDamage(actorUuid, item.id) + damageTaken;
    const change = commitItemRecordChange(actorUuid, item.id, nextValue, { actor });
    if (change) changes.push(change);
  }

  emitChanges(actorUuid, changes);
  recordOutgoingDamageFromIncomingCall(actor, damageTaken, options, sourceContext);
  return changes;
}

export function recordOutgoingDamageForTarget(targetActor, damageDealt, options = {}, sourceContext = null) {
  damageDealt = toRecordValue(damageDealt);
  if (damageDealt <= 0) return [];

  sourceContext ??= createDamageSourceContext(targetActor, options);
  const results = [];

  for (const actor of getDamageSourceActors(sourceContext)) {
    const actorUuid = getActorUuid(actor);
    if (!actorUuid) continue;

    const entries = getRecordableItemEntries(actor, RECORD_OUTGOING);
    if (!entries.length) continue;

    const changes = [];
    for (const { item, directionConfig } of entries) {
      if (!itemCanRecordDamage(item)) continue;
      if (
        directionConfig.allowedTargetUuids.length > 0 &&
        !damageTargetMatchesAllowedUuids(directionConfig.allowedTargetUuids, targetActor)
      ) continue;
      if (
        directionConfig.allowedRecordingTargetUuids.length > 0 &&
        !damageRecordingTargetMatchesAllowedUuids(
          directionConfig.allowedRecordingTargetUuids,
          sourceContext,
          item,
        )
      ) continue;

      const nextValue = getRecordedDamage(actorUuid, item.id, { direction: RECORD_OUTGOING }) + damageDealt;
      const change = commitItemRecordChange(actorUuid, item.id, nextValue, { actor, direction: RECORD_OUTGOING });
      if (change) changes.push(change);
    }

    emitChanges(actorUuid, changes, RECORD_OUTGOING);
    if (changes.length) results.push({ actorUuid, changes });
  }

  return results;
}

export function resetActorRecords(actor, resetMode, { broadcast = false, direction = RECORD_INCOMING } = {}) {
  const actorUuid = getActorUuid(actor);
  if (!actorUuid) return [];

  const changes = [];
  for (const { item, directionConfig } of getRecordableItemEntries(actor, direction)) {
    if (!directionConfig.resets.includes(resetMode)) continue;

    const change = commitItemRecordChange(actorUuid, item.id, 0, { actor, direction });
    if (change) changes.push(change);
  }

  if (broadcast) emitChanges(actorUuid, changes, direction);
  return changes;
}

function resetActorRecordsForAllDirections(actor, resetMode, { broadcast = false } = {}) {
  return [
    ...resetActorRecords(actor, resetMode, { broadcast, direction: RECORD_INCOMING }),
    ...resetActorRecords(actor, resetMode, { broadcast, direction: RECORD_OUTGOING }),
  ];
}

export function resetActionRecord(actionUse, { broadcast = true } = {}) {
  const action = actionUse?.action;
  const usedItem = actionUse?.item ?? action?.item;
  const actor = usedItem?.actor ?? action?.actor;
  const actorUuid = getActorUuid(actor);
  if (!actorUuid) return false;

  const changes = [];
  const incomingChanges = [];
  const outgoingChanges = [];
  const directions = [RECORD_INCOMING, RECORD_OUTGOING];

  for (const direction of directions) {
    const entries = actor
      ? getRecordableItemEntries(actor, direction)
      : (
        usedItem
          ? [{
            item: usedItem,
            directionConfig: getDirectionRecorderConfig(getRecorderConfig(usedItem), direction),
          }]
          : EMPTY_ENTRIES
      );

    for (const { item, directionConfig } of entries) {
      if (!actionMatchesDirectionConfig(directionConfig, action)) continue;
      const change = commitItemRecordChange(actorUuid, item.id, 0, { actor, direction });
      if (!change) continue;

      changes.push({ ...change, direction });
      if (direction === RECORD_OUTGOING) outgoingChanges.push(change);
      else incomingChanges.push(change);
    }
  }

  if (broadcast) {
    emitChanges(actorUuid, incomingChanges, RECORD_INCOMING);
    emitChanges(actorUuid, outgoingChanges, RECORD_OUTGOING);
  }
  return changes.length > 0;
}

export function resetTurnStart(actor) {
  return resetActorRecordsForAllDirections(actor, RESET_TURN_START);
}

export function resetTurnEnd(actor) {
  return resetActorRecordsForAllDirections(actor, RESET_TURN_END);
}

export function resetAfterDot(actor, options) {
  return resetActorRecordsForAllDirections(actor, RESET_AFTER_DOT, options);
}

export function resetRest(actor, { broadcast = true } = {}) {
  return resetActorRecordsForAllDirections(actor, RESET_REST, { broadcast });
}

export function resetActionConfiguredItems(actor) {
  return resetActorRecordsForAllDirections(actor, RESET_ACTION);
}

export function registerSocket() {
  globalThis.game?.socket?.on?.(SOCKET_NAME, (data) => {
    if (!data || data.type !== "records") return;
    if (data.sender && data.sender === globalThis.game?.user?.id) return;
    if (!Array.isArray(data.changes)) return;

    const actor = resolveActor(data.actorUuid);
    const direction = data.direction === RECORD_OUTGOING ? RECORD_OUTGOING : RECORD_INCOMING;
    for (const change of data.changes) {
      if (!change?.itemId) continue;
      commitRecord(data.actorUuid, change.itemId, change.value, { actor, direction });
    }
  });
}

export function clearAllRecords() {
  incomingRecordsByActorUuid.clear();
  outgoingRecordsByActorUuid.clear();
  incomingRecordTotalsByActorUuid.clear();
  outgoingRecordTotalsByActorUuid.clear();
  recordableEntriesByActor = new WeakMap();
}

export const _testing = {
  incomingRecordsByActorUuid,
  outgoingRecordsByActorUuid,
  commitRecord,
};
