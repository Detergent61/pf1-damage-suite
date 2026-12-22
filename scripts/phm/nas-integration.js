import { MODULE_ID, MODULE_TITLE, NAS_MODULE_ID } from "./constants.js";
import { registerSuiteWrapper } from "../shared/lib-wrapper.js";
import {
  buildItemSpecificAdjustment,
  buildOutgoingDamageAdjustment,
  buildOutgoingHealingAdjustment,
  buildPreDefenseAdjustment,
  collectItemSpecificModifierSources,
  hasActorModifierSources,
  resolvePf1FinalValue,
  scaleInstanceValues,
} from "./modifiers.js";
import { getRollBonusesTargetCandidates } from "./roll-bonuses-integration.js";
import { resolveSourceActorFromOptions } from "./source-actor.js";
import { resolveSourceItemFromOptions } from "./source-item.js";

export { resolveSourceActorFromOptions } from "./source-actor.js";
export { resolveSourceItemFromOptions } from "./source-item.js";

const NAS_DAMAGE_MODULE_PATH =
  `modules/${NAS_MODULE_ID}/src/features/automation/damage/systemApplyDamage.js`;
const DAMAGE_BUTTON_BOUND = "pf1PhmDamageBound";
const PHP_DEFERRED_APPLY_RATIO = "_pf1phpDeferredApplyRatio";

let registered = false;
let nasDamageApiPromise = null;
const staticApplyDamagePatchedPaths = new Set();

function isNasDamageAutomationEnabled() {
  if (game.modules?.get?.(NAS_MODULE_ID)?.active !== true) return false;

  try {
    return game.settings.get(NAS_MODULE_ID, "enableDamageAutomation") === true;
  } catch (_error) {
    return false;
  }
}

function moduleRoute(path) {
  const normalized = String(path ?? "").replace(/^\/+/, "");
  const route = foundry.utils.getRoute?.(normalized) ?? `/${normalized}`;
  return route.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(route)
    ? route
    : `/${route}`;
}

async function getNasDamageApi() {
  if (!isNasDamageAutomationEnabled()) return null;

  nasDamageApiPromise ??= import(moduleRoute(NAS_DAMAGE_MODULE_PATH)).catch((error) => {
    nasDamageApiPromise = null;
    console.warn(
      `${MODULE_TITLE} | NAS damage API could not be loaded; using the normal PF1 path.`,
      error,
    );
    return null;
  });

  const api = await nasDamageApiPromise;
  return typeof api?.applyNasHeadlessDamage === "function" ? api : null;
}

function toArray(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value[Symbol.iterator] === "function") return Array.from(value);
  return [value];
}

function toActor(target) {
  if (!target) return null;
  if (target.documentName === "Actor") return target;
  if (target.actor?.documentName === "Actor") return target.actor;
  if (target.document?.actor?.documentName === "Actor") return target.document.actor;
  if (target.object?.actor?.documentName === "Actor") return target.object.actor;
  return null;
}

export function normalizeTargetActors(options = {}) {
  const hasClickContext =
    options.element != null || options.event != null || options.message != null;
  let targets = toArray(options.targets);

  if (!targets.length && hasClickContext) targets = toArray(canvas?.tokens?.controlled);
  if (!targets.length && hasClickContext) targets = toArray(game.user?.targets);
  if (!targets.length && hasClickContext) targets = toArray(options.message?.targets);
  if (!targets.length && !hasClickContext) targets = toArray(options.message?.targets);
  if (!targets.length && !hasClickContext) targets = toArray(game.user?.targets);
  if (!targets.length && !hasClickContext) targets = toArray(canvas?.tokens?.controlled);

  const actors = targets.map(toActor).filter(Boolean);
  return [...new Map(actors.map((actor) => [actor.uuid ?? actor.id, actor])).values()];
}

function normalizeStaticApplyTargetActors(options = {}) {
  const actors = normalizeTargetActors(options);
  if (!actors.length && game.user?.character?.documentName === "Actor") {
    actors.push(game.user.character);
  }
  return [...new Map(actors.map((actor) => [actor.uuid ?? actor.id, actor])).values()];
}

function getStaticActorPFTargets() {
  const candidates = [
    ["pf1.documents.ActorPF.applyDamage", pf1?.documents?.ActorPF],
    ["pf1.documents.actor.ActorPF.applyDamage", pf1?.documents?.actor?.ActorPF],
  ];
  const targets = [];
  const seen = new Set();
  for (const [path, ActorPF] of candidates) {
    if (typeof ActorPF?.applyDamage !== "function") continue;
    if (seen.has(ActorPF)) continue;
    seen.add(ActorPF);
    targets.push({ ActorPF, path });
  }
  return targets;
}

function getStaticActorPF() {
  return getStaticActorPFTargets()[0]?.ActorPF ?? null;
}

