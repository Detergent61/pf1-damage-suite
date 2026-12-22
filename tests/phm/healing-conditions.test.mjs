import assert from "node:assert/strict";

const hookRegistrations = [];
const emittedHooks = [];

globalThis.game.modules.set("oloringal-pf1", {
  active: true,
});

globalThis.Hooks = {
  on: (hook, callback) => hookRegistrations.push({ hook, callback }),
  callAll: (...args) => emittedHooks.push(args),
};

const {
  applyHealingConditions,
  getHealingCondition,
  registerHealingConditions,
  resolveHealingAmount,
} = await import("../../scripts/phm/healing-conditions.js");

function buff(name, modifiers) {
  return {
    id: name,
    uuid: `Actor.test.Item.${name}`,
    name,
    type: "buff",
    isActive: true,
    getFlag: () => modifiers,
  };
}

function actor(statuses = [], modifiers = {}) {
  return {
    id: "condition-target",
    uuid: "Actor.condition-target",
    documentName: "Actor",
    name: "Condition Target",
    statuses: new Set(statuses),
    items: [buff("condition-buff", modifiers)],
  };
}

function sourceItem(name, owner, modifiers = {}) {
  return {
    actor: owner,
    documentName: "Item",
    getFlag: (moduleId, flag) =>
      moduleId === "pf1-phm" && flag === "modifiers"
        ? modifiers
        : undefined,
    getRollData: () => ({}),
    id: name,
    name,
    type: "spell",
    uuid: `${owner?.uuid ?? "Actor.none"}.Item.${name}`,
  };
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

run("resolves PF1 healing ratio and reduction before conditions", () => {
  assert.equal(resolveHealingAmount(-11, { ratio: 0.5, reduction: 1 }), 5);
});

run("detects conditions using Oloringal's registered status IDs", () => {
  assert.equal(getHealingCondition(actor(["maimed"])), "maimed");
  assert.equal(getHealingCondition(actor(["haemorrhaged"])), "haemorrhaged");
  assert.equal(getHealingCondition(actor(["decaying"])), "decaying");
});

run("maimed reduces healing by 50 percent", () => {
  const options = { value: -11, ratio: 1, reduction: 0 };
  assert.equal(applyHealingConditions(actor(["maimed"]), options), true);
  assert.equal(options.value, -5);
  assert.equal(options.ratio, 1);
  assert.equal(options.reduction, 0);
  assert.equal(options.isHealing, true);
  assert.equal(options.pf1PhmHealingCondition, "maimed");
});

run("haemorrhaged reduces healing by 100 percent", () => {
  const options = { value: -11, ratio: 1, reduction: 0 };
  assert.equal(
    applyHealingConditions(actor(["haemorrhaged"]), options),
    true,
  );
  assert.equal(options.value, 0);
  assert.equal(options.isHealing, false);
  assert.deepEqual(options.instances, []);
});

run("decaying converts healing into untyped damage", () => {
  const options = { value: -11, ratio: 1, reduction: 0 };
  assert.equal(applyHealingConditions(actor(["decaying"]), options), true);
  assert.equal(options.value, 11);
  assert.equal(options.isHealing, false);
  assert.equal(options.healing, false);
  assert.equal(options.instances.length, 1);
  assert.equal(options.instances[0].value, 11);
});

run("decaying converts percentage-adjusted NAS healing", () => {
  const options = {
    nasHealing: true,
    value: -10,
    ratio: 1,
    reduction: 0,
  };
  applyHealingConditions(
    actor(["decaying"], { healingIncrease: 50 }),
    options,
  );
  assert.equal(options.value, 15);
  assert.equal(options.instances[0].value, 15);
});

run("condition priority matches the Oloringal source definitions", () => {
  assert.equal(
    getHealingCondition(actor(["maimed", "haemorrhaged", "decaying"])),
    "decaying",
  );
});

run("NAS percentage healing is applied before maimed", () => {
  const options = {
    nasHealing: true,
    value: -10,
    ratio: 1,
    reduction: 0,
  };
  applyHealingConditions(
    actor(["maimed"], { healingIncrease: 50 }),
    options,
  );
  assert.equal(options.value, -7);
  assert.equal(options._pf1PhmAdjustment.multiplier, 1.5);
});

run("PF1 healing hook applies item-specific healing before incoming healing", () => {
  const healer = actor([], {});
  const item = sourceItem("cure-light-wounds", healer, {
    itemHealing: 50,
  });
  const options = {
    item,
    nasHealing: true,
    reduction: 0,
    ratio: 1,
    value: -10,
  };

  assert.equal(
    applyHealingConditions(actor([], { healing: 50 }), options),
    true,
  );
  assert.equal(options.value, -23);
  assert.equal(options._pf1PhmItemAdjustment.multiplier, 1.5);
  assert.equal(options._pf1PhmItemAdjustment.adjustedValue, -15);
  assert.equal(options._pf1PhmAdjustment.originalValue, -15);
  assert.equal(options._pf1PhmAdjustment.adjustedValue, -23);
});

run("prepared item-specific healing is not applied twice in the healing hook", () => {
  const healer = actor([], {});
  const item = sourceItem("prepared-cure", healer, {
    itemHealing: 100,
  });
  const options = {
    _pf1PhmItemAdjustment: { adjustedValue: -15 },
    _pf1PhmItemPrepared: true,
    item,
    nasHealing: true,
    reduction: 0,
    ratio: 1,
    value: -15,
  };

  assert.equal(
    applyHealingConditions(actor([], { healing: 100 }), options),
    true,
  );
  assert.equal(options.value, -30);
  assert.deepEqual(options._pf1PhmItemAdjustment, { adjustedValue: -15 });
});

run("NAS lifesteal applies outgoing then incoming healing before maimed", () => {
  const lifestealActor = actor(
    ["maimed"],
    {
      outgoingHealing: "@abilities.wis.mod * 20",
      healing: 50,
    },
  );
  lifestealActor.getRollData = () => ({
    abilities: { wis: { mod: 5 } },
  });
  lifestealActor.items[0].getRollData = lifestealActor.getRollData;

  const originalFromUuidSync = foundry.utils.fromUuidSync;
  foundry.utils.fromUuidSync = (uuid) =>
    uuid === lifestealActor.uuid ? lifestealActor : null;

  try {
    const options = {
      value: -10,
      ratio: 0.5,
      reduction: 1,
      _nasReactiveEffect: true,
      _nasReactiveSource: "onHit",
      _nasReactiveAttackerUuid: lifestealActor.uuid,
    };

    applyHealingConditions(lifestealActor, options);

    assert.equal(options.value, -7);
    assert.equal(options._pf1PhmOutgoingAdjustment.multiplier, 2);
    assert.equal(options._pf1PhmAdjustment.multiplier, 1.5);
    assert.equal(options.ratio, 1);
    assert.equal(options.reduction, 0);
  } finally {
    foundry.utils.fromUuidSync = originalFromUuidSync;
  }
});

run("NAS lifesteal applies incoming healing without a condition", () => {
  const lifestealActor = actor([], { healing: 50 });
  const originalFromUuidSync = foundry.utils.fromUuidSync;
  foundry.utils.fromUuidSync = () => lifestealActor;

  try {
    const options = {
      value: -10,
      _nasReactiveEffect: true,
      _nasReactiveAttackerUuid: lifestealActor.uuid,
    };
    assert.equal(applyHealingConditions(lifestealActor, options), true);
    assert.equal(options.value, -15);
  } finally {
    foundry.utils.fromUuidSync = originalFromUuidSync;
  }
});

run("NAS lifesteal applies modifiers before haemorrhaged and decaying", () => {
  for (const [condition, expectedValue] of [
    ["haemorrhaged", 0],
    ["decaying", 30],
  ]) {
    const lifestealActor = actor(
      [condition],
      { outgoingHealing: 100, healing: 50 },
    );
    const originalFromUuidSync = foundry.utils.fromUuidSync;
    foundry.utils.fromUuidSync = () => lifestealActor;

    try {
      const options = {
        value: -10,
        ratio: 1,
        reduction: 0,
        _nasReactiveEffect: true,
        _nasReactiveAttackerUuid: lifestealActor.uuid,
      };
      applyHealingConditions(lifestealActor, options);
      assert.equal(options.value, expectedValue);
    } finally {
      foundry.utils.fromUuidSync = originalFromUuidSync;
    }
  }
});

run("prepared outgoing and incoming healing are not applied twice", () => {
  const options = {
    value: -30,
    ratio: 1,
    reduction: 0,
    _pf1PhmOutgoingPrepared: true,
    _pf1PhmPrepared: true,
  };
  applyHealingConditions(
    actor(
      ["maimed"],
      { outgoingHealing: 100, healing: 50 },
    ),
    options,
  );
  assert.equal(options.value, -15);
});

run("prepared NAS healing is not percentage-adjusted twice", () => {
  const options = {
    nasHealing: true,
    value: -15,
    ratio: 1,
    reduction: 0,
    _pf1PhmPrepared: true,
  };
  applyHealingConditions(
    actor(["maimed"], { healingIncrease: 50 }),
    options,
  );
  assert.equal(options.value, -7);
});

run("legacy Oloringal damage output is corrected from actor status", () => {
  const options = {
    nasHealing: true,
    value: 10,
    ratio: 1,
    reduction: 0,
    _oloringalHealingConditionResolved: true,
    _oloringalOriginalHealingAmount: 10,
    oloringalHealingCondition: "decaying",
  };
  applyHealingConditions(actor(["maimed"]), options);
  assert.equal(options.value, -5);
  assert.equal(options.pf1PhmHealingCondition, "maimed");
});

run("registers only the PF1 healing hook", () => {
  assert.equal(registerHealingConditions(), true);
  assert.deepEqual(
    hookRegistrations.map(({ hook }) => hook),
    ["pf1ApplyDamage"],
  );
  assert.equal(hookRegistrations[0].callback, applyHealingConditions);
});

assert.ok(
  emittedHooks.some(([hook]) => hook === "pf1PhmHealingCondition"),
);
console.log("All PF1 PHM healing condition tests passed.");
