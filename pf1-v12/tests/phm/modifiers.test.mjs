import assert from "node:assert/strict";
import {
  getActorRecordedDamageTotal,
  setItemRecordedDamage,
} from "../../scripts/damage-recorder/state.js";

import {
  buildPreDefenseAdjustment,
  buildFinalAdjustment,
  buildIncomingTemporaryHpAdjustment,
  buildItemSpecificAdjustment,
  buildOutgoingDamageAdjustment,
  buildOutgoingHealingAdjustment,
  buildOutgoingTemporaryHpAdjustment,
  clearModifierSourceCache,
  collectActiveModifiers,
  evaluateModifierFormula,
  evaluateModifierFormulaPreviews,
  getItemModifierFormulas,
  getItemModifiers,
  handleModifierItemUpdate,
  collectItemSpecificModifierSources,
  getMultiplier,
  hasActorModifierSources,
  isActivePhysicalItem,
  isEnabledModifierSource,
  invalidateModifierCaches,
  invalidateModifierEvaluationCache,
  invalidateModifierSourceCache,
  invalidateModifierSourceCacheOnUpdate,
  registerModifierCacheHooks,
  resolvePf1FinalValue,
  scaleHealthValue,
  scaleInstanceValues,
  scaleResolvedValue,
  toFiniteNumber,
  toNonNegativeNumber,
} from "../../scripts/phm/modifiers.js";

function resolvePath(data, path) {
  return path.split(".").reduce((value, key) => value?.[key], data);
}

globalThis.pf1 = {
  dice: {
    RollPF: {
      safeRollSync: (formula, data) => {
        try {
          const expression = String(formula).replace(
            /@([a-zA-Z0-9_.]+)/g,
            (_match, path) => String(resolvePath(data, path) ?? 0),
          );
          return {
            total: Function(`"use strict"; return (${expression});`)(),
          };
        } catch (err) {
          return { err, total: 0 };
        }
      },
    },
  },
};

function item(name, type, modifiers, active = undefined, rollData = {}) {
  return {
    id: name.toLowerCase().replaceAll(" ", "-"),
    uuid: `Actor.test.Item.${name}`,
    name,
    type,
    isActive: active,
    getFlag: () => modifiers,
    getRollData: () => rollData,
  };
}

function buff(name, active, modifiers) {
  return item(name, "buff", modifiers, active);
}

function physicalItem(
  name,
  type,
  modifiers,
  equipped,
  rollData = {},
) {
  const source = item(
    name,
    type,
    modifiers,
    undefined,
    rollData,
  );
  source.isPhysical = true;
  source.system = {
    equipped,
    isPhysical: true,
  };
  Object.defineProperty(source, "isActive", {
    configurable: true,
    get() {
      return this.system.equipped === true;
    },
  });
  return source;
}

