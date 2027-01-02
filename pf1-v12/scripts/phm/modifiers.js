import {
  ACTOR_MODIFIER_KEYS,
  MODULE_ID,
  MODIFIER_FLAG,
  MODIFIER_KEYS,
} from "./constants.js";
import {
  collectRollBonusesItemModifierSources,
} from "./roll-bonuses-integration.js";
import { getFlagData } from "../shared/flags.js";

const warnedFormulas = new Set();
const NUMERIC_FORMULA_PATTERN =
  /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/i;
const DICE_FORMULA_PATTERN =
  /(^|[^A-Za-z0-9_])(?:\d+)?d\d+(?:\b|[^A-Za-z0-9_])/i;
const FORMULA_REFERENCE_PATTERN = /@([a-zA-Z0-9_.]+)/g;
const SIMPLE_EXPRESSION_PATTERN = /^[0-9eE+\-*/%().<>=!?:&|\s]+$/;
const NO_CACHED_EVALUATION = Symbol("PF1_PHM_NO_CACHED_EVALUATION");
const NO_FAST_EVALUATION = Symbol("PF1_PHM_NO_FAST_EVALUATION");

// Cache source configuration separately from evaluated formula totals. Buff
// activity and item equipped state are still checked live for each collection.
let actorModifierSourceCache = new WeakMap();
let modifierEvaluationCache = new WeakMap();
let actorEvaluationRevisions = new WeakMap();
let itemEvaluationRevisions = new WeakMap();
let modifierCacheHooksRegistered = false;
let evaluationCacheExpiring = false;

export function toFiniteNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || Object.is(number, -0)) return 0;
  return number;
}

export function toNonNegativeNumber(value) {
  return Math.max(0, toFiniteNumber(value));
}

export function emptyModifiers() {
  return {
    damage: 0,
    healing: 0,
    temporaryHp: 0,
    outgoingDamage: 0,
    outgoingHealing: 0,
    outgoingTemporaryHp: 0,
    itemDamage: 0,
    itemHealing: 0,
    itemTemporaryHp: 0,
  };
}

export function emptyModifierFormulas() {
  return {
    damage: "",
    healing: "",
    temporaryHp: "",
    outgoingDamage: "",
    outgoingHealing: "",
    outgoingTemporaryHp: "",
    itemDamage: "",
    itemHealing: "",
    itemTemporaryHp: "",
  };
}

function hasConfiguredValue(configured, key) {
  return Object.prototype.hasOwnProperty.call(configured ?? {}, key);
}

function getCollectionSize(collection) {
  if (Number.isInteger(collection?.size)) return collection.size;
  if (Number.isInteger(collection?.length)) return collection.length;
  return null;
}

export function normalizeModifierFormula(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) && !Object.is(value, -0) ? String(value) : "";
  }
  if (typeof value !== "string") return "";
  return value.trim();
}

export function isZeroModifierFormula(formula) {
  const normalized = normalizeModifierFormula(formula);
  if (!normalized) return true;
  return /^[+-]?(?:0+(?:\.0*)?|\.0+)$/.test(normalized);
}

function getSignedFormula(configured, key, increaseKey, decreaseKey) {
  if (hasConfiguredValue(configured, key)) {
    return normalizeModifierFormula(configured[key]);
  }
  if (!increaseKey || !decreaseKey) return "";

  const legacyValue =
    toNonNegativeNumber(configured?.[increaseKey]) -
    toNonNegativeNumber(configured?.[decreaseKey]);
  return legacyValue === 0 ? "" : String(legacyValue);
}

export function getItemModifierFormulas(item) {
  const configured = getFlagData(item, MODULE_ID, MODIFIER_FLAG);
  return configured ? modifierFormulas(configured) : emptyModifierFormulas();
}

