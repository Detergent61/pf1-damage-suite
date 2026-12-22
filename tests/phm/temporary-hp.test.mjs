import assert from "node:assert/strict";

import { clearModifierSourceCache } from "../../scripts/phm/modifiers.js";

const documentsByUuid = new Map();
const actorsById = new Map();
const adjustmentHooks = [];
const registrations = [];
const warnings = [];
const originalConsoleWarn = console.warn;

function getProperty(object, path) {
  return path.split(".").reduce((value, key) => value?.[key], object);
}

function setProperty(object, path, value) {
  const keys = path.split(".");
  let target = object;
  for (const key of keys.slice(0, -1)) {
    target[key] ??= {};
    target = target[key];
  }
  target[keys.at(-1)] = value;
}

function modifierItem(name, modifiers, actor = null) {
  return {
    actor,
    documentName: "Item",
    id: name,
    name,
    type: "feat",
    uuid: `${actor?.uuid ?? "Actor.none"}.Item.${name}`,
    getFlag: (moduleId, flag) =>
      moduleId === "pf1-phm" && flag === "modifiers" ? modifiers : undefined,
    getRollData: () => ({}),
  };
}

function actor(name, modifiers = {}) {
  const result = {
    documentName: "Actor",
    id: name,
    items: [],
    name,
    uuid: `Actor.${name}`,
  };
  const source = modifierItem(`${name}-modifier`, modifiers, result);
  result.items.push(source);
  actorsById.set(result.id, result);
  documentsByUuid.set(result.uuid, result);
  documentsByUuid.set(source.uuid, source);
  return result;
}

function grantingItem(
  name,
  owner,
  sourceActor = null,
  { modifiers = {}, type = "feat" } = {},
) {
  const result = {
    actor: owner,
    documentName: "Item",
    flags: sourceActor
      ? {
          "pf1-source-link": {
            sourceActor: {
              id: sourceActor.id,
              uuid: sourceActor.uuid,
            },
          },
        }
      : {},
    getFlag(moduleId, flag) {
      if (moduleId === "pf1-phm" && flag === "modifiers") {
        return modifiers;
      }
      return this.flags?.[moduleId]?.[flag];
    },
    getRollData: () => ({}),
    id: name,
    isActive: type === "buff" ? true : undefined,
    name,
    type,
    uuid: `${owner.uuid}.Item.${name}`,
  };
  documentsByUuid.set(result.uuid, result);
  return result;
}

function poolItem(name, recipient, state = {}, modifiers = {}) {
  return {
    actor: recipient,
    documentName: "Item",
    flags: {
      "pf1-phm": {
        temporaryHpAdjustments: state,
      },
    },
    getFlag(moduleId, flag) {
      if (moduleId === "pf1-phm" && flag === "modifiers") {
        return modifiers;
      }
      return this.flags?.[moduleId]?.[flag];
    },
    getRollData: () => ({}),
    id: name,
    isActive: true,
    name,
    type: "buff",
    uuid: `${recipient.uuid}.Item.${name}`,
  };
}

function tempHpChange({
  compatibilityMode = "stacksWithAll",
  createdAt = null,
  max = 10,
  poolId = "pool-1",
  remaining = max,
  sourceItemUuid = "",
  stackingMode = "replaceSameSource",
} = {}) {
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";
  const change = {
    [`${path}.max`]: max,
    [`${path}.pools`]: [{
      compatibilityMode,
      enabled: remaining > 0,
      max,
      poolId,
      remaining,
      sourceItemUuid,
      stackingMode,
    }],
    [`${path}.remaining`]: remaining,
  };
  if (createdAt != null) {
    change[`${path}.compatibilityMode`] = compatibilityMode;
    change[`${path}.createdAt`] = createdAt;
    change[`${path}.poolId`] = poolId;
    change[`${path}.sourceItemUuid`] = sourceItemUuid;
    change[`${path}.stackingMode`] = stackingMode;
  }
  return change;
}

globalThis.game = {
  actors: {
    get: (id) => actorsById.get(id),
  },
  modules: new Map([
    ["nevelas-automation-suite", { active: true }],
    ["pf1-source-link", { active: true }],
  ]),
};

globalThis.foundry = {
  utils: {
    fromUuidSync: (uuid) => documentsByUuid.get(uuid),
    getProperty,
    setProperty,
  },
};

globalThis.Hooks = {
  callAll: (hook, recipient, result) => {
    adjustmentHooks.push({ hook, recipient, result });
  },
  on: (hook, callback) => registrations.push({ hook, callback }),
};

