import { normalizeRecorderConfig, normalizeUuidList } from "./config.js";
import { RECORDING_TARGET_SELF } from "./constants.js";
import { getFlagData } from "../shared/flags.js";

const SOURCE_LINK_ID = "pf1-source-link";
const SOURCE_LINK_FLAG = "sourceActor";
const resolvedAllowedActorsByList = new WeakMap();

function isCleanUuidArray(value) {
  return Array.isArray(value) && value.every((uuid) => {
    if (typeof uuid !== "string") return false;
    const trimmed = uuid.trim();
    return trimmed && trimmed === uuid;
  });
}

function asUuidList(value) {
  return isCleanUuidArray(value) ? value : normalizeUuidList(value);
}

function fromUuidSyncSafe(uuid) {
  if (!uuid || typeof uuid !== "string") return null;

  try {
    return (
      globalThis.foundry?.utils?.fromUuidSync?.(uuid) ??
      globalThis.fromUuidSync?.(uuid) ??
      null
    );
  } catch (_error) {
    return null;
  }
}

function asActor(document) {
  if (document?.documentName === "Actor") return document;
  if (document?.actor?.documentName === "Actor") return document.actor;
  return null;
}

function asItem(document) {
  if (document?.documentName === "Item") return document;
  if (document?.item?.documentName === "Item") return document.item;
  if (document?.itemSource?.documentName === "Item") return document.itemSource;
  return null;
}

function asAction(document) {
  if (document?.documentName === "Action") return document;
  if (document?.action?.documentName === "Action") return document.action;
  if (document?.actionSource?.documentName === "Action") return document.actionSource;
  return null;
}

function actorUuid(actor) {
  return actor?.uuid ?? (actor?.id ? `Actor.${actor.id}` : "");
}

function documentUuid(document) {
  return String(document?.uuid ?? "").trim();
}

function resolveActorReference(uuid) {
  if (!uuid) return null;

  const resolved = asActor(fromUuidSyncSafe(uuid));
  if (resolved) return resolved;

  const actorId = String(uuid ?? "").startsWith("Actor.") ? String(uuid).slice(6) : uuid;
  const worldActor = globalThis.game?.actors?.get?.(actorId);
  return worldActor?.documentName === "Actor" ? worldActor : null;
}

function addActor(context, actor) {
  const uuid = actorUuid(actor);
  if (!uuid) return;
  context.actorUuids.add(uuid);
  if (actor?.items) context.actorsByUuid.set(uuid, actor);
}

function addRecordingTarget(context, document) {
  const uuid = documentUuid(document);
  if (uuid) context.recordingTargetUuids.add(uuid);
}

function addRecordingTargetItem(context, item) {
  if (item && (typeof item === "object" || typeof item === "function")) {
    context.recordingTargetItems.add(item);
  }
}

function resolveLinkedSourceActor(item) {
  const link = getFlagData(item, SOURCE_LINK_ID, SOURCE_LINK_FLAG);
  const linkUuid = typeof link === "string" ? link : link?.uuid;
  const linkId = typeof link === "string" ? "" : link?.id;
  if (!linkUuid && !linkId) return null;

  const uuidActor = resolveActorReference(linkUuid);
  if (uuidActor) return uuidActor;

  const idActor = globalThis.game?.actors?.get?.(linkId);
  return idActor?.documentName === "Actor" ? idActor : null;
}

function addItem(context, item, { includeItemActor = true } = {}) {
  if (!item) return;
  addRecordingTarget(context, item);
  addRecordingTargetItem(context, item);
  if (includeItemActor) addActor(context, item.actor);
  addActor(context, resolveLinkedSourceActor(item));
}

function addAction(context, action) {
  if (!action) return;
  addRecordingTarget(context, action);
  addActor(context, action.actor);
  addItem(context, action.item);
}

function addDocument(context, document) {
  if (!document) return;
  addActor(context, asActor(document));
  addItem(context, asItem(document));
  addAction(context, asAction(document));
  if (document?.item) addItem(context, document.item);
  if (document?.action) addAction(context, document.action);
}

function addSpeakerActor(context, speaker) {
  if (!speaker) return;

  const actor = globalThis.game?.actors?.get?.(speaker.actor);
  addActor(context, actor);

  const tokenActor =
    globalThis.canvas?.tokens?.get?.(speaker.token)?.actor ??
    globalThis.canvas?.tokens?.placeables?.find?.(({ id }) => id === speaker.token)?.actor;
  addActor(context, tokenActor);

  if (speaker.scene && speaker.token) {
    addActor(
      context,
      asActor(fromUuidSyncSafe(`Scene.${speaker.scene}.Token.${speaker.token}`)),
    );
  }
}

function addMessage(context, message) {
  if (!message) return;

  addActor(context, message.actor);
  addItem(context, message.itemSource);
  addAction(context, message.actionSource);
  addSpeakerActor(context, message.speaker);
}