function modifierFormulas(configured) {
  return {
    damage: getSignedFormula(
      configured,
      "damage",
      "damageIncrease",
      "damageDecrease",
    ),
    healing: getSignedFormula(
      configured,
      "healing",
      "healingIncrease",
      "healingDecrease",
    ),
    temporaryHp: getSignedFormula(
      configured,
      "temporaryHp",
      null,
      null,
    ),
    outgoingDamage: getSignedFormula(
      configured,
      "outgoingDamage",
      null,
      null,
    ),
    outgoingHealing: getSignedFormula(
      configured,
      "outgoingHealing",
      null,
      null,
    ),
    outgoingTemporaryHp: getSignedFormula(
      configured,
      "outgoingTemporaryHp",
      null,
      null,
    ),
    itemDamage: getSignedFormula(
      configured,
      "itemDamage",
      null,
      null,
    ),
    itemHealing: getSignedFormula(
      configured,
      "itemHealing",
      null,
      null,
    ),
    itemTemporaryHp: getSignedFormula(
      configured,
      "itemTemporaryHp",
      null,
      null,
    ),
  };
}

function getModifierRollData(item, actor) {
  try {
    // PF1 invalidates this cache during document preparation. Reusing it here
    // avoids rebuilding the actor's full roll-data tree for every damage click.
    return item?.getRollData?.() ??
      actor?.getRollData?.() ??
      {};
  } catch (_error) {
    return actor?.getRollData?.() ?? {};
  }
}

function getPropertyFast(object, path) {
  if (!object || !path) return undefined;
  if (Object.prototype.hasOwnProperty.call(object, path)) {
    return object[path];
  }

  let value = object;
  for (const key of path.split(".")) {
    if (
      value == null ||
      !Object.prototype.hasOwnProperty.call(Object(value), key)
    ) {
      return undefined;
    }
    value = value[key];
  }
  return value;
}

function getModifierReferenceCandidates(path, item, actor) {
  const candidates = [];
  const normalized = String(path ?? "").trim();
  if (!normalized) return candidates;

  if (normalized.startsWith("item.")) {
    const itemPath = normalized.slice(5);
    candidates.push([item?.system, itemPath], [item, itemPath]);
  } else if (normalized.startsWith("actor.")) {
    const actorPath = normalized.slice(6);
    candidates.push([actor?.system, actorPath], [actor, actorPath]);
  }

  candidates.push(
    [item?.system, normalized],
    [item, normalized],
    [actor?.system, normalized],
    [actor, normalized],
  );
  return candidates;
}