function run(name, test) {
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

run("normalizes signed and non-negative percentages", () => {
  assert.equal(toFiniteNumber("12.5"), 12.5);
  assert.equal(toFiniteNumber(-10), -10);
  assert.equal(toFiniteNumber("not-a-number"), 0);
  assert.equal(toNonNegativeNumber("12.5"), 12.5);
  assert.equal(toNonNegativeNumber(-10), 0);
  assert.equal(toNonNegativeNumber("not-a-number"), 0);
});

run("reads legacy increase and decrease flags as signed modifiers", () => {
  assert.deepEqual(
    getItemModifiers(buff("Legacy", true, {
      damageIncrease: 25,
      damageDecrease: 40,
      healingIncrease: 30,
      healingDecrease: 5,
    })),
    {
      damage: -15,
      healing: 25,
      temporaryHp: 0,
      outgoingDamage: 0,
      outgoingHealing: 0,
      outgoingTemporaryHp: 0,
      itemDamage: 0,
      itemHealing: 0,
      itemTemporaryHp: 0,
    },
  );
});

run("preserves formulas and evaluates them with PF1 item roll data", () => {
  const source = item(
    "Formula Item",
    "feat",
    {
      damage: "@abilities.con.mod * -10",
      healing: "25 + 5",
      temporaryHp: "@abilities.con.mod * 5",
      outgoingDamage: "@abilities.str.mod * 25",
      outgoingHealing: "@abilities.wis.mod * 10",
      outgoingTemporaryHp: "@abilities.cha.mod * 10",
      itemDamage: "@abilities.str.mod * 5",
      itemHealing: "@abilities.wis.mod * -2",
      itemTemporaryHp: "@abilities.cha.mod * 5",
    },
    undefined,
    {
      abilities: {
        con: { mod: 3 },
        str: { mod: 4 },
        wis: { mod: 5 },
        cha: { mod: 6 },
      },
    },
  );

  assert.deepEqual(getItemModifierFormulas(source), {
    damage: "@abilities.con.mod * -10",
    healing: "25 + 5",
    temporaryHp: "@abilities.con.mod * 5",
    outgoingDamage: "@abilities.str.mod * 25",
    outgoingHealing: "@abilities.wis.mod * 10",
    outgoingTemporaryHp: "@abilities.cha.mod * 10",
    itemDamage: "@abilities.str.mod * 5",
    itemHealing: "@abilities.wis.mod * -2",
    itemTemporaryHp: "@abilities.cha.mod * 5",
  });
  assert.deepEqual(getItemModifiers(source), {
    damage: -30,
    healing: 30,
    temporaryHp: 15,
    outgoingDamage: 100,
    outgoingHealing: 50,
    outgoingTemporaryHp: 60,
    itemDamage: 20,
    itemHealing: -10,
    itemTemporaryHp: 30,
  });
  assert.equal(evaluateModifierFormula("10 * (2 + 1)", source), 30);
});

run("evaluates literal percentages without building roll data", () => {
  let rollDataCalls = 0;
  let rollCalls = 0;
  const originalSafeRollSync = pf1.dice.RollPF.safeRollSync;
  const source = item("Literal Item", "feat", {
    damage: "25",
    healing: "-10.5",
    temporaryHp: "12.5",
    outgoingDamage: "+50",
    outgoingHealing: "1e2",
    outgoingTemporaryHp: "-25",
    itemDamage: "75",
    itemHealing: "-40",
    itemTemporaryHp: "30",
  });
  source.getRollData = () => {
    rollDataCalls += 1;
    return {};
  };
  pf1.dice.RollPF.safeRollSync = (...args) => {
    rollCalls += 1;
    return originalSafeRollSync(...args);
  };

  try {
    assert.deepEqual(getItemModifiers(source), {
      damage: 25,
      healing: -10.5,
      temporaryHp: 12.5,
      outgoingDamage: 50,
      outgoingHealing: 100,
      outgoingTemporaryHp: -25,
      itemDamage: 75,
      itemHealing: -40,
      itemTemporaryHp: 30,
    });
    assert.equal(rollDataCalls, 0);
    assert.equal(rollCalls, 0);
  } finally {
    pf1.dice.RollPF.safeRollSync = originalSafeRollSync;
  }
});

run("shares one roll-data build across an item's dynamic fields", () => {
  let rollDataCalls = 0;
  const source = item(
    "Dynamic Item",
    "feat",
    {
      damage: "@value",
      healing: "@value * 2",
      temporaryHp: "@value * 3",
      outgoingDamage: "@value * 4",
      outgoingHealing: "@value * 5",
      outgoingTemporaryHp: "@value * 6",
      itemDamage: "@value * 7",
      itemHealing: "@value * 8",
      itemTemporaryHp: "@value * 9",
    },
    undefined,
    { value: 5 },
  );
  const originalGetRollData = source.getRollData;
  source.getRollData = (...args) => {
    rollDataCalls += 1;
    return originalGetRollData(...args);
  };

  assert.deepEqual(getItemModifiers(source), {
    damage: 5,
    healing: 10,
    temporaryHp: 15,
    outgoingDamage: 20,
    outgoingHealing: 25,
    outgoingTemporaryHp: 30,
    itemDamage: 35,
    itemHealing: 40,
    itemTemporaryHp: 45,
  });
  assert.equal(rollDataCalls, 1);
});

run("uses PF1's invalidation-aware roll-data cache", () => {
  const calls = [];
  const source = item(
    "Cached Roll Data",
    "feat",
    { damage: "@value * 10" },
    undefined,
    { value: 5 },
  );
  const originalGetRollData = source.getRollData;
  source.getRollData = (options) => {
    calls.push(options);
    return originalGetRollData();
  };

  assert.equal(getItemModifiers(source).damage, 50);
  assert.deepEqual(calls, [undefined]);
});

run("builds formula previews with one shared roll-data read", () => {
  let rollDataCalls = 0;
  const source = item(
    "Preview Item",
    "feat",
    {},
    undefined,
    { value: 5 },
  );
  const originalGetRollData = source.getRollData;
  source.getRollData = (...args) => {
    rollDataCalls += 1;
    return originalGetRollData(...args);
  };

  const previews = evaluateModifierFormulaPreviews(
    {
      damage: "@value * 2",
      healing: "10 + 5",
      temporaryHp: "25",
    },
    source,
    undefined,
    ["damage", "healing", "temporaryHp"],
  );

  assert.equal(previews.damage.total, 10);
  assert.equal(previews.healing.total, 15);
  assert.equal(previews.temporaryHp.total, 25);
  assert.equal(previews.damage.dynamic, true);
  assert.equal(previews.temporaryHp.dynamic, false);
  assert.equal(rollDataCalls, 1);
});

run("previews actor HP threshold formulas without roll data", () => {
  const originalSafeRollSync = pf1.dice.RollPF.safeRollSync;
  let rollCalls = 0;
  let rollDataCalls = 0;
  const actor = {
    system: {
      attributes: {
        hp: { value: 75, max: 100 },
      },
    },
  };
  const source = item("HP Preview", "feat", {}, undefined, {});
  source.actor = actor;
  source.getRollData = () => {
    rollDataCalls += 1;
    return {};
  };
  pf1.dice.RollPF.safeRollSync = (...args) => {
    rollCalls += 1;
    return originalSafeRollSync(...args);
  };

  try {
    const preview = evaluateModifierFormulaPreviews(
      {
        damage:
          "@attributes.hp.value/@attributes.hp.max > 0.5 ? 5 : 0",
      },
      source,
      actor,
      ["damage"],
    ).damage;

    assert.equal(preview.dynamic, true);
    assert.equal(preview.total, 5);
    assert.equal(rollCalls, 0);
    assert.equal(rollDataCalls, 0);
  } finally {
    pf1.dice.RollPF.safeRollSync = originalSafeRollSync;
  }
});

run("reports invalid formula previews without throwing", () => {
  const source = item("Broken Preview", "feat", {});
  const preview = evaluateModifierFormulaPreviews(
    { damage: "10 +" },
    source,
    undefined,
    ["damage"],
  ).damage;

  assert.ok(preview.error);
  assert.equal(preview.total, 0);
});

run("collects configured items and only active buffs", () => {
  const actor = {
    items: [
      buff("Active One", true, { damageIncrease: 25, healingDecrease: 10 }),
      buff("Inactive", false, { damage: 1000 }),
      buff("Active Two", true, { damage: -5, healing: 20 }),
      item(
        "Permanent Feat",
        "feat",
        {
          damage: "@abilities.con.mod * -5",
          healing: 5,
          temporaryHp: 25,
          outgoingDamage: "@abilities.str.mod * 25",
          outgoingHealing: "@abilities.wis.mod * 10",
          outgoingTemporaryHp: 75,
        },
        undefined,
        {
          abilities: {
            con: { mod: 2 },
            str: { mod: 4 },
            wis: { mod: 5 },
          },
        },
      ),
    ],
  };

  const result = collectActiveModifiers(actor);
  assert.deepEqual(result.totals, {
    damage: 10,
    healing: 15,
    temporaryHp: 25,
    outgoingDamage: 100,
    outgoingHealing: 50,
    outgoingTemporaryHp: 75,
    itemDamage: 0,
    itemHealing: 0,
    itemTemporaryHp: 0,
  });
  assert.equal(result.sources.length, 3);
});

run("uses PF1 physical-item active state as the equipped toggle", () => {
  const source = physicalItem(
    "Equipped Amulet",
    "equipment",
    { damage: 50 },
    true,
  );
  assert.equal(isActivePhysicalItem(source), true);
  assert.equal(isEnabledModifierSource(source), true);

  source.system.equipped = false;
  assert.equal(isActivePhysicalItem(source), false);
  assert.equal(isEnabledModifierSource(source), false);
});

run("uses the direct equipped field instead of composite isActive", () => {
  const source = physicalItem(
    "Inactive Equipment",
    "equipment",
    { damage: 50 },
    false,
  );
  Object.defineProperty(source, "isActive", {
    configurable: true,
    value: true,
  });

  assert.equal(source.system.equipped, false);
  assert.equal(isEnabledModifierSource(source), false);
});

run("leaves item types without an equipped field enabled", () => {
  const source = item("Class Feature", "feat", { damage: 50 });
  source.system = {};

  assert.equal(isEnabledModifierSource(source), true);
});

run("recognizes equipped item data without physical metadata", () => {
  const source = item("Owned Equipment", "equipment", { damage: 50 });
  source.system = { equipped: false };

  assert.equal(isEnabledModifierSource(source), false);
});

run("updates actor-wide modifiers immediately when equipment is toggled", () => {
  clearModifierSourceCache();
  let flagReads = 0;
  const source = physicalItem(
    "Live Equipment",
    "equipment",
    { damage: 50 },
    true,
  );
  source.getFlag = () => {
    flagReads += 1;
    return { damage: 50 };
  };
  const targetActor = {
    documentName: "Actor",
    items: [source],
  };
  source.actor = targetActor;

  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 15);
  source.system.equipped = false;
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 10);
  source.system.equipped = true;
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 15);
  assert.equal(flagReads, 1);
});