function isNasClusteredShotsApply(value, options = {}) {
  if (!isNasDamageAutomationEnabled()) return false;
  if (options?._pf1PhmPrepared === true) return false;
  if (options?._pf1PhmClusteredShotsPrepared === true) return false;
  if (options?._pf1phpNasResolved === true) return false;
  if (options?.message?.flags?.["pf1-php"]?.phpData) return false;
  if (options?.isHealing === true || Number(value) <= 0) return false;
  return options?.flags?.[NAS_MODULE_ID]?.clusteredShots != null;
}

function getMessageRolls(message) {
  if (message?.systemRolls && Object.keys(message.systemRolls).length) {
    return message.systemRolls;
  }
  if (message?.system?.rolls && Object.keys(message.system.rolls).length) {
    return message.system.rolls;
  }
  return message?.rolls ?? null;
}

function arrayFromDamageTypeValue(value) {
  if (value == null) return [];
  if (value instanceof Set) return [...value].flatMap(arrayFromDamageTypeValue);
  if (Array.isArray(value)) return value.flatMap(arrayFromDamageTypeValue);
  if (typeof value === "string") return value ? [value] : [];
  if (typeof value.values === "function") {
    try {
      return [...value.values()].flatMap(arrayFromDamageTypeValue);
    } catch (_error) {
      // Fall through to the object-shaped cases.
    }
  }
  if (value.id != null) return [String(value.id)];
  if (value.value != null) return arrayFromDamageTypeValue(value.value);
  return [String(value)].filter(Boolean);
}

function damageTypeDataFromPart(part) {
  const damageType = part?.damageType?.toObject?.();
  if (damageType && typeof damageType === "object") return damageType;

  const types = arrayFromDamageTypeValue(
    part?.options?.damageType ??
      part?.options?.damageTypes ??
      part?.typeIds ??
      part?.types ??
      part?.damageTypes ??
      part?.damageType,
  );
  return types.length ? { types } : {};
}

function damageTypeDataFromInstance(instance) {
  const object = instance?.toObject?.();
  const types = arrayFromDamageTypeValue(
    object?.types ??
      object?.typeIds ??
      instance?.types ??
      instance?.typeIds ??
      instance?.damageTypes ??
      instance?.damageType,
  );
  return {
    ...(object && typeof object === "object" ? object : {}),
    ...(types.length ? { types } : {}),
  };
}

function damageInstanceValue(instance) {
  const value = Number(instance?.value ?? instance?.total ?? instance?.formula);
  return Number.isFinite(value) ? value : 0;
}

function createDamageInstance(data = {}, value = 0) {
  const Ctor = pf1?.models?.action?.DamagePartModel;
  const instance = Ctor ? new Ctor(data) : { ...data };
  instance.value = Math.max(0, Number(value) || 0);
  return instance;
}

function cloneApplyDamageInstance(instance) {
  const copy = createDamageInstance(
    damageTypeDataFromInstance(instance),
    damageInstanceValue(instance),
  );
  for (const key of Object.keys(instance ?? {})) {
    if (key === "typeIds" || key === "types" || key === "value") continue;
    copy[key] = instance[key];
  }
  copy.value = Math.max(0, damageInstanceValue(instance));
  return copy;
}

function cloneApplyDamageInstances(instances = []) {
  return instances.map(cloneApplyDamageInstance);
}

function setInstanceValues(instances, values) {
  for (let index = 0; index < instances.length; index += 1) {
    instances[index].value = values[index] ?? 0;
  }
}

function adjustmentMetadata(adjustment) {
  return {
    multiplier: adjustment.multiplier,
    netPercent: adjustment.netPercent,
    originalValue: adjustment.originalValue,
    adjustedValue: adjustment.adjustedValue,
    sourceUuids: adjustment.sources.map((source) => source.uuid).filter(Boolean),
  };
}

function isFinalOrderDamage(value, options = {}) {
  return options?.isHealing !== true &&
    Number(value) >= 0;
}

function withDeferredSourceItem(options, sourceItem) {
  if (!sourceItem?.uuid) return options;
  return {
    ...options,
    _pf1PhmFinalSourceItemUuid: sourceItem.uuid,
  };
}

function withDeferredSourceActor(options, sourceActor) {
  if (!sourceActor?.uuid) return options;
  return {
    ...options,
    _pf1PhmFinalSourceActorUuid: sourceActor.uuid,
  };
}