function resolveModifierReference(path, item, actor) {
  for (const [source, sourcePath] of getModifierReferenceCandidates(
    path,
    item,
    actor,
  )) {
    const value = getPropertyFast(source, sourcePath);
    if (value === undefined) continue;

    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function evaluateSimpleModifierFormula(formula, item, actor) {
  if (DICE_FORMULA_PATTERN.test(formula)) return NO_FAST_EVALUATION;

  let unresolved = false;
  const expression = formula.replace(
    FORMULA_REFERENCE_PATTERN,
    (_match, path) => {
      const value = resolveModifierReference(path, item, actor);
      if (value == null) {
        unresolved = true;
        return "0";
      }
      return String(value);
    },
  );
  if (unresolved || !SIMPLE_EXPRESSION_PATTERN.test(expression)) {
    return NO_FAST_EVALUATION;
  }

  try {
    return toFiniteNumber(
      Function(`"use strict"; return (${expression});`)(),
    );
  } catch (_error) {
    return NO_FAST_EVALUATION;
  }
}

function warnInvalidFormula(item, key, formula, error) {
  const warningKey = `${item?.uuid ?? item?.id ?? "unknown"}:${key}:${formula}`;
  if (warnedFormulas.has(warningKey)) return;
  warnedFormulas.add(warningKey);
  console.warn(
    `PF1 Percentage Health Modifiers | Invalid ${key} formula on ${item?.name ?? "item"}: ${formula}`,
    error,
  );
}

function parseNumericModifierFormula(formula) {
  if (!NUMERIC_FORMULA_PATTERN.test(formula)) return null;
  return toFiniteNumber(formula);
}

function getRevision(revisions, document) {
  return document && typeof document === "object"
    ? revisions.get(document) ?? 0
    : 0;
}

function bumpRevision(revisions, document) {
  if (!document || typeof document !== "object") return;
  revisions.set(document, getRevision(revisions, document) + 1);
}

function getModifierDocumentActor(document) {
  return document?.documentName === "Actor"
    ? document
    : document?.actor ?? document?.parent;
}

function isCacheableModifierFormula(formula) {
  return !DICE_FORMULA_PATTERN.test(formula);
}

function getEvaluationCacheOwner(item, actor) {
  if (item && typeof item === "object") return item;
  if (actor && typeof actor === "object") return actor;
  return null;
}

function getEvaluationCacheKey(key, formula) {
  return `${key}\u0000${formula}`;
}

function getCachedModifierEvaluation(item, actor, key, formula) {
  if (!isCacheableModifierFormula(formula)) return NO_CACHED_EVALUATION;

  const owner = getEvaluationCacheOwner(item, actor);
  const cache = owner ? modifierEvaluationCache.get(owner) : null;
  if (!cache) return NO_CACHED_EVALUATION;

  const entry = cache.get(getEvaluationCacheKey(key, formula));
  if (
    !entry ||
    entry.item !== (item ?? null) ||
    entry.actor !== (actor ?? null) ||
    entry.itemRevision !== getRevision(itemEvaluationRevisions, item) ||
    entry.actorRevision !== getRevision(actorEvaluationRevisions, actor)
  ) {
    return NO_CACHED_EVALUATION;
  }
  return entry.value;
}

// Conditions, combat rounds and other modules change roll data without an actor
// or item update. Share results within one calculation, then evaluate afresh.
function expireEvaluationCache() {
  if (evaluationCacheExpiring) return;
  evaluationCacheExpiring = true;
  queueMicrotask(() => {
    evaluationCacheExpiring = false;
    modifierEvaluationCache = new WeakMap();
  });
}

function setCachedModifierEvaluation(item, actor, key, formula, value) {
  if (!isCacheableModifierFormula(formula)) return;

  const owner = getEvaluationCacheOwner(item, actor);
  if (!owner) return;
  expireEvaluationCache();

  let cache = modifierEvaluationCache.get(owner);
  if (!cache) {
    cache = new Map();
    modifierEvaluationCache.set(owner, cache);
  }
  cache.set(getEvaluationCacheKey(key, formula), {
    actor: actor ?? null,
    actorRevision: getRevision(actorEvaluationRevisions, actor),
    item: item ?? null,
    itemRevision: getRevision(itemEvaluationRevisions, item),
    value,
  });
}

function evaluateNormalizedModifierFormula(
  normalized,
  item,
  actor,
  key,
  rollData,
) {
  if (!normalized) return 0;

  const numericValue = parseNumericModifierFormula(normalized);
  if (numericValue !== null) return numericValue;

  const cached = getCachedModifierEvaluation(item, actor, key, normalized);
  if (cached !== NO_CACHED_EVALUATION) return cached;

  const fastValue = evaluateSimpleModifierFormula(normalized, item, actor);
  if (fastValue !== NO_FAST_EVALUATION) {
    setCachedModifierEvaluation(item, actor, key, normalized, fastValue);
    return fastValue;
  }

  const RollPF = globalThis.pf1?.dice?.RollPF;
  if (typeof RollPF?.safeRollSync !== "function") {
    return toFiniteNumber(normalized);
  }

  const roll = RollPF.safeRollSync(
    normalized,
    rollData ?? getModifierRollData(item, actor),
    undefined,
    { suppressError: true },
  );
  if (roll?.err) {
    warnInvalidFormula(item, key, normalized, roll.err);
    setCachedModifierEvaluation(item, actor, key, normalized, 0);
    return 0;
  }
  const value = toFiniteNumber(roll?.total);
  setCachedModifierEvaluation(item, actor, key, normalized, value);
  return value;
}

function evaluateModifierFormulas(formulas, item, actor, keys) {
  const modifiers = emptyModifiers();
  let rollData;
  let hasRollData = false;

  for (const key of keys) {
    const normalized = formulas[key] ?? "";
    if (!normalized) continue;

    const numericValue = parseNumericModifierFormula(normalized);
    if (numericValue !== null) {
      modifiers[key] = numericValue;
      continue;
    }

    const RollPF = globalThis.pf1?.dice?.RollPF;
    if (typeof RollPF?.safeRollSync !== "function") {
      modifiers[key] = toFiniteNumber(normalized);
      continue;
    }

    const cached = getCachedModifierEvaluation(item, actor, key, normalized);
    if (cached !== NO_CACHED_EVALUATION) {
      modifiers[key] = cached;
      continue;
    }

    const fastValue = evaluateSimpleModifierFormula(normalized, item, actor);
    if (fastValue !== NO_FAST_EVALUATION) {
      setCachedModifierEvaluation(item, actor, key, normalized, fastValue);
      modifiers[key] = fastValue;
      continue;
    }

    if (!hasRollData) {
      rollData = getModifierRollData(item, actor);
      hasRollData = true;
    }
    modifiers[key] = evaluateNormalizedModifierFormula(
      normalized,
      item,
      actor,
      key,
      rollData,
    );
  }

  return modifiers;
}

export function evaluateModifierFormula(
  formula,
  item,
  actor = item?.actor,
  key = "percentage modifier",
) {
  const normalized = normalizeModifierFormula(formula);
  return evaluateNormalizedModifierFormula(
    normalized,
    item,
    actor,
    key,
  );
}

export function evaluateModifierFormulaPreviews(
  formulas,
  item,
  actor = item?.actor,
  keys = MODIFIER_KEYS,
) {
  const previews = {};
  let rollData;
  let hasRollData = false;

  for (const key of keys) {
    const formula = normalizeModifierFormula(formulas?.[key]);
    if (!formula) {
      previews[key] = {
        dynamic: false,
        error: null,
        formula,
        total: 0,
      };
      continue;
    }

    const numericValue = parseNumericModifierFormula(formula);
    if (numericValue !== null) {
      previews[key] = {
        dynamic: false,
        error: null,
        formula,
        total: numericValue,
      };
      continue;
    }

    const fastValue = evaluateSimpleModifierFormula(formula, item, actor);
    if (fastValue !== NO_FAST_EVALUATION) {
      previews[key] = {
        dynamic: true,
        error: null,
        formula,
        total: fastValue,
      };
      continue;
    }

    const RollPF = globalThis.pf1?.dice?.RollPF;
    if (typeof RollPF?.safeRollSync !== "function") {
      previews[key] = {
        dynamic: true,
        error: null,
        formula,
        total: toFiniteNumber(formula),
      };
      continue;
    }

    if (!hasRollData) {
      rollData = getModifierRollData(item, actor);
      hasRollData = true;
    }

    const roll = RollPF.safeRollSync(
      formula,
      rollData,
      undefined,
      { suppressError: true },
    );
    previews[key] = {
      dynamic: true,
      error: roll?.err ?? null,
      formula,
      total: toFiniteNumber(roll?.total),
    };
  }

  return previews;
}

export function getItemModifiers(item, actor = item?.actor) {
  const formulas = getItemModifierFormulas(item);
  return evaluateModifierFormulas(formulas, item, actor, MODIFIER_KEYS);
}

export function isActiveBuff(item) {
  if (item?.type !== "buff") return false;

  const active =
    item.isActive ??
    item.activeState ??
    item.system?.activeState ??
    item.system?.active;

  return active === true;
}

export function isActivePhysicalItem(item) {
  // Physical PF1 items prepare this field to a boolean. Item types without an
  // equipped toggle leave it undefined and remain eligible.
  return item?.system?.equipped !== false;
}

export function isEnabledModifierSource(item) {
  if (!item) return false;
  if (item.type === "buff") return isActiveBuff(item);
  return isActivePhysicalItem(item);
}

function getActorModifierSourceIndex(actor) {
  const items = actor?.items;
  if (!items) {
    return {
      sources: [],
      sourcesByKey: Object.fromEntries(
        ACTOR_MODIFIER_KEYS.map((key) => [key, []]),
      ),
    };
  }

  const itemCount = getCollectionSize(items);
  const cached = actorModifierSourceCache.get(actor);
  if (cached?.items === items && cached.itemCount === itemCount) {
    return cached;
  }

  const sources = [];
  const sourcesByKey = Object.fromEntries(
    ACTOR_MODIFIER_KEYS.map((key) => [key, []]),
  );
  for (const item of items) {
    const flags = getFlagData(item, MODULE_ID, MODIFIER_FLAG);
    if (!flags) continue;
    const formulas = modifierFormulas(flags);
    const source = { formulas, item };
    let configured = false;
    for (const key of ACTOR_MODIFIER_KEYS) {
      if (isZeroModifierFormula(formulas[key])) continue;
      sourcesByKey[key].push(source);
      configured = true;
    }
    if (configured) sources.push(source);
  }

  const index = {
    itemCount,
    items,
    sources,
    sourcesByKey,
  };
  actorModifierSourceCache.set(actor, index);
  return index;
}

function getActorModifierSources(actor, keys) {
  const index = getActorModifierSourceIndex(actor);
  if (keys.length === 1 && index.sourcesByKey[keys[0]]) {
    return index.sourcesByKey[keys[0]];
  }

  const selected = new Set();
  for (const key of keys) {
    for (const source of index.sourcesByKey[key] ?? []) {
      selected.add(source);
    }
  }
  return [...selected];
}

export function hasActorModifierSources(actor, keys = MODIFIER_KEYS) {
  const selectedKeys = [...new Set(keys)];
  return getActorModifierSources(actor, selectedKeys).some(({ item }) =>
    isEnabledModifierSource(item)
  );
}

export function collectItemSpecificModifierSources(
  item,
  modifierKey,
  rollBonusTargets = item,
) {
  const formulas = getItemModifierFormulas(item);
  const rollBonusSources =
    modifierKey === "itemDamage" || modifierKey === "itemHealing"
      ? collectRollBonusesItemModifierSources(rollBonusTargets, modifierKey)
      : [];
  return {
    formulas,
    hasSources: (item && !isZeroModifierFormula(formulas[modifierKey])) ||
      rollBonusSources.length > 0,
    rollBonusSources,
  };
}

export function invalidateModifierSourceCache(document) {
  const actor = getModifierDocumentActor(document);
  if (actor && typeof actor === "object") {
    actorModifierSourceCache.delete(actor);
  }
}

export function invalidateModifierEvaluationCache(document) {
  if (!document || typeof document !== "object") return;

  const actor = getModifierDocumentActor(document);
  if (actor && typeof actor === "object") {
    bumpRevision(actorEvaluationRevisions, actor);
  }
  if (document !== actor) {
    bumpRevision(itemEvaluationRevisions, document);
  }
}

export function invalidateModifierCaches(document) {
  invalidateModifierSourceCache(document);
  invalidateModifierEvaluationCache(document);
}

export function invalidateModifierSourceCacheOnUpdate(item, change = {}) {
  const moduleFlags = change?.flags?.[MODULE_ID];
  const modifierPath = `flags.${MODULE_ID}.${MODIFIER_FLAG}`;
  const removesModifierPath =
    `flags.${MODULE_ID}.-=${MODIFIER_FLAG}`;
  const relevant =
    Object.prototype.hasOwnProperty.call(change, modifierPath) ||
    Object.prototype.hasOwnProperty.call(change, removesModifierPath) ||
    Object.keys(change).some((key) => key.startsWith(`${modifierPath}.`)) ||
    (
      moduleFlags &&
      (
        Object.prototype.hasOwnProperty.call(moduleFlags, MODIFIER_FLAG) ||
        Object.prototype.hasOwnProperty.call(
          moduleFlags,
          `-=${MODIFIER_FLAG}`,
        )
      )
    );

  if (relevant) invalidateModifierSourceCache(item);
}

export function handleModifierItemUpdate(item, change = {}) {
  invalidateModifierEvaluationCache(item);
  invalidateModifierSourceCacheOnUpdate(item, change);
}

export function clearModifierSourceCache() {
  actorModifierSourceCache = new WeakMap();
  modifierEvaluationCache = new WeakMap();
  actorEvaluationRevisions = new WeakMap();
  itemEvaluationRevisions = new WeakMap();
}

export function registerModifierCacheHooks() {
  if (modifierCacheHooksRegistered || !globalThis.Hooks?.on) return false;

  Hooks.on("createItem", invalidateModifierCaches);
  Hooks.on("updateItem", handleModifierItemUpdate);
  Hooks.on("deleteItem", invalidateModifierCaches);
  Hooks.on("updateActor", invalidateModifierEvaluationCache);
  Hooks.on("pf1DamageRecorderChanged", invalidateModifierEvaluationCache);
  modifierCacheHooksRegistered = true;
  return true;
}

export function collectItemModifiers(actor, keys = MODIFIER_KEYS, include = null) {
  const selectedKeys = [...new Set(keys)];
  const totals = emptyModifiers();
  const sources = [];

  for (const { formulas, item } of getActorModifierSources(
    actor,
    selectedKeys,
  )) {
    if (!isEnabledModifierSource(item)) continue;

    const modifiers = evaluateModifierFormulas(
      formulas,
      item,
      actor,
      selectedKeys,
    );
    if (!selectedKeys.some((key) => modifiers[key] !== 0)) continue;
    if (include && !include(modifiers)) continue;

    for (const key of selectedKeys) {
      totals[key] += modifiers[key];
    }
    sources.push({
      id: item.id ?? null,
      uuid: item.uuid ?? null,
      name: item.name ?? "",
      modifiers,
    });
  }

  return { totals, sources };
}

// Retained for compatibility with consumers of the module's original helper.
export const collectActiveModifiers = collectItemModifiers;

export function getNetPercent(modifiers, isHealing) {
  const key = isHealing ? "healing" : "damage";
  if (hasConfiguredValue(modifiers, key)) {
    return toFiniteNumber(modifiers[key]);
  }

  const increaseKey = `${key}Increase`;
  const decreaseKey = `${key}Decrease`;
  return toNonNegativeNumber(modifiers?.[increaseKey]) -
    toNonNegativeNumber(modifiers?.[decreaseKey]);
}

export function getMultiplier(modifiers, isHealing) {
  return Math.max(0, 1 + getNetPercent(modifiers, isHealing) / 100);
}

export function getPercentMultiplier(percent) {
  return Math.max(0, 1 + toFiniteNumber(percent) / 100);
}

export function resolvePf1FinalValue(value, options = {}) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return 0;

  const ratio = options.ratio == null ? 1 : Number(options.ratio);
  const normalizedRatio = Number.isFinite(ratio) ? ratio : 1;
  const reduction = toNonNegativeNumber(options.reduction);

  let resolved = Math.floor(numericValue * normalizedRatio);
  if (resolved < 0) {
    resolved += Math.min(-resolved, reduction);
  } else {
    resolved -= Math.min(resolved, reduction);
  }

  return Math.floor(resolved);
}

export function scaleResolvedValue(value, multiplier) {
  const numericValue = Number(value);
  const numericMultiplier = Number(multiplier);
  if (!Number.isFinite(numericValue) || !Number.isFinite(numericMultiplier)) return 0;

  const scaled = Math.floor(numericValue * Math.max(0, numericMultiplier));
  return Object.is(scaled, -0) ? 0 : scaled;
}

export function scaleHealthValue(value, multiplier, isHealing = Number(value) < 0) {
  const magnitude = Math.abs(Number(value));
  const numericMultiplier = Number(multiplier);
  if (!Number.isFinite(magnitude) || !Number.isFinite(numericMultiplier)) return 0;

  const signedValue = isHealing ? -magnitude : magnitude;
  return scaleResolvedValue(signedValue, numericMultiplier);
}

export function scaleInstanceValues(instances = [], multiplier, isHealing = false) {
  const values = instances.map((instance) =>
    Math.max(0, Number(instance?.value) || 0)
  );
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return values.map(() => 0);

  const numericMultiplier = Math.max(0, Number(multiplier) || 0);
  const targetTotal = Math.abs(scaleHealthValue(total, numericMultiplier, isHealing));
  const scaled = values.map((value) => Math.floor(value * numericMultiplier));
  let remainder = targetTotal - scaled.reduce((sum, value) => sum + value, 0);

  const allocationOrder = values
    .map((value, index) => ({
      index,
      fraction: (value * numericMultiplier) - scaled[index],
    }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (let i = 0; remainder > 0 && allocationOrder.length > 0; i += 1) {
    scaled[allocationOrder[i % allocationOrder.length].index] += 1;
    remainder -= 1;
  }

  return scaled;
}

function getInstanceDamageTypes(instance) {
  const types = instance?.types;
  if (types instanceof Set) return [...types];
  if (Array.isArray(types)) return types;

  const object = instance?.toObject?.();
  const objectTypes = object?.types;
  if (objectTypes instanceof Set) return [...objectTypes];
  if (Array.isArray(objectTypes)) return objectTypes;

  const damageTypeTypes = instance?.damageType?.types;
  if (damageTypeTypes instanceof Set) return [...damageTypeTypes];
  if (Array.isArray(damageTypeTypes)) return damageTypeTypes;

  return [];
}

function instanceMatchesDamageTypes(instance, damageTypes) {
  if (!damageTypes?.length) return true;

  const instanceTypes = getInstanceDamageTypes(instance);
  return damageTypes.some((type) => instanceTypes.includes(type));
}

export function buildPreDefenseAdjustment(actor, value, { isHealing = Number(value) < 0, include = null } = {}) {
  const numericValue = Number(value);
  const originalValue = Number.isFinite(numericValue) ? numericValue : 0;
  const modifierKey = isHealing ? "healing" : "damage";
  const { totals, sources } = collectItemModifiers(actor, [modifierKey], include);
  const netPercent = getNetPercent(totals, isHealing);
  const multiplier = getMultiplier(totals, isHealing);
  const adjustedValue = scaleHealthValue(originalValue, multiplier, isHealing);

  return {
    adjustedValue,
    changed: adjustedValue !== originalValue,
    isHealing,
    multiplier,
    modifierKey,
    netPercent,
    originalValue,
    sources,
    totals,
  };
}

export function buildOutgoingDamageAdjustment(actor, value, { include = null } = {}) {
  const numericValue = Number(value);
  const originalValue = Number.isFinite(numericValue) ? Math.abs(numericValue) : 0;
  const modifierKey = "outgoingDamage";
  const { totals, sources } = collectItemModifiers(actor, [modifierKey], include);
  const netPercent = toFiniteNumber(totals.outgoingDamage);
  const multiplier = getPercentMultiplier(netPercent);
  const adjustedValue = scaleHealthValue(originalValue, multiplier, false);

  return {
    adjustedValue,
    changed: adjustedValue !== originalValue,
    isHealing: false,
    modifierKey,
    multiplier,
    netPercent,
    originalValue,
    sources,
    totals,
  };
}

export function buildOutgoingHealingAdjustment(actor, value) {
  const numericValue = Number(value);
  const originalValue = Number.isFinite(numericValue) ? -Math.abs(numericValue) : 0;
  const modifierKey = "outgoingHealing";
  const { totals, sources } = collectItemModifiers(actor, [modifierKey]);
  const netPercent = toFiniteNumber(totals.outgoingHealing);
  const multiplier = getPercentMultiplier(netPercent);
  const adjustedValue = scaleHealthValue(originalValue, multiplier, true);

  return {
    adjustedValue,
    changed: adjustedValue !== originalValue,
    isHealing: true,
    modifierKey,
    multiplier,
    netPercent,
    originalValue,
    sources,
    totals,
  };
}

export function buildItemSpecificAdjustment(
  item,
  value,
  {
    formulas = null,
    instances = [],
    isHealing = Number(value) < 0,
    isTemporaryHp = false,
    rollBonusSources = null,
    rollBonusTargets = item,
  } = {},
) {
  const numericValue = Number(value);
  const originalValue = isTemporaryHp
    ? Math.max(0, Number.isFinite(numericValue) ? numericValue : 0)
    : (
      Number.isFinite(numericValue)
        ? (isHealing ? -Math.abs(numericValue) : Math.abs(numericValue))
        : 0
    );
  const modifierKey = isTemporaryHp
    ? "itemTemporaryHp"
    : (isHealing ? "itemHealing" : "itemDamage");
  const modifiers = evaluateModifierFormulas(
    formulas ?? getItemModifierFormulas(item),
    item,
    item?.actor,
    [modifierKey],
  );
  const totals = { ...modifiers };
  const sources = [];
  const localPercent = toFiniteNumber(modifiers[modifierKey]);
  const instanceList = Array.isArray(instances) ? instances : [];
  let fullRollBonusPercent = 0;
  const scopedRollBonusAdjustments = [];

  if (localPercent !== 0 && item) {
    sources.push({
      id: item.id ?? null,
      uuid: item.uuid ?? null,
      name: item.name ?? "",
      modifiers,
    });
  }

  if (!isTemporaryHp) {
    for (const {
      damageTypes,
      formula,
      sourceItem,
    } of (rollBonusSources ?? collectRollBonusesItemModifierSources(
      rollBonusTargets,
      modifierKey,
    ))) {
      const percent = evaluateModifierFormula(
        formula,
        sourceItem,
        sourceItem?.actor,
        modifierKey,
      );
      if (percent === 0) continue;

      const rollBonusModifiers = emptyModifiers();
      rollBonusModifiers[modifierKey] = percent;
      totals[modifierKey] += percent;
      const source = {
        id: sourceItem?.id ?? null,
        uuid: sourceItem?.uuid ?? null,
        name: sourceItem?.name ?? "",
        modifiers: rollBonusModifiers,
        rollBonuses: true,
      };
      if (damageTypes?.length) source.damageTypes = damageTypes;
      sources.push(source);

      if (
        modifierKey === "itemDamage" &&
        damageTypes?.length &&
        instanceList.length > 0
      ) {
        scopedRollBonusAdjustments.push({ damageTypes, percent });
      } else {
        fullRollBonusPercent += percent;
      }
    }
  }

  let netPercent = toFiniteNumber(totals[modifierKey]);
  let multiplier = getPercentMultiplier(netPercent);
  let adjustedValue;
  let instanceValues = null;

  if (scopedRollBonusAdjustments.length > 0) {
    const basePercent = localPercent + fullRollBonusPercent;
    instanceValues = instanceList.map((instance) => {
      const instanceValue = Math.max(0, Number(instance?.value) || 0);
      let instancePercent = basePercent;

      for (const adjustment of scopedRollBonusAdjustments) {
        if (instanceMatchesDamageTypes(instance, adjustment.damageTypes)) {
          instancePercent += adjustment.percent;
        }
      }

      return Math.abs(scaleHealthValue(
        instanceValue,
        getPercentMultiplier(instancePercent),
        false,
      ));
    });

    const adjustedMagnitude = instanceValues.reduce(
      (sum, instanceValue) => sum + instanceValue,
      0,
    );
    adjustedValue = isHealing ? -adjustedMagnitude : adjustedMagnitude;

    const originalMagnitude = Math.abs(originalValue);
    if (originalMagnitude > 0) {
      multiplier = Math.abs(adjustedValue) / originalMagnitude;
      netPercent = toFiniteNumber(((multiplier - 1) * 100).toFixed(10));
    }
  } else {
    adjustedValue = scaleHealthValue(
      originalValue,
      multiplier,
      isHealing,
    );
  }

  return {
    adjustedValue,
    changed: adjustedValue !== originalValue,
    isHealing,
    isTemporaryHp,
    item,
    modifierKey,
    multiplier,
    netPercent,
    originalValue,
    ...(instanceValues ? { instanceValues } : {}),
    sources,
    totals,
  };
}

function buildTemporaryHpAdjustment(actor, value, modifierKey) {
  const numericValue = Number(value);
  const originalValue = Number.isFinite(numericValue)
    ? Math.max(0, numericValue)
    : 0;
  const { totals, sources } = collectItemModifiers(actor, [modifierKey]);
  const netPercent = toFiniteNumber(totals[modifierKey]);
  const multiplier = getPercentMultiplier(netPercent);
  const adjustedValue = scaleHealthValue(originalValue, multiplier, false);

  return {
    adjustedValue,
    changed: adjustedValue !== originalValue,
    isHealing: false,
    modifierKey,
    multiplier,
    netPercent,
    originalValue,
    sources,
    totals,
  };
}

export function buildIncomingTemporaryHpAdjustment(actor, value) {
  return buildTemporaryHpAdjustment(actor, value, "temporaryHp");
}

export function buildOutgoingTemporaryHpAdjustment(actor, value) {
  return buildTemporaryHpAdjustment(actor, value, "outgoingTemporaryHp");
}

export function buildFinalAdjustment(actor, value, options = {}) {
  const resolvedValue = resolvePf1FinalValue(value, options);
  const isHealing = resolvedValue < 0;
  const modifierKey = isHealing ? "healing" : "damage";
  const { totals, sources } = collectItemModifiers(actor, [modifierKey]);
  const netPercent = getNetPercent(totals, isHealing);
  const multiplier = getMultiplier(totals, isHealing);
  const adjustedValue = scaleResolvedValue(resolvedValue, multiplier);

  return {
    adjustedValue,
    changed: adjustedValue !== resolvedValue,
    isHealing,
    multiplier,
    modifierKey,
    netPercent,
    resolvedValue,
    sources,
    totals,
  };
}