function addReference(context, targetActor, reference) {
  const value = String(reference ?? "").trim();
  if (!value) return;

  addDocument(context, fromUuidSyncSafe(value));

  const ownedItem =
    targetActor?.items?.get?.(value) ??
    [...(targetActor?.items ?? [])].find((item) => item?.name === value) ??
    null;
  addItem(context, ownedItem, { includeItemActor: false });
}

function addAdjustmentSourceUuids(context, value) {
  const uuids = normalizeUuidList(value?.sourceUuids);
  for (const uuid of uuids) addDocument(context, fromUuidSyncSafe(uuid));
}

function resolveAllowedActorUuid(value) {
  const uuid = String(value ?? "").trim();
  if (!uuid) return "";

  const resolved = resolveActorReference(uuid);
  if (resolved) return actorUuid(resolved);

  const actorId = uuid.startsWith("Actor.") ? uuid.slice(6) : uuid;
  const worldActor = globalThis.game?.actors?.get?.(actorId);
  return actorUuid(worldActor) || uuid;
}

function resolveAllowedActorUuids(allowedUuids) {
  if (!Array.isArray(allowedUuids)) return allowedUuids.map(resolveAllowedActorUuid);

  const cached = resolvedAllowedActorsByList.get(allowedUuids);
  if (cached) return cached;

  const resolved = allowedUuids.map(resolveAllowedActorUuid);
  resolvedAllowedActorsByList.set(allowedUuids, resolved);
  return resolved;
}

export function createDamageSourceContext(targetActor, options = {}) {
  const context = {
    actorUuids: new Set(),
    actorsByUuid: new Map(),
    recordingTargetItems: new Set(),
    recordingTargetUuids: new Set(),
  };

  // NAS retains the retaliation recipient as the original attacker on On-Struck.
  if (options?._nasReactiveSource !== "onStruck") {
    addActor(context, resolveActorReference(options?._nasReactiveAttackerUuid));
  }
  addActor(context, resolveActorReference(options?._pf1DamageRecorderSourceActorUuid));
  addActor(context, resolveActorReference(options?._pf1PhmFinalSourceActorUuid));
  addItem(context, asItem(fromUuidSyncSafe(options?._pf1DamageRecorderSourceItemUuid)));
  addItem(context, asItem(fromUuidSyncSafe(options?._pf1PhmFinalSourceItemUuid)));

  addActor(context, options.sourceActor);
  addAction(context, options.action);
  addItem(context, options.item);
  addItem(context, options._pf1PhmSourceItem);
  addMessage(context, options.message);
  addReference(context, targetActor, options.reference);

  addAdjustmentSourceUuids(context, options._pf1PhmOutgoingAdjustment);
  addAdjustmentSourceUuids(context, options._pf1PhmItemAdjustment);

  return context;
}

export function getDamageSourceActors(sourceContext) {
  return [...(sourceContext?.actorsByUuid?.values?.() ?? [])];
}

export function damageSourceMatchesAllowedUuids(allowedSourceUuids, sourceContext) {
  const allowed = asUuidList(allowedSourceUuids);
  if (allowed.length === 0) return true;
  if (!sourceContext?.actorUuids?.size) return false;

  if (allowed.some((uuid) => sourceContext.actorUuids.has(uuid))) return true;
  return resolveAllowedActorUuids(allowed).some((uuid) => sourceContext.actorUuids.has(uuid));
}

export function damageSourceMatchesRecorderConfig(config, sourceContext) {
  return damageSourceMatchesAllowedUuids(normalizeRecorderConfig(config).allowedSourceUuids, sourceContext);
}

export function damageTargetMatchesAllowedUuids(allowedTargetUuids, targetActor) {
  const allowed = asUuidList(allowedTargetUuids);
  if (allowed.length === 0) return true;

  const targetUuid = actorUuid(targetActor);
  if (!targetUuid) return false;
  if (allowed.includes(targetUuid)) return true;
  return resolveAllowedActorUuids(allowed).includes(targetUuid);
}

export function damageTargetMatchesRecorderConfig(config, targetActor) {
  return damageTargetMatchesAllowedUuids(normalizeRecorderConfig(config).outgoing.allowedTargetUuids, targetActor);
}

function sourceMatchesRecorderItem(sourceContext, recorderItem) {
  if (!recorderItem) return false;
  if (sourceContext?.recordingTargetItems?.has(recorderItem)) return true;

  const uuid = documentUuid(recorderItem);
  return !!uuid && sourceContext?.recordingTargetUuids?.has(uuid);
}

export function damageRecordingTargetMatchesAllowedUuids(
  allowedRecordingTargetUuids,
  sourceContext,
  recorderItem = null,
) {
  const allowed = asUuidList(allowedRecordingTargetUuids);
  if (allowed.length === 0) return true;
  if (allowed.includes(RECORDING_TARGET_SELF) && sourceMatchesRecorderItem(sourceContext, recorderItem)) return true;
  if (!sourceContext?.recordingTargetUuids?.size) return false;

  return allowed.some((uuid) => (
    uuid !== RECORDING_TARGET_SELF &&
    sourceContext.recordingTargetUuids.has(uuid)
  ));
}
