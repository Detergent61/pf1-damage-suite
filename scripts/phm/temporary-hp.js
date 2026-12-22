import { MODULE_ID, MODULE_TITLE, NAS_MODULE_ID } from "./constants.js";
import {
  buildIncomingTemporaryHpAdjustment,
  buildItemSpecificAdjustment,
  buildOutgoingTemporaryHpAdjustment,
} from "./modifiers.js";
import { getFlagData } from "../shared/flags.js";

const SOURCE_LINK_MODULE_ID = "pf1-source-link";
const SOURCE_LINK_FLAG = "sourceActor";
const TEMP_HP_STATE_FLAG = "temporaryHpAdjustments";
const NAS_TEMP_HP_PATH =
  `flags.${NAS_MODULE_ID}.itemReactiveEffects.temporaryHp`;

const warnedUnsupportedModes = new Set();
let registered = false;

function nonNegativeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

function getProperty(object, path) {
  if (!object || !path) return undefined;
  if (Object.prototype.hasOwnProperty.call(object, path)) return object[path];
  const foundryValue = globalThis.foundry?.utils?.getProperty?.(object, path);
  if (foundryValue !== undefined) return foundryValue;
  return path.split(".").reduce((value, key) => value?.[key], object);
}

function setChangeProperty(change, path, value) {
  if (Object.prototype.hasOwnProperty.call(change, path)) {
    change[path] = value;
    return;
  }

  if (change.flags && globalThis.foundry?.utils?.setProperty) {
    globalThis.foundry.utils.setProperty(change, path, value);
    return;
  }

  if (!change.flags) {
    change[path] = value;
    return;
  }

  const keys = path.split(".");
  let target = change;
  for (const key of keys.slice(0, -1)) {
    target[key] ??= {};
    target = target[key];
  }
  target[keys.at(-1)] = value;
}

function hasChangeProperty(change, path) {
  if (Object.prototype.hasOwnProperty.call(change, path)) return true;
  if (globalThis.foundry?.utils?.hasProperty?.(change, path)) return true;

  const keys = path.split(".");
  let target = change;
  for (const key of keys) {
    if (
      !target ||
      !Object.prototype.hasOwnProperty.call(target, key)
    ) {
      return false;
    }
    target = target[key];
  }
  return true;
}