export function prepareOutgoingDamageInput(actor, value, options = {}) {
  const itemPrepared = prepareItemSpecificHealthInput(value, options);
  value = itemPrepared.value;
  options = itemPrepared.options;

  if (isFinalOrderDamage(value, options)) {
    return {
      adjustment: null,
      itemAdjustment: itemPrepared.adjustment,
      options: actor ? withDeferredSourceActor(options, actor) : options,
      value,
    };
  }

  if (
    options._pf1PhmOutgoingPrepared === true ||
    options.isHealing === true ||
    Number(value) < 0
  ) {
    return {
      adjustment: null,
      itemAdjustment: itemPrepared.adjustment,
      options,
      value,
    };
  }

  if (!actor) {
    return {
      adjustment: null,
      itemAdjustment: itemPrepared.adjustment,
      options,
      value,
    };
  }

  const adjustment = buildOutgoingDamageAdjustment(actor, value);
  const instances = Array.isArray(options.instances) ? options.instances : [];
  if (adjustment.changed && instances.length) {
    setInstanceValues(
      instances,
      scaleInstanceValues(instances, adjustment.multiplier, false),
    );
  }

  const preparedOptions = {
    ...options,
    value: adjustment.adjustedValue,
    _pf1PhmOutgoingPrepared: true,
    _pf1PhmOutgoingAdjustment: adjustmentMetadata(adjustment),
  };

  Hooks.callAll(
    "pf1PhmPreDefenseOutgoingDamageAdjustment",
    actor,
    adjustment,
    preparedOptions,
  );
  return {
    adjustment,
    itemAdjustment: itemPrepared.adjustment,
    options: preparedOptions,
    value: adjustment.adjustedValue,
  };
}

export function prepareOutgoingHealingInput(actor, value, options = {}) {
  const itemPrepared = prepareItemSpecificHealthInput(value, {
    ...options,
    isHealing: true,
  });
  value = itemPrepared.value;
  options = itemPrepared.options;

  if (
    options._pf1PhmOutgoingPrepared === true ||
    (options.isHealing !== true && Number(value) >= 0)
  ) {
    return {
      adjustment: null,
      itemAdjustment: itemPrepared.adjustment,
      options,
      value,
    };
  }

  if (!actor) {
    return {
      adjustment: null,
      itemAdjustment: itemPrepared.adjustment,
      options,
      value,
    };
  }

  const adjustment = buildOutgoingHealingAdjustment(actor, value);
  const instances = Array.isArray(options.instances) ? options.instances : [];
  if (adjustment.changed && instances.length) {
    setInstanceValues(
      instances,
      scaleInstanceValues(instances, adjustment.multiplier, true),
    );
  }

  const preparedOptions = {
    ...options,
    value: adjustment.adjustedValue,
    _pf1PhmOutgoingPrepared: true,
    _pf1PhmOutgoingAdjustment: adjustmentMetadata(adjustment),
  };

  Hooks.callAll(
    "pf1PhmPreDefenseOutgoingHealingAdjustment",
    actor,
    adjustment,
    preparedOptions,
  );
  return {
    adjustment,
    itemAdjustment: itemPrepared.adjustment,
    options: preparedOptions,
    value: adjustment.adjustedValue,
  };
}

export function prepareItemSpecificHealthInput(value, options = {}) {
  if (options._pf1PhmItemPrepared === true) {
    return { adjustment: null, options, value };
  }

  const isHealing = options.isHealing === true || Number(value) < 0;
  const sourceItem = resolveSourceItemFromOptions(options);
  if (isFinalOrderDamage(value, options)) {
    return {
      adjustment: null,
      options: sourceItem ? withDeferredSourceItem(options, sourceItem) : options,
      value,
    };
  }

  if (!sourceItem) {
    return {
      adjustment: null,
      options: {
        ...options,
        _pf1PhmItemPrepared: true,
      },
      value,
    };
  }

  const adjustment = buildItemSpecificAdjustment(
    sourceItem,
    value,
    {
      instances: Array.isArray(options.instances) ? options.instances : [],
      isHealing,
      rollBonusTargets: getRollBonusesTargetCandidates(sourceItem, options),
    },
  );
  const instances = Array.isArray(options.instances) ? options.instances : [];
  if (adjustment.changed && instances.length) {
    setInstanceValues(
      instances,
      adjustment.instanceValues ??
        scaleInstanceValues(instances, adjustment.multiplier, isHealing),
    );
  }

  const preparedOptions = {
    ...options,
    value: adjustment.adjustedValue,
    _pf1PhmItemPrepared: true,
    _pf1PhmItemAdjustment: adjustmentMetadata(adjustment),
  };

  Hooks.callAll(
    "pf1PhmPreDefenseItemAdjustment",
    sourceItem,
    adjustment,
    preparedOptions,
  );
  return {
    adjustment,
    options: preparedOptions,
    value: adjustment.adjustedValue,
  };
}

export function prepareNasHealthInput(actor, value, options = {}) {
  if (isFinalOrderDamage(value, options)) {
    return {
      adjustment: null,
      options,
      value,
    };
  }

  const isHealing = options.isHealing === true || Number(value) < 0;
  const adjustment = buildPreDefenseAdjustment(actor, value, { isHealing });
  const instances = Array.isArray(options.instances) ? options.instances : [];

  if (adjustment.changed && instances.length) {
    setInstanceValues(
      instances,
      scaleInstanceValues(instances, adjustment.multiplier, isHealing),
    );
  }

  const preparedOptions = {
    ...options,
    value: adjustment.adjustedValue,
    _pf1PhmPrepared: true,
    _pf1PhmAdjustment: adjustmentMetadata(adjustment),
  };

  Hooks.callAll("pf1PhmPreDefenseHealthAdjustment", actor, adjustment, preparedOptions);
  return {
    adjustment,
    options: preparedOptions,
    value: adjustment.adjustedValue,
  };
}