run("does not index item-specific-only fields as actor modifiers", () => {
  clearModifierSourceCache();
  let rollDataReads = 0;
  const source = item(
    "Item Only",
    "feat",
    { itemDamage: "@value * 10" },
    undefined,
    { value: 5 },
  );
  const originalGetRollData = source.getRollData;
  source.getRollData = (...args) => {
    rollDataReads += 1;
    return originalGetRollData(...args);
  };
  const actor = { items: [source] };
  source.actor = actor;

  const collected = collectActiveModifiers(actor);
  assert.equal(collected.sources.length, 0);
  assert.equal(collected.totals.itemDamage, 0);
  assert.equal(rollDataReads, 0);
});

run("does not evaluate actor fields irrelevant to incoming damage", () => {
  clearModifierSourceCache();
  let rollDataReads = 0;
  const damageSource = item("Damage Source", "feat", { damage: "50" });
  const healingSource = item(
    "Healing Source",
    "feat",
    { healing: "@value * 10", outgoingDamage: "@value * 20" },
    undefined,
    { value: 5 },
  );
  healingSource.getRollData = () => {
    rollDataReads += 1;
    return { value: 5 };
  };
  const targetActor = {
    items: [damageSource, healingSource],
  };
  damageSource.actor = targetActor;
  healingSource.actor = targetActor;

  const adjustment = buildPreDefenseAdjustment(targetActor, 10);
  assert.equal(adjustment.adjustedValue, 15);
  assert.equal(adjustment.sources.length, 1);
  assert.equal(rollDataReads, 0);
});

