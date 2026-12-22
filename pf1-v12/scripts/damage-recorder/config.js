import {
  CONFIG_FLAG,
  MODULE_ID,
  RECORD_INCOMING,
  RECORD_OUTGOING,
  RESET_ACTION,
  RESET_CONDITIONS,
  RESET_MODES,
  RESET_NEVER,
} from "./constants.js";
import { getFlagData } from "../shared/flags.js";

const recorderConfigCache = new WeakMap();
const itemRollDataKeyCache = new WeakMap();

const EMPTY_RECORDER_CONFIG = Object.freeze(normalizeRecorderConfigUncached());

export function normalizeResetMode(value) {
  return RESET_MODES.includes(value) ? value : RESET_NEVER;
}

export function normalizeResetConditions(value) {
  const rawValues = (() => {
    if (value == null) return [];
    if (typeof value === "string") return [value];
    if (Array.isArray(value)) return value;
    if (value instanceof Set) return [...value];
    if (typeof value === "object") {
      return Object.entries(value)
        .filter(([, enabled]) => enabled === true)
        .map(([key]) => key);
    }
    return [];
  })();

  const conditions = [];
  for (const rawValue of rawValues) {
    const mode = normalizeResetMode(rawValue);
    if (mode === RESET_NEVER) continue;
    if (!RESET_CONDITIONS.includes(mode)) continue;
    if (!conditions.includes(mode)) conditions.push(mode);
  }
  return conditions;
}

export function hasResetCondition(config, resetMode, direction = RECORD_INCOMING) {
  return getDirectionRecorderConfig(config, direction).resets.includes(resetMode);
}

export function normalizeActionTag(value) {
  return String(value ?? "").trim();
}

export function normalizeUuid(value) {
  return String(value ?? "").trim();
}

export function normalizeUuidList(value) {
  const rawValues = (() => {
    if (value == null) return [];
    if (Array.isArray(value)) return value;
    if (value instanceof Set) return [...value];
    return String(value)
      .split(/[\s,;]+/)
      .filter(Boolean);
  })();

  const values = [];
  for (const rawValue of rawValues) {
    const uuid = normalizeUuid(rawValue);
    if (!uuid || values.includes(uuid)) continue;
    values.push(uuid);
  }
  return values;
}

function normalizeDirectionConfig(value = {}, allowedKey = "allowedSourceUuids", { recordingTargets = false } = {}) {
  value ??= {};
  const resets = normalizeResetConditions(value.resets ?? value.reset);
  const actionConfig = Object.prototype.hasOwnProperty.call(value, "action")
    ? actionConfigFromInput(value.action)
    : {
      actionUuid: normalizeUuid(value.actionUuid),
      actionTag: normalizeActionTag(value.actionTag),
  };
  const allowedActorUuids = normalizeUuidList(value[allowedKey]);
  const config = {
    enabled: value.enabled === true,
    resets,
    reset: resets[0] ?? RESET_NEVER,
    actionUuid: resets.includes(RESET_ACTION) ? actionConfig.actionUuid ?? "" : "",
    actionTag: resets.includes(RESET_ACTION) && !actionConfig.actionUuid ? actionConfig.actionTag ?? "" : "",
    [allowedKey]: allowedActorUuids,
  };
  if (recordingTargets) {
    config.allowedRecordingTargetUuids = normalizeUuidList(value.allowedRecordingTargetUuids);
  }
  return config;
}

function normalizeRecorderConfigUncached(value = {}) {
  value ??= {};
  const incoming = normalizeDirectionConfig(value.incoming ?? value, "allowedSourceUuids");
  const outgoing = normalizeDirectionConfig(
    value.outgoing,
    "allowedTargetUuids",
    { recordingTargets: true },
  );

  return {
    ...incoming,
    incoming,
    outgoing,
  };
}

export function normalizeRecorderConfig(value = {}) {
  return normalizeRecorderConfigUncached(value);
}

export function getRecorderConfig(item) {
  if (!item) return EMPTY_RECORDER_CONFIG;

  const rawConfig = getFlagData(item, MODULE_ID, CONFIG_FLAG);
  if (rawConfig == null) return EMPTY_RECORDER_CONFIG;
  const cached = recorderConfigCache.get(item);
  if (cached && cached.rawConfig === rawConfig) return cached.config;

  const config = normalizeRecorderConfigUncached(rawConfig);
  recorderConfigCache.set(item, { rawConfig, config });
  return config;
}

export function invalidateItemConfigCache(item) {
  if (!item || (typeof item !== "object" && typeof item !== "function")) return;
  recorderConfigCache.delete(item);
  itemRollDataKeyCache.delete(item);
}

export function getDirectionRecorderConfig(config, direction = RECORD_INCOMING) {
  if (config?.incoming && config?.outgoing) {
    return direction === RECORD_OUTGOING ? config.outgoing : config.incoming;
  }
  const normalized = normalizeRecorderConfig(config);
  return direction === RECORD_OUTGOING ? normalized.outgoing : normalized.incoming;
}

function serializeDirectionConfig(config, allowedKey, { recordingTargets = false } = {}) {
  const serialized = {
    enabled: true,
    resets: config.resets,
  };
  if (config.resets.includes(RESET_ACTION) && config.actionUuid) {
    serialized.actionUuid = config.actionUuid;
  } else if (config.resets.includes(RESET_ACTION) && config.actionTag) {
    serialized.actionTag = config.actionTag;
  }
  if (config[allowedKey].length > 0) {
    serialized[allowedKey] = config[allowedKey];
  }
  if (recordingTargets && config.allowedRecordingTargetUuids.length > 0) {
    serialized.allowedRecordingTargetUuids = config.allowedRecordingTargetUuids;
  }
  return serialized;
}

