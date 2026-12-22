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

export function prepareIncomingHealthInput(actor, value, options = {}) {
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

export function prepareFinalHealthInput(actor, value, options = {}, damageFilters = null, { totalsOnly = false } = {}) {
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
    // The dialog consumes only the final total. Type-scoped roll bonuses
    // can still request their inputs via getInstances() below.
    if (totalsOnly || !adjustment?.changed) return;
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
        : buildOutgoingDamageAdjustment(sourceActor, workingValue, { include: damageFilters?.attacker });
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
      include: isHealing ? null : damageFilters?.defender,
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

export function applyFinalHealthModifiers(actor, options = {}, damageFilters = null, mode) {
  if (options._pf1PhmFinalPrepared === true) {
    return false;
  }

  const value = Number(options.value);
  if (!Number.isFinite(value)) return false;

  const finalValue = resolvePf1FinalValue(value, options);
  const prepared = prepareFinalHealthInput(actor, finalValue, options, damageFilters, mode);
  if (!prepared.changed) return false;

  Object.assign(options, prepared.options, {
    value: prepared.value,
    ratio: 1,
    reduction: 0,
  });
  return true;
}

// Source and item adjustments are deferred until PF1 has resolved typed defenses.
export function prepareOutgoingDamageInput(actor, value, options = {}) {
  const prepared = prepareItemSpecificHealthInput(value, options);
  return {
    adjustment: null,
    itemAdjustment: prepared.adjustment,
    options: withDeferredSourceActor(prepared.options, actor),
    value: prepared.value,
  };
}