run("checks actor modifier source presence without evaluating formulas", () => {
  clearModifierSourceCache();
  let rollDataReads = 0;
  const source = item(
    "Presence Source",
    "feat",
    { damage: "@value * 10" },
    undefined,
    { value: 5 },
  );
  source.getRollData = () => {
    rollDataReads += 1;
    return { value: 5 };
  };
  const actor = { items: [source] };
  source.actor = actor;

  assert.equal(hasActorModifierSources(actor, ["damage"]), true);
  assert.equal(hasActorModifierSources(actor, ["healing"]), false);
  assert.equal(rollDataReads, 0);
});

run("indexes configured sources and caches deterministic formula results", () => {
  clearModifierSourceCache();

  let configured = { damage: "@value * 10" };
  let value = 2;
  let flagReads = 0;
  let rollDataReads = 0;
  const configuredItem = item("Configured", "feat", configured);
  configuredItem.getFlag = () => {
    flagReads += 1;
    return configured;
  };
  configuredItem.getRollData = () => {
    rollDataReads += 1;
    return { value };
  };

  const unconfigured = Array.from({ length: 50 }, (_, index) => {
    const source = item(`Unconfigured ${index}`, "feat", {});
    source.getFlag = () => {
      flagReads += 1;
      return {};
    };
    return source;
  });
  const targetActor = {
    documentName: "Actor",
    items: [...unconfigured, configuredItem],
  };
  configuredItem.actor = targetActor;
  for (const source of unconfigured) source.actor = targetActor;

  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 12);
  value = 3;
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 12);
  assert.equal(flagReads, 51);
  assert.equal(rollDataReads, 1);

  invalidateModifierEvaluationCache(configuredItem);
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 13);
  assert.equal(flagReads, 51);
  assert.equal(rollDataReads, 2);

  configured = { damage: "50" };
  invalidateModifierSourceCache(configuredItem);
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 15);
  assert.equal(flagReads, 102);
  assert.equal(rollDataReads, 2);
});

