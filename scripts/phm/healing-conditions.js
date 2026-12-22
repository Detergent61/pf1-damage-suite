import {
  buildOutgoingHealingAdjustment,
  buildPreDefenseAdjustment,
} from "./modifiers.js";
import { prepareItemSpecificHealthInput } from "./nas-integration.js";
import { resolveSourceActorFromOptions } from "./source-actor.js";

const LEGACY_RESOLVED_FLAG = "_oloringalHealingConditionResolved";
const LEGACY_ORIGINAL_FLAG = "_oloringalOriginalHealingAmount";
const RESOLVED_FLAG = "_pf1PhmHealingConditionResolved";

let registered = false;

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function nonNegativeInteger(value) {
  return Math.max(0, Math.floor(finiteNumber(value)));
}

export function getHealingCondition(actor) {
  if (actor?.statuses?.has?.("decaying") === true) return "decaying";
  if (actor?.statuses?.has?.("haemorrhaged") === true) return "haemorrhaged";
  if (actor?.statuses?.has?.("maimed") === true) return "maimed";
  return null;
}

export function resolveHealingAmount(value, options = {}) {
  const ratio = finiteNumber(options.ratio, 1);
  const reduction = nonNegativeInteger(options.reduction);
  let resolved = Math.floor(finiteNumber(value) * ratio);

  if (resolved < 0) {
    resolved += Math.min(-resolved, reduction);
  }

  return Math.max(0, -Math.floor(resolved));
}

function createDamageInstance(amount) {
  const data = {
    formula: String(amount),
    types: ["untyped"],
  };
  const DamagePartModel = pf1?.models?.action?.DamagePartModel;
  if (!DamagePartModel) return { ...data, value: amount };

  const instance = new DamagePartModel(data);
  instance.value = amount;
  return instance;
}

function adjustmentData(adjustment, adjustedValue) {
  if (!adjustment) return null;

  return {
    multiplier: adjustment.multiplier,
    netPercent: adjustment.netPercent,
    originalValue: adjustment.originalValue,
    adjustedValue,
    sourceUuids: adjustment.sources.map((source) => source.uuid).filter(Boolean),
  };
}

function finalizeConditionOptions(options, condition, sourceAmount, value) {
  options.value = value;
  options.ratio = 1;
  options.reduction = 0;
  options[RESOLVED_FLAG] = true;
  options.pf1PhmHealingCondition = condition;
  options._pf1PhmOriginalHealingAmount = sourceAmount;

  if (condition === "decaying") {
    options.isHealing = false;
    options.healing = false;
    options.asNonlethal = false;
    options.instances = value > 0 ? [createDamageInstance(value)] : [];
    return;
  }

  options.isHealing = value < 0;
  options.healing = value < 0;
  if (value === 0) {
    options.asNonlethal = false;
    options.asWounds = false;
    options.instances = [];
  }
}

export function applyHealingConditions(actor, options = {}) {
  if (options?.[RESOLVED_FLAG] === true) return false;

  const legacyAmount = nonNegativeInteger(options[LEGACY_ORIGINAL_FLAG]);
  const explicitHealing =
    options.isHealing === true ||
    options.healing === true ||
    options.nasHealing === true ||
    options[LEGACY_RESOLVED_FLAG] === true;
  const numericValue = finiteNumber(options.value);

  if (legacyAmount <= 0 && numericValue >= 0 && !explicitHealing) {
    return false;
  }

  let workingValue = legacyAmount > 0
    ? -legacyAmount
    : numericValue < 0
      ? numericValue
      : -Math.abs(numericValue);
  let itemAdjustment = null;
  let outgoingAdjustment = null;
  let incomingAdjustment = null;

  if (options._pf1PhmItemPrepared !== true) {
    const itemPrepared = prepareItemSpecificHealthInput(workingValue, {
      ...options,
      isHealing: true,
    });
    itemAdjustment = itemPrepared.adjustment;
    workingValue = itemPrepared.value;
    Object.assign(options, itemPrepared.options);
  }

  if (options._pf1PhmOutgoingPrepared !== true) {
    const sourceActor = resolveSourceActorFromOptions(options);
    if (sourceActor) {
      outgoingAdjustment = buildOutgoingHealingAdjustment(
        sourceActor,
        workingValue,
      );
      workingValue = outgoingAdjustment.adjustedValue;
      options._pf1PhmOutgoingPrepared = true;
      options._pf1PhmOutgoingAdjustment = adjustmentData(
        outgoingAdjustment,
        workingValue,
      );
      Hooks.callAll(
        "pf1PhmPreDefenseOutgoingHealingAdjustment",
        sourceActor,
        outgoingAdjustment,
        options,
      );
    }
  }

  if (
    options._pf1PhmPrepared !== true &&
    options._pf1PhmHealingApplied !== true
  ) {
    incomingAdjustment = buildPreDefenseAdjustment(actor, workingValue, {
      isHealing: true,
    });
    workingValue = incomingAdjustment.adjustedValue;
    options._pf1PhmPrepared = true;
    options._pf1PhmHealingApplied = true;
    options._pf1PhmAdjustment = adjustmentData(
      incomingAdjustment,
      workingValue,
    );
    Hooks.callAll(
      "pf1PhmPreDefenseHealthAdjustment",
      actor,
      incomingAdjustment,
      options,
    );
  }

  const condition = getHealingCondition(actor);
  if (!condition) {
    if (itemAdjustment || outgoingAdjustment || incomingAdjustment) {
      options.value = workingValue;
      return itemAdjustment?.changed === true ||
        outgoingAdjustment?.changed === true ||
        incomingAdjustment?.changed === true;
    }
    return false;
  }

  const sourceAmount = legacyAmount > 0
    ? Math.abs(workingValue)
    : resolveHealingAmount(workingValue, options);
  let adjustedValue;

  switch (condition) {
    case "decaying":
      adjustedValue = sourceAmount;
      break;
    case "haemorrhaged":
      adjustedValue = 0;
      break;
    case "maimed":
      adjustedValue = -Math.floor(sourceAmount / 2);
      break;
    default:
      return false;
  }

  finalizeConditionOptions(
    options,
    condition,
    sourceAmount,
    adjustedValue,
  );

  Hooks.callAll(
    "pf1PhmHealingCondition",
    actor,
    condition,
    sourceAmount,
    adjustedValue,
    options,
  );
  return true;
}

export function registerHealingConditions() {
  if (registered) return true;

  Hooks.on("pf1ApplyDamage", applyHealingConditions);
  registered = true;
  return true;
}