function finalInstanceValue(instance) {
  const value = Number(instance?.total ?? instance?.value ?? instance?.formula);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function distributeInstanceValuesToTotal(instances, targetTotal) {
  const values = instances.map((instance) =>
    Math.max(0, Number(instance?.value) || 0)
  );
  const total = values.reduce((sum, value) => sum + value, 0);
  const normalizedTotal = Math.max(0, Math.floor(Number(targetTotal) || 0));
  if (total <= 0) return values.map(() => 0);

  const scaled = values.map((value) =>
    Math.floor((value * normalizedTotal) / total)
  );
  let remainder = normalizedTotal - scaled.reduce((sum, value) => sum + value, 0);

  const allocationOrder = values
    .map((value, index) => {
      const exact = (value * normalizedTotal) / total;
      return {
        index,
        fraction: exact - Math.floor(exact),
      };
    })
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (let i = 0; remainder > 0 && allocationOrder.length > 0; i += 1) {
    scaled[allocationOrder[i % allocationOrder.length].index] += 1;
    remainder -= 1;
  }
  return scaled;
}

function cloneFinalInstances(instances = [], value = null) {
  const clones = instances.map((instance) => {
    const copy = cloneApplyDamageInstance(instance);
    copy.value = finalInstanceValue(instance);
    return copy;
  });

  const targetTotal = Math.abs(Number(value));
  if (!Number.isFinite(targetTotal) || clones.length === 0) return clones;

  const currentTotal = clones.reduce(
    (sum, instance) => sum + (Number(instance.value) || 0),
    0,
  );
  if (currentTotal <= 0 || currentTotal === targetTotal) return clones;

  setInstanceValues(
    clones,
    distributeInstanceValuesToTotal(clones, targetTotal),
  );
  return clones;
}

function applyFinalAdjustmentToInstances(instances, adjustment) {
  if (!adjustment?.changed || !instances.length) return;
  setInstanceValues(
    instances,
    adjustment.instanceValues ??
      scaleInstanceValues(
        instances,
        adjustment.multiplier,
        adjustment.isHealing === true,
      ),
  );
}

function itemAdjustmentNeedsInstances(modifierKey, rollBonusSources = []) {
  return modifierKey === "itemDamage" &&
    rollBonusSources.some((source) => source.damageTypes?.length);
}

function prepareFinalHealthInput(actor, value, options = {}) {
  if (options._pf1PhmFinalPrepared === true) {
    return { changed: false, options, value };
  }

  const isHealing = options.isHealing === true || Number(value) < 0;
  let workingValue = isHealing
    ? -Math.abs(Number(value) || 0)
    : Math.max(0, Number(value) || 0);
  const sourceInstances = Array.isArray(options.instances) ? options.instances : [];
  let instances = null;
  const getInstances = () => {
    instances ??= cloneFinalInstances(sourceInstances, workingValue);
    return instances;
  };
  const applyAdjustment = (adjustment) => {
    if (!adjustment?.changed) return;
    applyFinalAdjustmentToInstances(getInstances(), adjustment);
  };
  let changed = false;
  let itemAdjustment = null;
  let outgoingAdjustment = null;
  let incomingAdjustment = null;

  if (options._pf1PhmItemPrepared !== true) {
    const sourceItem = resolveSourceItemFromOptions(options);
    if (sourceItem) {
      const modifierKey = isHealing ? "itemHealing" : "itemDamage";
      const rollBonusTargets = getRollBonusesTargetCandidates(
        sourceItem,
        options,
      );
      const itemSources = collectItemSpecificModifierSources(
        sourceItem,
        modifierKey,
        rollBonusTargets,
      );

      if (itemSources.hasSources) {
        itemAdjustment = buildItemSpecificAdjustment(
          sourceItem,
          workingValue,
          {
            formulas: itemSources.formulas,
            instances: itemAdjustmentNeedsInstances(
              modifierKey,
              itemSources.rollBonusSources,
            )
              ? getInstances()
              : [],
            isHealing,
            rollBonusSources: itemSources.rollBonusSources,
            rollBonusTargets,
          },
        );
        applyAdjustment(itemAdjustment);
        workingValue = itemAdjustment.adjustedValue;
        changed ||= itemAdjustment.changed;
        Hooks.callAll(
          "pf1PhmPreDefenseItemAdjustment",
          sourceItem,
          itemAdjustment,
          {
            ...options,
            _pf1PhmFinalPrepared: true,
            _pf1PhmItemPrepared: true,
            _pf1PhmItemAdjustment: adjustmentMetadata(itemAdjustment),
          },
        );
      }
    }
  }

  if (options._pf1PhmOutgoingPrepared !== true) {
    const sourceActor = resolveSourceActorFromOptions(options);
    const modifierKey = isHealing ? "outgoingHealing" : "outgoingDamage";
    if (sourceActor && hasActorModifierSources(sourceActor, [modifierKey])) {
      outgoingAdjustment = isHealing
        ? buildOutgoingHealingAdjustment(sourceActor, workingValue)
        : buildOutgoingDamageAdjustment(sourceActor, workingValue);
      applyAdjustment(outgoingAdjustment);
      workingValue = outgoingAdjustment.adjustedValue;
      changed ||= outgoingAdjustment.changed;
      Hooks.callAll(
        isHealing
          ? "pf1PhmPreDefenseOutgoingHealingAdjustment"
          : "pf1PhmPreDefenseOutgoingDamageAdjustment",
        sourceActor,
        outgoingAdjustment,
        {
          ...options,
          _pf1PhmFinalPrepared: true,
          _pf1PhmOutgoingPrepared: true,
          _pf1PhmOutgoingAdjustment: adjustmentMetadata(outgoingAdjustment),
        },
      );
    }
  }

  if (
    options._pf1PhmPrepared !== true &&
    actor &&
    hasActorModifierSources(actor, [isHealing ? "healing" : "damage"])
  ) {
    incomingAdjustment = buildPreDefenseAdjustment(actor, workingValue, {
      isHealing,
    });
    applyAdjustment(incomingAdjustment);
    workingValue = incomingAdjustment.adjustedValue;
    changed ||= incomingAdjustment.changed;
    Hooks.callAll(
      "pf1PhmPreDefenseHealthAdjustment",
      actor,
      incomingAdjustment,
      {
        ...options,
        _pf1PhmFinalPrepared: true,
        _pf1PhmPrepared: true,
        _pf1PhmAdjustment: adjustmentMetadata(incomingAdjustment),
      },
    );
  }

  const preparedOptions = {
    ...options,
    value: workingValue,
    _pf1PhmFinalPrepared: true,
  };
  if (instances) preparedOptions.instances = instances;
  if (itemAdjustment || options._pf1PhmItemPrepared === true) {
    preparedOptions._pf1PhmItemPrepared = true;
    preparedOptions._pf1PhmItemAdjustment =
      itemAdjustment
        ? adjustmentMetadata(itemAdjustment)
        : options._pf1PhmItemAdjustment;
  }
  if (outgoingAdjustment || options._pf1PhmOutgoingPrepared === true) {
    preparedOptions._pf1PhmOutgoingPrepared = true;
    preparedOptions._pf1PhmOutgoingAdjustment =
      outgoingAdjustment
        ? adjustmentMetadata(outgoingAdjustment)
        : options._pf1PhmOutgoingAdjustment;
  }
  if (incomingAdjustment || options._pf1PhmPrepared === true) {
    preparedOptions._pf1PhmPrepared = true;
    preparedOptions._pf1PhmAdjustment =
      incomingAdjustment
        ? adjustmentMetadata(incomingAdjustment)
        : options._pf1PhmAdjustment;
  }

  return {
    changed,
    incomingAdjustment,
    itemAdjustment,
    options: preparedOptions,
    outgoingAdjustment,
    value: workingValue,
  };
}

function appApplyValue(app) {
  const magnitude =
    Math.max(0, Number(app?.value) || 0) +
    Math.max(0, Number(app?.bonus) || 0);
  return app?.isHealing === true ? -magnitude : magnitude;
}

function hasHealthPreparationMetadata(options = {}) {
  return options._pf1PhmItemPrepared === true ||
    options._pf1PhmOutgoingPrepared === true ||
    options._pf1PhmPrepared === true ||
    options._pf1PhmFinalPrepared === true;
}

function deferredPhpDamageApplyRatio(options = {}) {
  const ratio = Number(options?.[PHP_DEFERRED_APPLY_RATIO]);
  return Number.isFinite(ratio) && ratio > 0 && ratio < 1 ? ratio : 1;
}

function pendingDamageApplyRatio(app, target, options = {}) {
  if (app?.isHealing === true) return 1;

  const deferredRatio = deferredPhpDamageApplyRatio(options);
  if (deferredRatio < 1) return deferredRatio;

  const applyRatio = Number(options.ratio ?? target?.ratio);
  if (!(Number.isFinite(applyRatio) && applyRatio > 0 && applyRatio < 1)) {
    return 1;
  }

  const appValue = Math.abs(appApplyValue(app));
  const targetValue = Math.max(0, Number(target?.value) || 0);
  if (appValue <= 0) return 1;

  const reduction = Math.max(0, Number(target?.reduction?.total) || 0);
  const amplification = Math.max(0, Number(target?.amplification?.total) || 0);
  const grossBeforeReduction = Math.max(
    0,
    Math.floor(targetValue + reduction - amplification),
  );

  return grossBeforeReduction > Math.floor(appValue * applyRatio)
    ? applyRatio
    : 1;
}

function applyFinalHealthInputToTargetOptions(app, target, options) {
  if (
    options._pf1PhmPrepared === true ||
    options._pf1PhmFinalPrepared === true ||
    !target?.actor ||
    !isNasDamageAutomationEnabled()
  ) {
    return options;
  }

  const baseValue = app.isHealing === true
    ? -Math.abs(Number(target.value) || 0)
    : Math.max(0, Number(target.value) || 0);
  const prepared = prepareFinalHealthInput(target.actor, baseValue, {
    ...app.options,
    ...options,
    isHealing: app.isHealing === true,
    value: baseValue,
  });
  if (!prepared.changed) {
    const deferredRatio = deferredPhpDamageApplyRatio(prepared.options);
    if (deferredRatio < 1) {
      return {
        ...prepared.options,
        ratio: deferredRatio,
        reduction: options.reduction,
        _pf1PhmFinalBaseValue: baseValue,
      };
    }
    return hasHealthPreparationMetadata(prepared.options)
      ? prepared.options
      : options;
  }

  const sourceValue = appApplyValue(app);
  const sourceMagnitude = Math.abs(sourceValue);
  const adjustedMagnitude = Math.abs(Number(prepared.value) || 0);
  let ratio = sourceMagnitude > 0 ? adjustedMagnitude / sourceMagnitude : 0;
  ratio *= pendingDamageApplyRatio(app, target, options);

  const finalOptions = {
    ...prepared.options,
    reduction: 0,
    ratio,
    _pf1PhmFinalBaseValue: baseValue,
  };

  const defenses = options._nasAbsorptionDefenses;
  if (app.isHealing !== true && defenses?.actorUuid === target.actor.uuid) {
    // NAS 3 recalculates defenses after absorption, including inactive pools.
    // The finalized instances already include those defenses and PHM modifiers.
    // Keep absorption enabled, with only the remaining damage left to process.
    finalOptions._nasAbsorptionDefenses = {
      ...defenses,
      instances: prepared.options.instances,
      ratio: 1,
      dr: [],
      er: [],
      di: [],
      hardness: 0,
      manual: 0,
      general: 0,
    };
    finalOptions._nasDamageReductionNormalized = true;
  }
  return finalOptions;
}

export function applyFinalHealthModifiers(actor, options = {}) {
  if (
    options._pf1PhmFinalPrepared === true ||
    !isNasDamageAutomationEnabled()
  ) {
    return false;
  }

  const value = Number(options.value);
  if (!Number.isFinite(value)) return false;

  const finalValue = resolvePf1FinalValue(value, options);
  const prepared = prepareFinalHealthInput(actor, finalValue, options);
  if (!prepared.changed) return false;

  Object.assign(options, prepared.options, {
    value: prepared.value,
    ratio: 1,
    reduction: 0,
  });
  return true;
}

export function patchApplyDamageApplication() {
  const applications = pf1?.applications;
  const ApplyDamage = applications?.ApplyDamage;
  if (!applications || !ApplyDamage) return false;
  if (Object.prototype.hasOwnProperty.call(ApplyDamage, "_pf1PhmPatched")) {
    return true;
  }
  class Pf1PhmApplyDamage extends ApplyDamage {
    _getTargetDamageOptions(target) {
      const options = super._getTargetDamageOptions(target);
      return applyFinalHealthInputToTargetOptions(this, target, options);
    }
  }

  Object.defineProperty(Pf1PhmApplyDamage, "_pf1PhmPatched", {
    value: true,
    configurable: true,
  });
  applications.ApplyDamage = Pf1PhmApplyDamage;
  return true;
}

function getNasClusteredShotsData(options = {}) {
  return options?.flags?.[NAS_MODULE_ID]?.clusteredShots ?? null;
}

function getClusteredShotSelections(options = {}) {
  const clusteredShots = getNasClusteredShotsData(options);
  const selectedAttacks = Array.isArray(clusteredShots?.selectedAttacks)
    ? clusteredShots.selectedAttacks
    : [];
  if (selectedAttacks.length) {
    return selectedAttacks
      .map((selection) => ({
        attackIndex: Number(selection.attackIndex ?? selection.index),
        includeCriticalDamage: selection.includeCriticalDamage === true,
        includeNormalDamage: selection.includeNormalDamage !== false,
      }))
      .filter((selection) => Number.isInteger(selection.attackIndex));
  }

  return toArray(clusteredShots?.criticalHits)
    .map((entry) => ({
      attackIndex: Number(entry?.attackIndex ?? entry?.index),
      includeCriticalDamage:
        entry?.includeCriticalDamage === true ||
        (Number(entry?.criticalDamage) || 0) > 0,
      includeNormalDamage:
        entry?.includeNormalDamage === true ||
        (Number(entry?.normalDamage) || 0) > 0,
    }))
    .filter((selection) =>
      Number.isInteger(selection.attackIndex) &&
      (selection.includeNormalDamage || selection.includeCriticalDamage)
    );
}

function rebuildClusteredShotInstancesFromMessage(value, options = {}) {
  const clusteredShots = getNasClusteredShotsData(options);
  const message = options.message ?? clusteredShots?.message;
  const attacks = getMessageRolls(message)?.attacks;
  if (!Array.isArray(attacks)) return [];

  const instances = [];
  for (const selection of getClusteredShotSelections(options)) {
    const attack = attacks[selection.attackIndex];
    if (!attack) continue;

    if (selection.includeNormalDamage) {
      for (const part of attack.damage ?? []) {
        const instance = cloneDamageInstance(part);
        instance._nasDamageRole = "base";
        instance._nasClusteredAttackIndex = selection.attackIndex;
        instances.push(instance);
      }
    }

    if (selection.includeCriticalDamage) {
      for (const part of attack.critDamage ?? []) {
        const instance = cloneDamageInstance(part);
        instance._nasDamageRole = "critical";
        instance._nasClusteredAttackIndex = selection.attackIndex;
        instances.push(instance);
      }
    }
  }

  const total = instances.reduce(
    (sum, instance) => sum + (Number(instance.value) || 0),
    0,
  );
  const expected = Math.abs(Number(value) || 0);
  return total > 0 && (!expected || total === expected) ? instances : [];
}

function getClusteredShotInstances(value, options = {}) {
  const rebuilt = rebuildClusteredShotInstancesFromMessage(value, options);
  if (rebuilt.length) return rebuilt;

  const instances = Array.isArray(options.instances)
    ? cloneApplyDamageInstances(options.instances)
    : [];
  if (instances.length) return instances;

  return [createDamageInstance({ types: ["untyped"] }, Math.abs(Number(value) || 0))];
}

function prepareClusteredShotsOutgoingInput(value, options = {}) {
  return {
    value: Math.abs(Number(value) || 0),
    options: {
      ...options,
      instances: getClusteredShotInstances(value, options),
      _pf1PhmClusteredShotsPrepared: true,
    },
  };
}

export async function applyNasClusteredShotsDamage(
  wrapped,
  thisArg,
  value = 0,
  options = {},
  api,
) {
  if (!isNasClusteredShotsApply(value, options)) {
    return wrapped.call(thisArg, value, options);
  }

  const actors = normalizeStaticApplyTargetActors(options);
  if (!actors.length) return wrapped.call(thisArg, value, options);

  const outgoing = prepareClusteredShotsOutgoingInput(value, options);
  const damageApi = api === undefined ? await getNasDamageApi() : api;
  const results = [];

  for (const actor of actors) {
    const instances = cloneApplyDamageInstances(outgoing.options.instances);
    const prepared = {
      value: outgoing.value,
      options: {
        ...outgoing.options,
        dialog: false,
        instances,
        isHealing: false,
        targets: [actor],
      },
    };

    const applied = damageApi
      ? await damageApi.applyNasHeadlessDamage(prepared.value, prepared.options)
      : { handled: false };

    if (!applied?.handled) {
      results.push(await wrapped.call(thisArg, prepared.value, prepared.options));
      continue;
    }

    const result = applied.result && typeof applied.result.then === "function"
      ? await applied.result
      : applied.result;
    results.push(result);
  }

  return results;
}

export function patchStaticApplyDamage() {
  const targets = getStaticActorPFTargets();
  if (!targets.length) return false;

  for (const { path } of targets) {
    if (staticApplyDamagePatchedPaths.has(path)) continue;

    registerSuiteWrapper(
      path,
      function pf1PhmStaticApplyDamage(wrapped, value = 0, options = {}) {
        return applyNasClusteredShotsDamage(wrapped, this, value, options);
      },
      libWrapper.WRAPPER,
      { id: `phm-static-apply-damage:${path}`, order: 20 },
    );
    staticApplyDamagePatchedPaths.add(path);
  }
  return true;
}

function cloneDamageInstance(part) {
  return createDamageInstance(damageTypeDataFromPart(part), damageInstanceValue(part));
}

function isArchaicHalfDamageButton(button) {
  if (!button?.closest?.(".archaic-damage-buttons")) return false;
  return button.classList?.contains?.("apply-half") ||
    String(button.textContent ?? "").trim() === "50%";
}

export function buildNasChatApplyData(message, eventLike) {
  const button = eventLike?.currentTarget ?? eventLike?.target;
  if (button?.dataset?.action !== "applyDamage") return null;
  if (message?.flags?.[NAS_MODULE_ID]?.source === "command") return null;
  if (message?.flags?.["pf1-php"]?.phpData) return null;

  let asNonlethal;
  if (message?.system?.config?.nonlethal) asNonlethal = true;
  const tags = new Set(button.dataset.tags?.split(";") ?? []);
  if (tags.has("nonlethal")) asNonlethal = true;

  const value = Number.parseInt(button.dataset.value, 10);
  if (!Number.isFinite(value)) return null;

  const attackIndex = Number.parseInt(button.closest?.("[data-index]")?.dataset?.index, 10);
  const attack = message?.systemRolls?.attacks?.[attackIndex];
  const isCritical = button.dataset.type === "critical";
  const instances = [];
  for (const part of attack?.damage ?? []) {
    const instance = cloneDamageInstance(part);
    instance._nasDamageRole = "base";
    instances.push(instance);
  }
  if (isCritical) {
    for (const part of attack?.critDamage ?? []) {
      const instance = cloneDamageInstance(part);
      instance._nasDamageRole = "critical";
      instances.push(instance);
    }
  }

  const instanceValue = instances.reduce(
    (sum, instance) => sum + (Number(instance.value) || 0),
    0,
  );
  const archaicHalf = isArchaicHalfDamageButton(button);
  const resolvedValue = archaicHalf
    ? Math.abs(instanceValue > 0 ? instanceValue : value)
    : value;

  const data = {
    value: resolvedValue,
    options: {
      asNonlethal,
      event: eventLike,
      element: button,
      message,
      item: message.itemSource,
      action: message.actionSource,
      attackIndex,
      reference: message.uuid,
      isCritical,
      critMult: isCritical ? (message.system?.config?.critMult ?? 0) : 0,
      instances,
      ...(archaicHalf ? { ratio: 0.5 } : {}),
      interactive: true,
    },
  };
  return data;
}

async function applyPreparedNasChatDamage(data) {
  const api = await getNasDamageApi();
  const actors = normalizeTargetActors(data.options);
  if (!actors.length) return false;

  for (const actor of actors) {
    const instances = data.options.instances.map((instance) => {
      const copy = new pf1.models.action.DamagePartModel(instance.toObject());
      for (const key of Object.keys(instance)) copy[key] = instance[key];
      return copy;
    });
    const options = {
      ...data.options,
      targets: [actor],
      instances,
      isHealing: false,
    };
    const applied = api
      ? await api.applyNasHeadlessDamage(data.value, options)
      : { handled: false };
    if (!applied?.handled) {
      await getStaticActorPF()?.applyDamage?.(
        data.value,
        options,
      );
      continue;
    }
    if (applied.result && typeof applied.result.then === "function") {
      await applied.result;
    }
  }

  return true;
}

function elementFromHtmlLike(html) {
  if (html?.querySelectorAll) return html;
  if (html?.[0]?.querySelectorAll) return html[0];
  return null;
}

export function bindNasDamageButtons(messageLike, html) {
  if (!isNasDamageAutomationEnabled()) return;

  const message = messageLike?.document ?? messageLike;
  if (message?.flags?.[NAS_MODULE_ID]?.source === "command") return;
  if (message?.flags?.["pf1-php"]?.phpData) return;

  const root = elementFromHtmlLike(html);
  if (!root) return;

  const buttons = root.querySelectorAll(
    '[data-action="applyDamage"]:not([data-nas-healing-extra])',
  );
  for (const button of buttons) {
    if (button.dataset?.[DAMAGE_BUTTON_BOUND] === "1") continue;
    button.dataset[DAMAGE_BUTTON_BOUND] = "1";

    button.addEventListener("click", async (event) => {
      if (event.button !== 0) return;

      const data = buildNasChatApplyData(message, {
        currentTarget: button,
        target: event.target,
        event,
        originalEvent: event,
      });
      if (!data) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      button.disabled = true;

      try {
        await applyPreparedNasChatDamage(data);
      } catch (error) {
        console.error(`${MODULE_TITLE} | Failed to apply NAS damage.`, error);
        ui.notifications?.error?.(`${MODULE_TITLE}: damage application failed.`);
      } finally {
        button.disabled = false;
      }
    }, { capture: true });
  }
}

export function registerNasDamageButtonHooks() {
  Hooks.on("renderChatMessagePF", bindNasDamageButtons);
  Hooks.on("renderChatMessageHTML", bindNasDamageButtons);
}

export function registerNasHealthModifier() {
  if (registered) return true;
  if (!globalThis.libWrapper?.register) {
    console.error(`${MODULE_TITLE} | libWrapper is unavailable; integration was not registered.`);
    return false;
  }
  if (!patchApplyDamageApplication()) {
    console.error(`${MODULE_TITLE} | PF1 ApplyDamage was unavailable; integration was not registered.`);
    return false;
  }
  if (!patchStaticApplyDamage()) {
    console.warn(`${MODULE_TITLE} | PF1 static applyDamage was unavailable; Clustered Shots integration was not registered.`);
  }

  Hooks.on("pf1ApplyDamage", applyFinalHealthModifiers);
  registerNasDamageButtonHooks();

  registered = true;
  return true;
}

export const registerNasFinalHealthModifier = registerNasHealthModifier;