{
  // PF1 conditions are Active Effects: toggling one never updates the actor.
  clearModifierSourceCache();
  let prone = 0;
  const source = item("Prone penalty", "feat", { damage: "@prone * 50" });
  source.getRollData = () => ({ prone });
  const targetActor = { documentName: "Actor", items: [source] };
  source.actor = targetActor;
  assert.equal(buildPreDefenseAdjustment(targetActor, 20).adjustedValue, 20);
  await Promise.resolve();
  prone = 1;
  assert.equal(buildPreDefenseAdjustment(targetActor, 20).adjustedValue, 30);
  console.log("PASS re-evaluates formulas after a condition changes without an actor update");
}

run("checks cached buff activity on every collection", () => {
  clearModifierSourceCache();
  const source = buff("Toggle", true, { damage: 50 });
  const targetActor = {
    items: [source],
  };
  source.actor = targetActor;

  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 15);
  source.isActive = false;
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 10);
});

const registeredModifierHooks = new Map();

run("invalidates the source index on embedded item lifecycle hooks", () => {
  const registrations = [];
  globalThis.Hooks = {
    on: (hook, callback) => {
      registeredModifierHooks.set(hook, callback);
      registrations.push({ callback, hook });
    },
  };

  try {
    assert.equal(registerModifierCacheHooks(), true);
    assert.equal(registerModifierCacheHooks(), false);
    assert.deepEqual(
      registrations.map(({ hook }) => hook),
      ["createItem", "updateItem", "deleteItem", "updateActor", "pf1DamageRecorderChanged"],
    );
    assert.ok(
      registrations[0].callback === invalidateModifierCaches &&
      registrations[1].callback === handleModifierItemUpdate &&
      registrations[2].callback === invalidateModifierCaches &&
      registrations[3].callback === invalidateModifierEvaluationCache,
    );
  } finally {
    delete globalThis.Hooks;
  }
});

run("refreshes cached PHM formulas when recorder counters change or reset", () => {
  clearModifierSourceCache();
  const source = item("Recorded Formula", "feat", { damage: "@damage.record.total" });
  const actor = { documentName: "Actor", uuid: "Actor.phm-recorder-test", items: [source] };
  source.actor = actor;
  let reads = 0;
  source.getRollData = () => {
    reads++;
    return { damage: { record: { total: getActorRecordedDamageTotal(actor) } } };
  };
  globalThis.Hooks = {
    callAll: (hook, ...args) => registeredModifierHooks.get(hook)?.(...args),
  };
  try {
    assert.equal(buildPreDefenseAdjustment(actor, 100).adjustedValue, 100);
    assert.equal(buildPreDefenseAdjustment(actor, 100).adjustedValue, 100);
    assert.equal(reads, 1, "Unchanged counters still use the formula cache");
    setItemRecordedDamage(source, 50, { broadcast: false });
    assert.equal(buildPreDefenseAdjustment(actor, 100).adjustedValue, 150);
    setItemRecordedDamage(source, 0, { broadcast: false });
    assert.equal(buildPreDefenseAdjustment(actor, 100).adjustedValue, 100);
    assert.equal(reads, 3);
  } finally {
    delete globalThis.Hooks;
  }
});

run("ignores unrelated item updates when maintaining the source index", () => {
  clearModifierSourceCache();
  let flagReads = 0;
  const source = item("Selective Cache", "feat", { damage: 50 });
  source.getFlag = () => {
    flagReads += 1;
    return { damage: 50 };
  };
  const targetActor = {
    documentName: "Actor",
    items: [source],
  };
  source.actor = targetActor;

  buildPreDefenseAdjustment(targetActor, 10);
  invalidateModifierSourceCacheOnUpdate(source, {
    "flags.external.unrelated": 5,
  });
  buildPreDefenseAdjustment(targetActor, 10);
  assert.equal(flagReads, 1);

  invalidateModifierSourceCacheOnUpdate(source, {
    "flags.pf1-phm.modifiers.damage": 25,
  });
  buildPreDefenseAdjustment(targetActor, 10);
  assert.equal(flagReads, 2);
});

run("refreshes deterministic formula results on item updates without rebuilding the source index", () => {
  clearModifierSourceCache();
  let value = 2;
  let flagReads = 0;
  let rollDataReads = 0;
  const source = item("Item Revision", "feat", { damage: "@value * 10" });
  source.getFlag = () => {
    flagReads += 1;
    return { damage: "@value * 10" };
  };
  source.getRollData = () => {
    rollDataReads += 1;
    return { value };
  };
  const targetActor = {
    documentName: "Actor",
    items: [source],
  };
  source.actor = targetActor;

  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 12);
  value = 3;
  handleModifierItemUpdate(source, {
    "flags.external.unrelated": 5,
  });
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 13);
  assert.equal(flagReads, 1);
  assert.equal(rollDataReads, 2);
});