function fromUuidSyncSafe(uuid) {
  if (typeof uuid !== "string" || !uuid) return null;
  try {
    return globalThis.foundry?.utils?.fromUuidSync?.(uuid) ??
      globalThis.fromUuidSync?.(uuid) ??
      null;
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
  return null;
}

export function resolveLinkedTemporaryHpSourceActor(item) {
  if (
    !item ||
    globalThis.game?.modules?.get?.(SOURCE_LINK_MODULE_ID)?.active !== true
  ) {
    return null;
  }

  const link =
    item.getFlag?.(SOURCE_LINK_MODULE_ID, SOURCE_LINK_FLAG) ??
    item.flags?.[SOURCE_LINK_MODULE_ID]?.[SOURCE_LINK_FLAG];
  if (!link?.uuid && !link?.id) return null;

  const uuidActor = asActor(fromUuidSyncSafe(link.uuid));
  if (uuidActor) return uuidActor;

  const idActor = globalThis.game?.actors?.get?.(link.id);
  return idActor?.documentName === "Actor" ? idActor : null;
}

export function prepareTemporaryHpInput(
  recipientActor,
  value,
  { sourceItem = null } = {},
) {
  const originalValue = nonNegativeInteger(value);
  let adjustedValue = originalValue;
  let itemAdjustment = null;
  let outgoingAdjustment = null;

  if (sourceItem?.type === "buff") {
    itemAdjustment = buildItemSpecificAdjustment(
      sourceItem,
      adjustedValue,
      { isHealing: false, isTemporaryHp: true },
    );
    adjustedValue = itemAdjustment.adjustedValue;
  }

  const sourceActor = resolveLinkedTemporaryHpSourceActor(sourceItem);
  if (sourceActor) {
    outgoingAdjustment = buildOutgoingTemporaryHpAdjustment(
      sourceActor,
      adjustedValue,
    );
    adjustedValue = outgoingAdjustment.adjustedValue;
  }

  const incomingAdjustment = buildIncomingTemporaryHpAdjustment(
    recipientActor,
    adjustedValue,
  );
  adjustedValue = incomingAdjustment.adjustedValue;

  const result = {
    adjustedValue,
    changed: adjustedValue !== originalValue,
    incomingAdjustment,
    itemAdjustment,
    originalValue,
    outgoingAdjustment,
    recipientActor,
    sourceActor,
    sourceItem,
  };

  globalThis.Hooks?.callAll?.(
    "pf1PhmTemporaryHpAdjustment",
    recipientActor,
    result,
  );
  return result;
}

function getTemporaryHpState(item) {
  return getFlagData(item, MODULE_ID, TEMP_HP_STATE_FLAG) ?? {};
}

function resolveGrantSourceItem(poolItem, pool, changedConfig) {
  const sourceItemUuid = String(
    pool?.sourceItemUuid ?? changedConfig?.sourceItemUuid ?? "",
  ).trim();
  return asItem(fromUuidSyncSafe(sourceItemUuid)) ?? poolItem;
}

function isReactiveGrantWrite(change) {
  return getProperty(change, `${NAS_TEMP_HP_PATH}.createdAt`) != null;
}

function changedTemporaryHpConfig(change) {
  const pools = getProperty(change, `${NAS_TEMP_HP_PATH}.pools`);
  if (!Array.isArray(pools) || pools.length === 0) return null;

  return {
    compatibilityMode: getProperty(
      change,
      `${NAS_TEMP_HP_PATH}.compatibilityMode`,
    ),
    poolId: getProperty(change, `${NAS_TEMP_HP_PATH}.poolId`),
    pools,
    sourceItemUuid: getProperty(
      change,
      `${NAS_TEMP_HP_PATH}.sourceItemUuid`,
    ),
    stackingMode: getProperty(change, `${NAS_TEMP_HP_PATH}.stackingMode`),
  };
}

function unsupportedReactiveMode(pool, changedConfig) {
  const stackingMode = String(
    pool?.stackingMode ?? changedConfig?.stackingMode ?? "replaceSameSource",
  );
  const compatibilityMode = String(
    pool?.compatibilityMode ??
      changedConfig?.compatibilityMode ??
      "stacksWithAll",
  );
  if (
    stackingMode !== "keepHigherSameSource" &&
    compatibilityMode === "stacksWithAll"
  ) {
    return null;
  }
  return { compatibilityMode, stackingMode };
}

function warnUnsupportedReactiveMode(mode, result) {
  const hasModifier =
    result.itemAdjustment?.netPercent !== 0 ||
    result.outgoingAdjustment?.netPercent !== 0 ||
    result.incomingAdjustment.netPercent !== 0;
  if (!hasModifier) return;

  const warningKey = `${mode.stackingMode}:${mode.compatibilityMode}`;
  if (warnedUnsupportedModes.has(warningKey)) return;
  warnedUnsupportedModes.add(warningKey);
  console.warn(
    `${MODULE_TITLE} | Temporary HP modifiers were skipped for a NAS reactive grant using ${mode.stackingMode}/${mode.compatibilityMode}. NAS resolves that mode before PHM can safely adjust it.`,
  );
}

function summarizePools(pools) {
  let enabled = false;
  let max = 0;
  let remaining = 0;

  for (const pool of pools) {
    if (pool?.enabled === false) continue;
    const poolMax = nonNegativeInteger(pool?.max);
    const poolRemaining = nonNegativeInteger(pool?.remaining);
    max += poolMax;
    remaining += poolRemaining;
    enabled ||= poolRemaining > 0;
  }
  return { enabled, max, remaining };
}

function adjustmentBaseMax(pool, state, rawMax, reactiveGrant) {
  if (
    reactiveGrant ||
    !state ||
    rawMax !== nonNegativeInteger(state.adjustedMax)
  ) {
    return rawMax;
  }

  const formula = String(pool?.formula ?? "").trim();
  const previousFormula = String(state.formula ?? "").trim();
  return formula === previousFormula
    ? nonNegativeInteger(state.rawMax)
    : rawMax;
}

export function adjustNasTemporaryHpUpdate(item, change = {}) {
  const changedConfig = changedTemporaryHpConfig(change);
  if (!changedConfig) return false;

  if (
    !item?.actor ||
    globalThis.game?.modules?.get?.(NAS_MODULE_ID)?.active !== true
  ) {
    return false;
  }

  const pools = changedConfig.pools;

  const reactiveGrant = isReactiveGrantWrite(change);
  const reactivePoolId = reactiveGrant
    ? String(changedConfig.poolId ?? "")
    : "";
  if (reactiveGrant && !reactivePoolId) return false;

  if (
    !reactiveGrant &&
    pools.some(
      (pool) =>
        nonNegativeInteger(pool?.remaining) !==
        nonNegativeInteger(pool?.max),
    )
  ) {
    return false;
  }

  const previousState = getTemporaryHpState(item);
  const currentPoolIds = new Set(
    pools.map((pool) => String(pool?.poolId ?? "")).filter(Boolean),
  );
  const nextState = Object.fromEntries(
    Object.entries(previousState).filter(([poolId]) =>
      currentPoolIds.has(poolId)
    ),
  );
  let adjusted = false;

  for (const pool of pools) {
    const rawMax = nonNegativeInteger(pool?.max);
    const rawRemaining = nonNegativeInteger(pool?.remaining);
    if (rawMax <= 0 || rawRemaining !== rawMax) continue;

    const poolId = String(pool?.poolId ?? "");
    if (reactiveGrant && poolId !== reactivePoolId) continue;

    const state = poolId ? previousState[poolId] : null;
    const baseMax = adjustmentBaseMax(
      pool,
      state,
      rawMax,
      reactiveGrant,
    );

    const sourceItem = resolveGrantSourceItem(item, pool, changedConfig);
    const result = prepareTemporaryHpInput(item.actor, baseMax, {
      sourceItem,
    });

    if (reactiveGrant) {
      const unsupported = unsupportedReactiveMode(pool, changedConfig);
      if (unsupported) {
        warnUnsupportedReactiveMode(unsupported, result);
        continue;
      }
    }

    const adjustedMax = nonNegativeInteger(result.adjustedValue);
    if (adjustedMax === rawMax) continue;

    pool.max = adjustedMax;
    pool.remaining = adjustedMax;
    pool.enabled = adjustedMax > 0;
    adjusted = true;

    if (poolId) {
      nextState[poolId] = {
        adjustedMax,
        formula: String(pool?.formula ?? "").trim(),
        incomingPercent: result.incomingAdjustment.netPercent,
        itemPercent: result.itemAdjustment?.netPercent ?? 0,
        outgoingPercent: result.outgoingAdjustment?.netPercent ?? 0,
        rawMax: baseMax,
        sourceItemUuid: sourceItem?.uuid ?? "",
      };
    }
  }

  if (!adjusted) return false;

  const totals = summarizePools(pools);
  setChangeProperty(change, `${NAS_TEMP_HP_PATH}.pools`, pools);
  setChangeProperty(change, `${NAS_TEMP_HP_PATH}.max`, totals.max);
  setChangeProperty(change, `${NAS_TEMP_HP_PATH}.remaining`, totals.remaining);
  if (hasChangeProperty(change, `${NAS_TEMP_HP_PATH}.enabled`)) {
    setChangeProperty(change, `${NAS_TEMP_HP_PATH}.enabled`, totals.enabled);
  }
  setChangeProperty(
    change,
    `flags.${MODULE_ID}.${TEMP_HP_STATE_FLAG}`,
    nextState,
  );
  return true;
}

export function handleNasTemporaryHpPreUpdate(item, change) {
  adjustNasTemporaryHpUpdate(item, change);
}

export function registerNasTemporaryHpModifiers() {
  if (registered || !globalThis.Hooks?.on) return false;
  Hooks.on("preUpdateItem", handleNasTemporaryHpPreUpdate);
  registered = true;
  return true;
}