export function serializeRecorderConfig(config) {
  const normalized = normalizeRecorderConfig(config);
  if (!normalized.incoming.enabled && !normalized.outgoing.enabled) return null;

  const serialized = {};
  if (normalized.incoming.enabled) {
    Object.assign(serialized, serializeDirectionConfig(normalized.incoming, "allowedSourceUuids"));
  }
  if (normalized.outgoing.enabled) {
    serialized.outgoing = serializeDirectionConfig(
      normalized.outgoing,
      "allowedTargetUuids",
      { recordingTargets: true },
    );
  }
  return serialized;
}

export function isRecordableItem(item, direction = RECORD_INCOMING) {
  if (!item?.actor) return false;
  const config = getDirectionRecorderConfig(getRecorderConfig(item), direction);
  if (!config.enabled) return false;
  return item.isActive !== false;
}

export function getActionTag(action) {
  return normalizeActionTag(
    action?.tag ??
    action?.system?.tag ??
    action?._source?.tag ??
    action?._source?.system?.tag ??
    action?.data?.tag,
  );
}

export function getActionUuid(action) {
  return normalizeUuid(action?.uuid);
}

export function actionMatchesRecorderConfig(config, action, direction = RECORD_INCOMING) {
  const normalized = getDirectionRecorderConfig(config, direction);
  if (!normalized.enabled || !normalized.resets.includes(RESET_ACTION)) return false;
  if (normalized.actionUuid) return getActionUuid(action) === normalized.actionUuid;
  if (!normalized.actionTag) return false;
  return getActionTag(action) === normalized.actionTag;
}

function lowercaseFirst(value) {
  return value ? `${value.slice(0, 1).toLowerCase()}${value.slice(1)}` : "";
}

export function createRollDataKey(value) {
  const cleaned = String(value ?? "")
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .replaceAll(/[^a-zA-Z0-9_\s]/g, "")
    .trim();
  if (!cleaned) return "";

  const key = cleaned
    .split(/\s+/)
    .filter(Boolean)
    .map((part, index) => (
      index === 0
        ? lowercaseFirst(part)
        : `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`
    ))
    .join("")
    .replace(/^\d+/, "");

  return key;
}

export function getItemRollDataKey(item) {
  if (!item || (typeof item !== "object" && typeof item !== "function")) return "";

  const tag = item.system?.tag;
  const name = item.name;
  const id = item.id;
  const cached = itemRollDataKeyCache.get(item);
  if (cached && cached.tag === tag && cached.name === name && cached.id === id) {
    return cached.key;
  }

  const key = (
    createRollDataKey(tag) ||
    createRollDataKey(name) ||
    createRollDataKey(id)
  );
  itemRollDataKeyCache.set(item, { tag, name, id, key });
  return key;
}

function collectionValues(collection) {
  if (!collection) return [];
  if (typeof collection.values === "function") return [...collection.values()];
  if (Array.isArray(collection)) return collection;
  if (typeof collection[Symbol.iterator] === "function") return [...collection];
  return [];
}

export function getActionChoices(item) {
  const actorItems = collectionValues(item?.actor?.items);
  const sourceItems = actorItems.length ? actorItems : [item].filter(Boolean);
  const choices = [];

  for (const sourceItem of sourceItems) {
    for (const action of collectionValues(sourceItem?.actions)) {
      const uuid = getActionUuid(action);
      const tag = getActionTag(action);
      if (!uuid) continue;
      choices.push({
        uuid,
        tag,
        itemName: sourceItem?.name ?? "",
        label: `${sourceItem?.name ?? "Item"} - ${action.name ?? tag ?? uuid}`,
      });
    }
  }

  return choices
    .sort((a, b) => a.label.localeCompare(b.label));
}

function itemUuid(item) {
  return normalizeUuid(item?.uuid);
}

export function getRecordingTargetChoices(item) {
  const actorItems = collectionValues(item?.actor?.items);
  const sourceItems = actorItems.length ? actorItems : [item].filter(Boolean);
  const choices = [];

  for (const sourceItem of sourceItems) {
    const uuid = itemUuid(sourceItem);
    if (uuid) {
      choices.push({
        uuid,
        type: "item",
        itemName: sourceItem?.name ?? "",
        label: sourceItem?.name ?? uuid,
      });
    }

    for (const action of collectionValues(sourceItem?.actions)) {
      const actionUuid = getActionUuid(action);
      const tag = getActionTag(action);
      if (!actionUuid) continue;
      choices.push({
        uuid: actionUuid,
        type: "action",
        itemName: sourceItem?.name ?? "",
        actionName: action.name ?? "",
        tag,
        label: `${sourceItem?.name ?? "Item"} - ${action.name ?? tag ?? actionUuid}`,
      });
    }
  }

  return choices
    .sort((a, b) => a.label.localeCompare(b.label) || a.uuid.localeCompare(b.uuid));
}

export function getRecordingTargetChoiceLabel(item, uuid) {
  return getRecordingTargetChoices(item).find((choice) => choice.uuid === normalizeUuid(uuid))?.label ?? "";
}

export function looksLikeActionUuid(value) {
  return /\.Action\.[^.]+$/.test(normalizeUuid(value));
}

export function actionConfigFromInput(value) {
  const actionValue = normalizeActionTag(value);
  if (!actionValue) return { actionTag: "" };

  if (actionValue.startsWith("tag:")) {
    return { actionTag: normalizeActionTag(actionValue.slice(4)) };
  }

  if (actionValue.startsWith("uuid:")) {
    const actionUuid = normalizeUuid(actionValue.slice(5));
    return actionUuid ? { actionUuid } : { actionTag: "" };
  }

  if (!looksLikeActionUuid(actionValue)) return { actionTag: actionValue };
  return { actionUuid: actionValue };
}