run("refreshes deterministic formula results on actor updates", () => {
  clearModifierSourceCache();
  let value = 2;
  let rollDataReads = 0;
  const source = item("Actor Revision", "feat", { damage: "@value * 10" });
  delete source.getRollData;
  const targetActor = {
    documentName: "Actor",
    getRollData: () => {
      rollDataReads += 1;
      return { value };
    },
    items: [source],
  };
  source.actor = targetActor;

  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 12);
  value = 3;
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 12);
  invalidateModifierEvaluationCache(targetActor);
  assert.equal(buildPreDefenseAdjustment(targetActor, 10).adjustedValue, 13);
  assert.equal(rollDataReads, 2);
});

run("does not cache dice formulas", () => {
  clearModifierSourceCache();
  const originalSafeRollSync = pf1.dice.RollPF.safeRollSync;
  let rollCalls = 0;
  let rollDataReads = 0;
  const source = item("Random Formula", "feat", { damage: "1d4" });
  source.getRollData = () => {
    rollDataReads += 1;
    return {};
  };
  pf1.dice.RollPF.safeRollSync = () => {
    rollCalls += 1;
    return { total: rollCalls };
  };

  try {
    assert.equal(getItemModifiers(source).damage, 1);
    assert.equal(getItemModifiers(source).damage, 2);
    assert.equal(rollDataReads, 2);
  } finally {
    pf1.dice.RollPF.safeRollSync = originalSafeRollSync;
  }
});

run("fast-evaluates actor HP threshold formulas without roll data", () => {
  clearModifierSourceCache();
  const originalSafeRollSync = pf1.dice.RollPF.safeRollSync;
  let rollCalls = 0;
  let rollDataReads = 0;
  const source = item("Bloodied Modifier", "feat", {
    damage: "@attributes.hp.value/@attributes.hp.max < 0.5 ? 15 : 0",
  });
  source.getRollData = () => {
    rollDataReads += 1;
    return { attributes: { hp: { value: 40, max: 100 } } };
  };
  pf1.dice.RollPF.safeRollSync = (...args) => {
    rollCalls += 1;
    return originalSafeRollSync(...args);
  };
  const targetActor = {
    documentName: "Actor",
    items: [source],
    system: {
      attributes: {
        hp: { value: 40, max: 100 },
      },
    },
  };
  source.actor = targetActor;

  try {
    const bloodied = buildPreDefenseAdjustment(targetActor, 100);
    assert.equal(bloodied.netPercent, 15);
    assert.equal(bloodied.adjustedValue, 114);
    targetActor.system.attributes.hp.value = 75;
    invalidateModifierEvaluationCache(targetActor);
    assert.equal(buildPreDefenseAdjustment(targetActor, 100).adjustedValue, 100);
    assert.equal(rollCalls, 0);
    assert.equal(rollDataReads, 0);
  } finally {
    pf1.dice.RollPF.safeRollSync = originalSafeRollSync;
  }
});

run("falls back to PF1 rolls for unresolved formula references", () => {
  clearModifierSourceCache();
  const originalSafeRollSync = pf1.dice.RollPF.safeRollSync;
  let rollCalls = 0;
  let rollDataReads = 0;
  const source = item(
    "Roll Data Only",
    "feat",
    { damage: "@rollDataOnly * 10" },
    undefined,
    { rollDataOnly: 3 },
  );
  const originalGetRollData = source.getRollData;
  source.getRollData = (...args) => {
    rollDataReads += 1;
    return originalGetRollData(...args);
  };
  pf1.dice.RollPF.safeRollSync = (...args) => {
    rollCalls += 1;
    return originalSafeRollSync(...args);
  };

  try {
    assert.equal(getItemModifiers(source).damage, 30);
    assert.equal(rollCalls, 1);
    assert.equal(rollDataReads, 1);
  } finally {
    pf1.dice.RollPF.safeRollSync = originalSafeRollSync;
  }
});

run("uses signed modifiers and accepts legacy modifier objects", () => {
  assert.equal(getMultiplier({ damage: 40 }, false), 1.4);
  assert.equal(getMultiplier({ healing: -50 }, true), 0.5);
  assert.equal(getMultiplier({ damageIncrease: 50, damageDecrease: 10 }, false), 1.4);
});