console.warn = (...args) => warnings.push(args);

const {
  adjustNasTemporaryHpUpdate,
  handleNasTemporaryHpPreUpdate,
  prepareTemporaryHpInput,
  registerNasTemporaryHpModifiers,
  resolveLinkedTemporaryHpSourceActor,
} = await import("../../scripts/phm/temporary-hp.js");

function run(name, test) {
  clearModifierSourceCache();
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

run("resolves only the actor explicitly linked by Source Link", () => {
  const owner = actor("owner", { outgoingTemporaryHp: 1000 });
  const linkedSource = actor("linked-source", { outgoingTemporaryHp: 100 });
  const sourceItem = grantingItem("ward", owner, linkedSource);

  assert.equal(resolveLinkedTemporaryHpSourceActor(sourceItem), linkedSource);
});

run("applies linked outgoing temporary HP before recipient incoming temporary HP", () => {
  const owner = actor("ordered-owner", { outgoingTemporaryHp: 1000 });
  const linkedSource = actor("ordered-source", { outgoingTemporaryHp: 100 });
  const recipient = actor("ordered-recipient", { temporaryHp: 50 });
  const sourceItem = grantingItem("ordered-ward", owner, linkedSource);
  const result = prepareTemporaryHpInput(recipient, 10, { sourceItem });

  assert.equal(result.outgoingAdjustment.adjustedValue, 20);
  assert.equal(result.incomingAdjustment.originalValue, 20);
  assert.equal(result.adjustedValue, 30);
  assert.equal(result.sourceActor, linkedSource);
  assert.equal(adjustmentHooks.at(-1).hook, "pf1PhmTemporaryHpAdjustment");
});

run("applies buff-specific temporary HP before outgoing and incoming modifiers", () => {
  const owner = actor("item-ordered-owner");
  const linkedSource = actor("item-ordered-source", {
    outgoingTemporaryHp: 100,
  });
  const recipient = actor("item-ordered-recipient", { temporaryHp: 50 });
  const sourceItem = grantingItem(
    "item-ordered-ward",
    owner,
    linkedSource,
    {
      modifiers: { itemTemporaryHp: 50 },
      type: "buff",
    },
  );
  const result = prepareTemporaryHpInput(recipient, 10, { sourceItem });

  assert.equal(result.itemAdjustment.adjustedValue, 15);
  assert.equal(result.outgoingAdjustment.originalValue, 15);
  assert.equal(result.outgoingAdjustment.adjustedValue, 30);
  assert.equal(result.incomingAdjustment.originalValue, 30);
  assert.equal(result.adjustedValue, 45);
});

run("applies buff-specific temporary HP while the source buff is inactive", () => {
  const recipient = actor("inactive-item-temp-recipient");
  const sourceItem = grantingItem(
    "inactive-item-temp-ward",
    actor("inactive-item-temp-owner"),
    null,
    {
      modifiers: { itemTemporaryHp: 50 },
      type: "buff",
    },
  );
  sourceItem.isActive = false;

  const result = prepareTemporaryHpInput(recipient, 10, { sourceItem });
  assert.equal(result.itemAdjustment.adjustedValue, 15);
  assert.equal(result.adjustedValue, 15);
});

run("never falls back to the granting item's owner", () => {
  const owner = actor("unlinked-owner", { outgoingTemporaryHp: 1000 });
  const recipient = actor("unlinked-recipient", { temporaryHp: 50 });
  const sourceItem = grantingItem("unlinked-ward", owner);
  const result = prepareTemporaryHpInput(recipient, 10, { sourceItem });

  assert.equal(result.outgoingAdjustment, null);
  assert.equal(result.adjustedValue, 15);
});

run("adjusts supported NAS reactive pool grants and aggregate values", () => {
  const owner = actor("reactive-owner");
  const linkedSource = actor("reactive-source", { outgoingTemporaryHp: 100 });
  const recipient = actor("reactive-recipient", { temporaryHp: 50 });
  const sourceItem = grantingItem("reactive-ward", owner, linkedSource);
  const item = poolItem("reactive-pool", recipient);
  const change = tempHpChange({
    createdAt: 123,
    sourceItemUuid: sourceItem.uuid,
  });

  assert.equal(adjustNasTemporaryHpUpdate(item, change), true);
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";
  assert.equal(change[`${path}.pools`][0].max, 30);
  assert.equal(change[`${path}.pools`][0].remaining, 30);
  assert.equal(change[`${path}.max`], 30);
  assert.equal(change[`${path}.remaining`], 30);
  assert.deepEqual(
    change["flags.pf1-phm.temporaryHpAdjustments"]["pool-1"],
    {
      adjustedMax: 30,
      formula: "",
      incomingPercent: 50,
      itemPercent: 0,
      outgoingPercent: 100,
      rawMax: 10,
      sourceItemUuid: sourceItem.uuid,
    },
  );
});

run("adjusts only the incoming pool named by a NAS reactive grant", () => {
  const owner = actor("multi-owner");
  const linkedSource = actor("multi-source", { outgoingTemporaryHp: 100 });
  const recipient = actor("multi-recipient", { temporaryHp: 50 });
  const sourceItem = grantingItem("multi-ward", owner, linkedSource);
  const item = poolItem("multi-pool", recipient);
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";
  const change = tempHpChange({
    createdAt: 789,
    poolId: "incoming",
    sourceItemUuid: sourceItem.uuid,
    stackingMode: "stackSeparate",
  });
  change[`${path}.pools`] = [
    {
      compatibilityMode: "stacksWithAll",
      enabled: true,
      max: 5,
      poolId: "existing",
      remaining: 5,
      sourceItemUuid: "",
      stackingMode: "stackSeparate",
    },
    {
      compatibilityMode: "stacksWithAll",
      enabled: false,
      max: 50,
      poolId: "disabled",
      remaining: 0,
      sourceItemUuid: "",
      stackingMode: "stackSeparate",
    },
    change[`${path}.pools`][0],
  ];

  assert.equal(adjustNasTemporaryHpUpdate(item, change), true);
  assert.equal(change[`${path}.pools`][0].max, 5);
  assert.equal(change[`${path}.pools`][1].max, 50);
  assert.equal(change[`${path}.pools`][2].max, 30);
  assert.equal(change[`${path}.max`], 35);
  assert.equal(change[`${path}.remaining`], 35);
});

run("adjusts configured NAS pool initialization and resets", () => {
  const owner = actor("configured-owner");
  const linkedSource = actor("configured-source", { outgoingTemporaryHp: 100 });
  const recipient = actor("configured-recipient", { temporaryHp: 50 });
  const sourceItem = grantingItem("configured-ward", owner, linkedSource);
  const item = poolItem("configured-pool", recipient);
  const change = tempHpChange({ sourceItemUuid: sourceItem.uuid });

  assert.equal(adjustNasTemporaryHpUpdate(item, change), true);
  assert.equal(
    change[
      "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp.pools"
    ][0].max,
    30,
  );
});

run("applies a configured buff pool's item-specific temporary HP", () => {
  const recipient = actor("configured-item-recipient", { temporaryHp: 50 });
  const item = poolItem(
    "configured-item-pool",
    recipient,
    {},
    { itemTemporaryHp: 100 },
  );
  const change = tempHpChange();

  assert.equal(adjustNasTemporaryHpUpdate(item, change), true);
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";
  assert.equal(change[`${path}.pools`][0].max, 30);
  assert.equal(
    change["flags.pf1-phm.temporaryHpAdjustments"]["pool-1"].itemPercent,
    100,
  );
});

run("updates the legacy NAS 2.1 enabled aggregate when present", () => {
  const recipient = actor("legacy-enabled-recipient", { temporaryHp: -100 });
  const item = poolItem("legacy-enabled-pool", recipient);
  const change = tempHpChange();
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";
  change[`${path}.enabled`] = true;
  change[`${path}.pools`][0].formula = "10";

  assert.equal(adjustNasTemporaryHpUpdate(item, change), true);
  assert.equal(change[`${path}.pools`][0].remaining, 0);
  assert.equal(change[`${path}.enabled`], false);
  assert.equal(change[`${path}.max`], 0);
});

run("skips unsupported reactive stacking before mutating the grant", () => {
  const owner = actor("unsupported-owner");
  const linkedSource = actor("unsupported-source", {
    outgoingTemporaryHp: 100,
  });
  const recipient = actor("unsupported-recipient", { temporaryHp: 50 });
  const sourceItem = grantingItem("unsupported-ward", owner, linkedSource);
  const item = poolItem("unsupported-pool", recipient);
  const change = tempHpChange({
    createdAt: 456,
    sourceItemUuid: sourceItem.uuid,
    stackingMode: "keepHigherSameSource",
  });

  assert.equal(adjustNasTemporaryHpUpdate(item, change), false);
  assert.equal(
    change[
      "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp.pools"
    ][0].max,
    10,
  );
  assert.equal(warnings.length, 1);
});

run("does not modify temporary HP expenditure writes", () => {
  const recipient = actor("spend-recipient", { temporaryHp: 50 });
  const item = poolItem("spend-pool", recipient);
  const change = tempHpChange({ max: 10, remaining: 5 });

  assert.equal(adjustNasTemporaryHpUpdate(item, change), false);
  assert.equal(
    change[
      "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp.pools"
    ][0].remaining,
    5,
  );
});

run("does not adjust other full pools during a mixed expenditure write", () => {
  const recipient = actor("mixed-spend-recipient", { temporaryHp: 50 });
  const item = poolItem("mixed-spend-pool", recipient);
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";
  const change = tempHpChange({ max: 15, remaining: 15 });
  change[`${path}.pools`] = [
    {
      compatibilityMode: "stacksWithAll",
      enabled: true,
      max: 10,
      poolId: "spent",
      remaining: 5,
      sourceItemUuid: "",
      stackingMode: "stackSeparate",
    },
    {
      compatibilityMode: "stacksWithAll",
      enabled: true,
      max: 10,
      poolId: "untouched",
      remaining: 10,
      sourceItemUuid: "",
      stackingMode: "stackSeparate",
    },
  ];

  assert.equal(adjustNasTemporaryHpUpdate(item, change), false);
  assert.equal(change[`${path}.pools`][1].max, 10);
});

run("does not compound a previously adjusted configured pool", () => {
  const recipient = actor("repeat-recipient", { temporaryHp: 50 });
  const item = poolItem("repeat-pool", recipient, {
    "pool-1": {
      adjustedMax: 15,
      formula: "",
      incomingPercent: 50,
      outgoingPercent: 0,
      rawMax: 10,
      sourceItemUuid: "",
    },
  });
  const change = tempHpChange({ max: 15 });

  assert.equal(adjustNasTemporaryHpUpdate(item, change), false);
  assert.equal(
    change[
      "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp.pools"
    ][0].max,
    15,
  );
});

run("recalculates an adjusted configured pool when modifiers change", () => {
  const recipient = actor("changed-recipient", { temporaryHp: 100 });
  const item = poolItem("changed-pool", recipient, {
    "pool-1": {
      adjustedMax: 15,
      formula: "",
      incomingPercent: 50,
      outgoingPercent: 0,
      rawMax: 10,
      sourceItemUuid: "",
    },
  });
  const change = tempHpChange({ max: 15 });
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";

  assert.equal(adjustNasTemporaryHpUpdate(item, change), true);
  assert.equal(change[`${path}.pools`][0].max, 20);
  assert.equal(
    change["flags.pf1-phm.temporaryHpAdjustments"]["pool-1"].rawMax,
    10,
  );
});

run("treats a changed NAS formula result as a new raw maximum", () => {
  const recipient = actor("formula-change-recipient", { temporaryHp: 50 });
  const item = poolItem("formula-change-pool", recipient, {
    "pool-1": {
      adjustedMax: 15,
      formula: "10",
      incomingPercent: 50,
      outgoingPercent: 0,
      rawMax: 10,
      sourceItemUuid: "",
    },
  });
  const change = tempHpChange({ max: 15 });
  const path =
    "flags.nevelas-automation-suite.itemReactiveEffects.temporaryHp";
  change[`${path}.pools`][0].formula = "15";

  assert.equal(adjustNasTemporaryHpUpdate(item, change), true);
  assert.equal(change[`${path}.pools`][0].max, 22);
  assert.equal(
    change["flags.pf1-phm.temporaryHpAdjustments"]["pool-1"].rawMax,
    15,
  );
});

run("registers one preUpdateItem hook", () => {
  assert.equal(registerNasTemporaryHpModifiers(), true);
  assert.equal(registerNasTemporaryHpModifiers(), false);
  assert.deepEqual(
    registrations.map(({ hook }) => hook),
    ["preUpdateItem"],
  );
  assert.equal(registrations[0].callback, handleNasTemporaryHpPreUpdate);
  assert.equal(
    registrations[0].callback(
      poolItem("hook-no-op", actor("hook-recipient")),
      {},
    ),
    undefined,
  );
});

console.log("All PF1 PHM temporary HP tests passed.");
console.warn = originalConsoleWarn;