run("clamps reductions at zero", () => {
  assert.equal(getMultiplier({ damage: -125 }, false), 0);
  assert.equal(scaleResolvedValue(40, 0), 0);
  assert.equal(scaleResolvedValue(-40, 0), 0);
});

run("resolves PF1 ratio and reduction before percentage scaling", () => {
  const resolved = resolvePf1FinalValue(100, { ratio: 0.5, reduction: 10 });
  assert.equal(resolved, 40);
  assert.equal(scaleResolvedValue(resolved, 1.5), 60);
});

run("uses PF1 signed floor behavior for healing", () => {
  const resolved = resolvePf1FinalValue(-9, { ratio: 0.5, reduction: 0 });
  assert.equal(resolved, -5);
  assert.equal(scaleResolvedValue(resolved, 1.5), -8);
  assert.equal(scaleHealthValue(-9, 1.5, true), -14);
});

run("scales typed instances to the exact aggregate damage total", () => {
  assert.deepEqual(
    scaleInstanceValues([{ value: 5 }, { value: 4 }], 1.5, false),
    [7, 6],
  );
});

run("scales typed healing instances using signed PF1 rounding", () => {
  assert.deepEqual(
    scaleInstanceValues([{ value: 5 }, { value: 4 }], 1.5, true),
    [8, 6],
  );
});

run("builds a pre-defense adjustment without consuming ratio or reduction", () => {
  const actor = {
    items: [buff("Incoming Damage", true, { damageIncrease: 50 })],
  };
  const adjustment = buildPreDefenseAdjustment(actor, 100, {
    isHealing: false,
  });

  assert.equal(adjustment.originalValue, 100);
  assert.equal(adjustment.adjustedValue, 150);
  assert.equal(adjustment.multiplier, 1.5);
});

run("builds final damage adjustment from active actor buffs", () => {
  const actor = {
    items: [
      buff("Vulnerability Aura", true, { damage: 50 }),
      item("Mitigation Feat", "feat", { damage: -20 }),
    ],
  };

  const adjustment = buildFinalAdjustment(actor, 100, {
    ratio: 0.5,
    reduction: 10,
  });

  assert.equal(adjustment.resolvedValue, 40);
  assert.equal(adjustment.netPercent, 30);
  assert.equal(adjustment.multiplier, 1.3);
  assert.equal(adjustment.adjustedValue, 52);
  assert.equal(adjustment.changed, true);
});

run("builds final healing adjustment independently of damage fields", () => {
  const actor = {
    items: [
      buff("Healing Ward", true, {
        damage: 500,
        healing: 15,
      }),
    ],
  };

  const adjustment = buildFinalAdjustment(actor, -20, {
    ratio: 1,
    reduction: 0,
  });

  assert.equal(adjustment.isHealing, true);
  assert.equal(adjustment.netPercent, 15);
  assert.equal(adjustment.adjustedValue, -23);
});

run("builds outgoing damage from the source actor before defenses", () => {
  const sourceActor = {
    items: [
      item(
        "Powerful Strikes",
        "feat",
        { outgoingDamage: "@abilities.str.mod * 25" },
        undefined,
        { abilities: { str: { mod: 4 } } },
      ),
    ],
  };

  const adjustment = buildOutgoingDamageAdjustment(sourceActor, 10);
  assert.equal(adjustment.netPercent, 100);
  assert.equal(adjustment.multiplier, 2);
  assert.equal(adjustment.adjustedValue, 20);
});

run("clamps minus 100 percent outgoing damage to zero", () => {
  const sourceActor = {
    items: [item("No Damage", "feat", { outgoingDamage: "-100" })],
  };
  assert.equal(buildOutgoingDamageAdjustment(sourceActor, 10).adjustedValue, 0);
});

run("builds outgoing healing from the source actor", () => {
  const sourceActor = {
    items: [
      item(
        "Powerful Healing",
        "feat",
        { outgoingHealing: "@abilities.wis.mod * 20" },
        undefined,
        { abilities: { wis: { mod: 5 } } },
      ),
    ],
  };

  const adjustment = buildOutgoingHealingAdjustment(sourceActor, -10);
  assert.equal(adjustment.netPercent, 100);
  assert.equal(adjustment.multiplier, 2);
  assert.equal(adjustment.adjustedValue, -20);
});

run("clamps minus 100 percent outgoing healing to zero", () => {
  const sourceActor = {
    items: [item("No Healing", "feat", { outgoingHealing: "-100" })],
  };
  assert.equal(buildOutgoingHealingAdjustment(sourceActor, -10).adjustedValue, 0);
});

run("builds incoming temporary HP from the recipient actor", () => {
  const recipientActor = {
    items: [item("Temporary HP Affinity", "feat", { temporaryHp: "50" })],
  };
  const adjustment = buildIncomingTemporaryHpAdjustment(recipientActor, 10);

  assert.equal(adjustment.modifierKey, "temporaryHp");
  assert.equal(adjustment.netPercent, 50);
  assert.equal(adjustment.adjustedValue, 15);
});

run("builds outgoing temporary HP from the linked source actor", () => {
  const sourceActor = {
    items: [
      item(
        "Powerful Wards",
        "feat",
        { outgoingTemporaryHp: "@abilities.cha.mod * 20" },
        undefined,
        { abilities: { cha: { mod: 5 } } },
      ),
    ],
  };
  const adjustment = buildOutgoingTemporaryHpAdjustment(sourceActor, 10);

  assert.equal(adjustment.modifierKey, "outgoingTemporaryHp");
  assert.equal(adjustment.netPercent, 100);
  assert.equal(adjustment.adjustedValue, 20);
});

run("builds item-specific damage, healing, and temporary HP", () => {
  const source = item("Item Specific", "buff", {
    itemDamage: "100",
    itemHealing: "-50",
    itemTemporaryHp: "50",
  }, true);

  const damage = buildItemSpecificAdjustment(source, 10);
  const healing = buildItemSpecificAdjustment(source, -10, {
    isHealing: true,
  });
  const temporaryHp = buildItemSpecificAdjustment(source, 10, {
    isTemporaryHp: true,
  });

  assert.equal(damage.modifierKey, "itemDamage");
  assert.equal(damage.adjustedValue, 20);
  assert.equal(healing.modifierKey, "itemHealing");
  assert.equal(healing.adjustedValue, -5);
  assert.equal(temporaryHp.modifierKey, "itemTemporaryHp");
  assert.equal(temporaryHp.adjustedValue, 15);
});

run("checks item-specific source presence without evaluating formulas", () => {
  let rollDataReads = 0;
  const source = item(
    "Item Presence",
    "feat",
    { itemDamage: "@value * 10" },
    undefined,
    { value: 5 },
  );
  source.getRollData = () => {
    rollDataReads += 1;
    return { value: 5 };
  };

  const damageSources = collectItemSpecificModifierSources(
    source,
    "itemDamage",
  );
  const healingSources = collectItemSpecificModifierSources(
    source,
    "itemHealing",
  );

  assert.equal(damageSources.hasSources, true);
  assert.equal(healingSources.hasSources, false);
  assert.equal(damageSources.rollBonusSources.length, 0);
  assert.equal(rollDataReads, 0);
});

run("applies item-specific formulas while a physical item is unequipped", () => {
  let flagReads = 0;
  let rollDataReads = 0;
  const source = physicalItem(
    "Stowed Weapon",
    "weapon",
    { itemDamage: "@value * 10" },
    false,
    { value: 5 },
  );
  source.getFlag = () => {
    flagReads += 1;
    return { itemDamage: "@value * 10" };
  };
  source.getRollData = () => {
    rollDataReads += 1;
    return { value: 5 };
  };

  const unequipped = buildItemSpecificAdjustment(source, 10);
  assert.equal(unequipped.adjustedValue, 15);
  assert.equal(flagReads, 1);
  assert.equal(rollDataReads, 1);

  source.system.equipped = true;
  const equipped = buildItemSpecificAdjustment(source, 10);
  assert.equal(equipped.adjustedValue, 15);
  assert.equal(flagReads, 2);
  assert.equal(rollDataReads, 1);
});

run("applies item-specific formulas from an inactive buff", () => {
  const source = buff(
    "Inactive Source Buff",
    false,
    {
      damage: 500,
      itemDamage: 50,
    },
  );
  const owner = { items: [source] };
  source.actor = owner;

  assert.equal(buildPreDefenseAdjustment(owner, 10).adjustedValue, 10);
  assert.equal(buildItemSpecificAdjustment(source, 10).adjustedValue, 15);
});

console.log("All PF1 PHM modifier tests passed.");
