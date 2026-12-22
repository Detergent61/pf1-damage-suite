import assert from "node:assert/strict";

const registrations = [];
const adjustmentHooks = [];
const hookRegistrations = [];
const actorsByUuid = new Map();

function resolvePath(data, path) {
  return path.split(".").reduce((value, key) => value?.[key], data);
}

function buff(name, modifiers, rollData = {}) {
  return {
    id: name,
    uuid: `Actor.test.Item.${name}`,
    name,
    type: "buff",
    isActive: true,
    getFlag: () => modifiers,
    getRollData: () => rollData,
  };
}

function actor(name, modifiers = {}, rollData = {}) {
  const result = {
    id: name,
    uuid: `Actor.${name}`,
    documentName: "Actor",
    name,
    items: [buff(`${name}-buff`, modifiers, rollData)],
    getRollData: () => rollData,
  };
  actorsByUuid.set(result.uuid, result);
  return result;
}

function sourceItem(name, owner, modifiers = {}, rollData = {}) {
  const result = {
    actor: owner,
    documentName: "Item",
    getFlag: (moduleId, flag) =>
      moduleId === "pf1-phm" && flag === "modifiers"
        ? modifiers
        : undefined,
    getRollData: () => rollData,
    id: name,
    name,
    type: "attack",
    uuid: `${owner?.uuid ?? "Actor.none"}.Item.${name}`,
  };
  actorsByUuid.set(result.uuid, result);
  return result;
}

function damagePart(total, types) {
  return {
    damageType: {
      toObject: () => ({ types }),
    },
    total,
  };
}

class DamagePartModel {
  constructor(data = {}) {
    this.types = new Set(data.types ?? ["untyped"]);
    this.value = Number(data.value) || 0;
  }

  toObject() {
    return {
      types: [...this.types],
      value: this.value,
    };
  }
}

class FakeApplyDamage {
  constructor(options) {
    this.options = FakeApplyDamage.freezeOptions
      ? Object.freeze({ ...options })
      : options;
    this.isHealing = options.value < 0;
    this.value = Math.abs(options.value);
    this.instances = options.instances ?? [];
    this.targets = new Map();
    this._prepareTargets();
  }

  _prepareTargets() {
    for (const targetActor of this.options.targets ?? []) {
      const target = {
        uuid: targetActor.uuid,
        actor: targetActor,
        ratio: this.options.ratio ?? 1,
        resistance: targetActor.resistance ?? 0,
        reduction: { total: 0 },
      };
      this.targets.set(target.uuid, target);
      this._refreshTarget(target.uuid);
    }
  }

  _refreshTarget(targetId) {
    this.baseRefreshCount = (this.baseRefreshCount ?? 0) + 1;
    const target = this.targets.get(targetId);
    const total = this.instances.reduce(
      (sum, instance) => sum + (Number(instance.value) || 0),
      0,
    );
    target.rawValue = Math.floor(total * target.ratio);
    target.reduction.total = Math.min(target.rawValue, target.resistance);
    target.value = target.rawValue - target.reduction.total;
    target.instances = this.instances.map((instance) => ({
      value: instance.value,
      types: instance.types,
    }));
  }

  _getTargetDamageOptions(target) {
    const options = {
      ratio: target.ratio,
      reduction: target.reduction.total,
      instances: target.instances,
    };
    if (this.options?._pf1phpNasResolved === true) {
      options._pf1phpNasResolved = true;
    }
    if (this.options?._pf1phpDeferredApplyRatio != null) {
      options._pf1phpDeferredApplyRatio = this.options._pf1phpDeferredApplyRatio;
    }
    return options;
  }
}

FakeApplyDamage.freezeOptions = false;

globalThis.game = {
  modules: new Map([
    ["nevelas-automation-suite", { active: true }],
  ]),
  settings: {
    get: (moduleId, key) =>
      moduleId === "nevelas-automation-suite" &&
      key === "enableDamageAutomation",
  },
  user: {
    targets: [],
  },
};

globalThis.canvas = {
  tokens: {
    controlled: [],
  },
};

globalThis.foundry = {
  utils: {
    getRoute: (path) => `/${path}`,
    fromUuidSync: (uuid) => actorsByUuid.get(uuid),
  },
};

globalThis.Hooks = {
  on: (hook, callback) => hookRegistrations.push({ hook, callback }),
  callAll: (hook, targetActor, adjustment, options) => {
    adjustmentHooks.push({ hook, targetActor, adjustment, options });
  },
};

globalThis.libWrapper = {
  MIXED: "MIXED",
  WRAPPER: "WRAPPER",
  register: (moduleId, target, callback, type) => {
    registrations.push({ moduleId, target, callback, type });
  },
};

globalThis.pf1 = {
  applications: {
    ApplyDamage: FakeApplyDamage,
  },
  documents: {
    ActorPF: class ActorPF {
      static async applyDamage(value, options) {
        return { options, value };
      }
    },
    actor: {
      ActorPF: class ActorPF {
        static async applyDamage(value, options) {
          return { options, value };
        }
      },
    },
  },
  models: {
    action: {
      DamagePartModel,
    },
  },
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
  utils: {
    internal: {
      getSkipDialog: () => false,
    },
  },
};

const {
  applyNasClusteredShotsDamage,
  applyFinalHealthModifiers,
  buildNasChatApplyData,
  bindNasDamageButtons,
  patchApplyDamageApplication,
  prepareOutgoingDamageInput,
  prepareOutgoingHealingInput,
  prepareItemSpecificHealthInput,
  prepareNasHealthInput,
  registerNasHealthModifier,
  resolveSourceActorFromOptions,
  resolveSourceItemFromOptions,
} = await import("../../scripts/phm/nas-integration.js");

function run(name, test) {
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

async function runAsync(name, test) {
  try {
    await test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

run("defers typed NAS damage modifiers until final application", () => {
  const targetActor = actor("damage-target", { damageIncrease: 50 });
  const instances = [
    new DamagePartModel({ value: 6, types: ["fire"] }),
    new DamagePartModel({ value: 4, types: ["slashing"] }),
  ];
  const hookCount = adjustmentHooks.length;
  const prepared = prepareNasHealthInput(targetActor, 10, { instances });

  assert.equal(prepared.value, 10);
  assert.deepEqual(instances.map((instance) => instance.value), [6, 4]);
  assert.equal(prepared.options._pf1PhmPrepared, undefined);
  assert.equal(adjustmentHooks.length, hookCount);
});

run("prepares NAS healing with signed PF1 rounding", () => {
  const targetActor = actor("healing-target", { healingIncrease: 50 });
  const prepared = prepareNasHealthInput(targetActor, -9, {
    isHealing: true,
  });

  assert.equal(prepared.value, -14);
  assert.equal(prepared.options._pf1PhmAdjustment.originalValue, -9);
});

run("patches ApplyDamage after sibling constructor work and finalizes after resistance", () => {
  class PhpApplyDamage extends FakeApplyDamage {
    constructor(options) {
      super(options);
      if (options._phpAdd !== true) return;
      this._pf1phpBaseEntries = [];
      this.value += 10;
      this.instances[0].value += 10;
      this._refreshTarget(this.targets.keys().next().value);
    }
  }
  Object.defineProperty(PhpApplyDamage, "_pf1phpCtorPatched", {
    value: true,
  });

  pf1.applications.ApplyDamage = PhpApplyDamage;
  const targetActor = actor("php-target", { damageIncrease: 50 });
  const sourceActor = actor(
    "php-source",
    { outgoingDamage: "@abilities.str.mod * 25" },
    { abilities: { str: { mod: 4 } } },
  );
  targetActor.resistance = 10;

  assert.equal(patchApplyDamageApplication(), true);
  const app = new pf1.applications.ApplyDamage({
    value: 10,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 10, types: ["fire"] })],
    item: { actor: sourceActor },
    _phpAdd: true,
  });
  const target = app.targets.get(targetActor.uuid);
  const options = app._getTargetDamageOptions(target);

  assert.equal(app.value, 20);
  assert.equal(app.instances[0].value, 20);
  assert.equal(target.rawValue, 20);
  assert.equal(target.value, 10);
  assert.equal(app.baseRefreshCount, 2);
  assert.equal(options.ratio, 1.5);
  assert.equal(options.reduction, 0);
  assert.equal(options._pf1PhmFinalBaseValue, 10);
  assert.equal(options._pf1PhmOutgoingAdjustment.adjustedValue, 20);
  assert.equal(options._pf1PhmAdjustment.adjustedValue, 30);
});

run("evaluates each final-stage modifier only once", () => {
  const originalSafeRollSync = pf1.dice.RollPF.safeRollSync;
  let rollCalls = 0;
  pf1.dice.RollPF.safeRollSync = (...args) => {
    rollCalls += 1;
    return originalSafeRollSync(...args);
  };

  try {
    const sourceActor = actor(
      "constructor-source",
      { outgoingDamage: "@value * 10" },
      { value: 5 },
    );
    const targetActor = actor(
      "constructor-target",
      { damage: "@value * 10" },
      { value: 5 },
    );
    const app = new pf1.applications.ApplyDamage({
      value: 10,
      targets: [targetActor],
      instances: [new DamagePartModel({ value: 10, types: ["fire"] })],
      item: { actor: sourceActor },
    });
    const target = app.targets.get(targetActor.uuid);

    assert.equal(rollCalls, 0);
    assert.equal(app.baseRefreshCount, 1);
    assert.equal(app.value, 10);
    const options = app._getTargetDamageOptions(target);
    assert.equal(rollCalls, 2);
    assert.equal(options.ratio, 2.2);
    assert.equal(options.reduction, 0);
    assert.equal(options._pf1PhmOutgoingAdjustment.adjustedValue, 15);
    assert.equal(options._pf1PhmAdjustment.adjustedValue, 22);
  } finally {
    pf1.dice.RollPF.safeRollSync = originalSafeRollSync;
  }
});

run("does not refresh a no-op application after PF1 construction", () => {
  const app = new pf1.applications.ApplyDamage({
    value: 10,
    targets: [actor("no-op-target")],
    instances: [new DamagePartModel({ value: 10, types: ["fire"] })],
  });

  assert.equal(app.baseRefreshCount, 1);
  assert.equal(app.value, 10);
});

run("does not mutate Foundry application options", () => {
  const CurrentApplyDamage = pf1.applications.ApplyDamage;
  const sourceActor = actor("frozen-source", { outgoingDamage: 100 });
  const targetActor = actor("frozen-target", { damage: 50 });

  FakeApplyDamage.freezeOptions = true;
  try {
    const app = new CurrentApplyDamage({
      value: 10,
      targets: [targetActor],
      instances: [new DamagePartModel({ value: 10, types: ["fire"] })],
      item: { actor: sourceActor },
    });
    const options = app._getTargetDamageOptions(app.targets.get(targetActor.uuid));
    assert.equal(app.value, 10);
    assert.equal(app.targets.get(targetActor.uuid).rawValue, 10);
    assert.equal(options.ratio, 3);
    assert.equal(options.reduction, 0);
  } finally {
    FakeApplyDamage.freezeOptions = false;
  }
});

run("applies item, outgoing, then incoming damage after target defenses", () => {
  const sourceActor = actor("ordered-source", { outgoingDamage: 100 });
  const item = sourceItem(
    "ordered-item",
    sourceActor,
    { itemDamage: 50 },
  );
  const targetActor = actor("ordered-target", { damage: 50 });
  const app = new pf1.applications.ApplyDamage({
    value: 10,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 10, types: ["fire"] })],
    item,
  });
  const target = app.targets.get(targetActor.uuid);
  const options = app._getTargetDamageOptions(target);

  assert.equal(app.value, 10);
  assert.equal(app.instances[0].value, 10);
  assert.equal(target.rawValue, 10);
  assert.equal(options._pf1PhmItemAdjustment.adjustedValue, 15);
  assert.equal(options._pf1PhmOutgoingAdjustment.originalValue, 15);
  assert.equal(options._pf1PhmOutgoingAdjustment.adjustedValue, 30);
  assert.equal(options._pf1PhmAdjustment.originalValue, 30);
  assert.equal(options._pf1PhmAdjustment.adjustedValue, 45);
  assert.equal(options.ratio, 4.5);
  assert.equal(options.reduction, 0);
});

run("defers item-specific damage without an outgoing source actor", () => {
  const item = sourceItem(
    "item-only-damage",
    null,
    { itemDamage: 50 },
  );
  const instances = [
    new DamagePartModel({ value: 6, types: ["fire"] }),
    new DamagePartModel({ value: 4, types: ["slashing"] }),
  ];
  const prepared = prepareOutgoingDamageInput(null, 10, {
    _pf1PhmSourceItem: item,
    instances,
  });

  assert.equal(prepared.value, 10);
  assert.deepEqual(instances.map((instance) => instance.value), [6, 4]);
  assert.equal(prepared.options._pf1PhmItemPrepared, undefined);
  assert.equal(prepared.options._pf1PhmFinalSourceItemUuid, item.uuid);
  assert.equal(prepared.options._pf1PhmOutgoingPrepared, undefined);
  assert.equal(prepared.itemAdjustment, null);
});

run("defers item-specific damage from an unequipped physical item", () => {
  const item = sourceItem(
    "unequipped-item-damage",
    null,
    { itemDamage: 50 },
  );
  item.isPhysical = true;
  item.isActive = false;
  item.system = {
    equipped: false,
    isPhysical: true,
  };
  const instances = [
    new DamagePartModel({ value: 10, types: ["fire"] }),
  ];
  const prepared = prepareOutgoingDamageInput(null, 10, {
    _pf1PhmSourceItem: item,
    instances,
  });

  assert.equal(prepared.value, 10);
  assert.equal(instances[0].value, 10);
  assert.equal(prepared.options._pf1PhmFinalSourceItemUuid, item.uuid);
  assert.equal(prepared.itemAdjustment, null);
});

run("defers outgoing typed damage from the source actor", () => {
  const sourceActor = actor(
    "chat-source",
    { outgoingDamage: "@abilities.str.mod * 25" },
    { abilities: { str: { mod: 4 } } },
  );
  const instances = [
    new DamagePartModel({ value: 6, types: ["fire"] }),
    new DamagePartModel({ value: 4, types: ["slashing"] }),
  ];
  const prepared = prepareOutgoingDamageInput(sourceActor, 10, { instances });

  assert.equal(prepared.value, 10);
  assert.deepEqual(instances.map((instance) => instance.value), [6, 4]);
  assert.equal(prepared.options._pf1PhmOutgoingPrepared, undefined);
  assert.equal(prepared.options._pf1PhmFinalSourceActorUuid, sourceActor.uuid);
});

run("prepares outgoing healing from the source actor", () => {
  const sourceActor = actor(
    "healing-source",
    { outgoingHealing: "@abilities.wis.mod * 20" },
    { abilities: { wis: { mod: 5 } } },
  );
  const prepared = prepareOutgoingHealingInput(sourceActor, -10, {
    isHealing: true,
  });

  assert.equal(prepared.value, -20);
  assert.equal(prepared.options._pf1PhmOutgoingPrepared, true);
  assert.equal(
    adjustmentHooks.at(-1).hook,
    "pf1PhmPreDefenseOutgoingHealingAdjustment",
  );
});

run("prepares item-specific and outgoing healing in order", () => {
  const sourceActor = actor("item-healing-source", {
    outgoingHealing: 100,
  });
  const item = sourceItem(
    "item-healing",
    sourceActor,
    { itemHealing: 50 },
  );
  const prepared = prepareOutgoingHealingInput(sourceActor, -10, {
    _pf1PhmSourceItem: item,
    isHealing: true,
  });

  assert.equal(prepared.itemAdjustment.adjustedValue, -15);
  assert.equal(prepared.adjustment.originalValue, -15);
  assert.equal(prepared.value, -30);
});

run("does not apply a deferred item-specific damage modifier early", () => {
  const item = sourceItem("prepared-item", null, { itemDamage: 100 });
  const first = prepareItemSpecificHealthInput(10, {
    _pf1PhmSourceItem: item,
  });
  const second = prepareItemSpecificHealthInput(
    first.value,
    first.options,
  );

  assert.equal(first.value, 10);
  assert.equal(second.value, 10);
  assert.equal(second.adjustment, null);
  assert.equal(second.options._pf1PhmFinalSourceItemUuid, item.uuid);
});

run("resolves the NAS lifesteal source actor UUID", () => {
  const sourceActor = actor("lifesteal-source");
  assert.equal(
    resolveSourceActorFromOptions({
      _nasReactiveAttackerUuid: sourceActor.uuid,
    }),
    sourceActor,
  );
});

run("applies incoming modifiers to On-Struck retaliation without the attacker's outgoing bonus", () => {
  const attacker = actor("retaliation-target", { outgoingDamage: 100, damage: -60 });
  const options = {
    value: 20,
    instances: [new DamagePartModel({ value: 20, types: ["fire"] })],
    _nasReactiveEffect: true,
    _nasReactiveSource: "onStruck",
    _nasReactiveAttackerUuid: attacker.uuid,
  };

  assert.equal(resolveSourceActorFromOptions(options), null);
  assert.equal(applyFinalHealthModifiers(attacker, options), true);
  assert.equal(options.value, 8);
  assert.equal(options._pf1PhmOutgoingPrepared, undefined);
  assert.equal(applyFinalHealthModifiers(attacker, options), false);
  assert.equal(options.value, 8);
});

run("retains outgoing modifiers for NAS On-Hit effects", () => {
  const attacker = actor("on-hit-source", { outgoingDamage: 100 });
  const target = actor("on-hit-target", { damage: -60 });
  const options = {
    value: 20,
    _nasReactiveEffect: true,
    _nasReactiveSource: "onHit",
    _nasReactiveAttackerUuid: attacker.uuid,
  };

  assert.equal(resolveSourceActorFromOptions(options), attacker);
  assert.equal(applyFinalHealthModifiers(target, options), true);
  assert.equal(options.value, 16);
});

run("hands finalized damage to NAS 3 absorption with defenses already consumed", () => {
  const previousApplyDamage = pf1.applications.ApplyDamage;
  class Nas3ApplyDamage extends FakeApplyDamage {
    _getTargetDamageOptions(target) {
      return {
        ...super._getTargetDamageOptions(target),
        _nasDamageDialog: true,
        _nasAbsorptionDefenses: {
          actorUuid: target.actor.uuid,
          instances: [{ value: this.value, types: ["slashing"] }],
          ratio: target.ratio,
          dr: [{ value: target.resistance, active: true, typeIds: ["dr/-"] }],
          er: [],
          di: [],
          hardness: 0,
          manual: 0,
          general: 0,
        },
      };
    }
  }

  pf1.applications.ApplyDamage = Nas3ApplyDamage;
  patchApplyDamageApplication();
  try {
    const targetActor = actor("nas3-dr-target", { damage: -50 });
    targetActor.resistance = 10;
    const app = new pf1.applications.ApplyDamage({
      value: 30,
      targets: [targetActor],
      instances: [new DamagePartModel({ value: 30, types: ["slashing"] })],
    });
    const target = app.targets.get(targetActor.uuid);
    target.instances[0].total = target.value;
    const options = app._getTargetDamageOptions(target);
    const context = options._nasAbsorptionDefenses;

    // NAS 3 rebuilds ordinary defenses even when the absorption buff is inactive.
    const incoming = Math.floor(app.value * options.ratio);
    const dr = Math.max(0, ...context.dr.map((entry) => entry.value));
    assert.equal(Math.max(0, incoming - dr), 10);
    assert.equal(options._nasAbsorptionApplied, undefined);
    assert.deepEqual(context.instances.map((instance) => instance.value), [10]);
    assert.equal(context.ratio, 1);
    assert.equal(options._nasDamageReductionNormalized, true);

    // An active pool can still spend five points against the finalized ten.
    assert.equal(Math.max(0, incoming - 5 - dr), 5);
    assert.equal(target.value, 20);
    assert.equal(app.instances[0].value, 30);
  } finally {
    pf1.applications.ApplyDamage = previousApplyDamage;
  }
});

run("resolves source items only from proven item option paths", () => {
  const item = sourceItem("resolved-item", null);
  assert.equal(resolveSourceItemFromOptions({ item }), item);
  assert.equal(resolveSourceItemFromOptions({ action: { item } }), item);
  assert.equal(
    resolveSourceItemFromOptions({ message: { itemSource: item } }),
    item,
  );
  assert.equal(resolveSourceItemFromOptions({ item: { actor: {} } }), null);
});

run("applies deferred damage modifiers after PF1 reduction", () => {
  const sourceActor = actor("final-source", { outgoingDamage: 100 });
  const item = sourceItem("final-item", sourceActor, { itemDamage: 50 });
  const targetActor = actor("final-target", { damage: -50 });
  const instances = [
    new DamagePartModel({ value: 19, types: ["piercing"] }),
    new DamagePartModel({ value: 4, types: ["divine"] }),
  ];
  const prepared = prepareOutgoingDamageInput(sourceActor, 23, {
    _pf1PhmSourceItem: item,
    instances,
  });
  const { _pf1PhmSourceItem: _sourceItem, ...options } = prepared.options;
  options.value = prepared.value;
  options.reduction = 10;

  assert.equal(applyFinalHealthModifiers(targetActor, options), true);
  assert.equal(options.value, 19);
  assert.equal(options.ratio, 1);
  assert.equal(options.reduction, 0);
  assert.deepEqual(
    options.instances.map((instance) => instance.value),
    [16, 3],
  );
  assert.equal(options._pf1PhmFinalPrepared, true);
  assert.equal(options._pf1PhmItemAdjustment.adjustedValue, 19);
  assert.equal(options._pf1PhmOutgoingAdjustment.adjustedValue, 38);
  assert.equal(options._pf1PhmAdjustment.adjustedValue, 19);
});

run("applies outgoing damage once before target-specific incoming damage", () => {
  const sourceActor = actor("multi-source", { outgoingDamage: 100 });
  const vulnerableTarget = actor("multi-vulnerable", { damage: 50 });
  const resistantTarget = actor("multi-resistant", { damage: -50 });
  const app = new pf1.applications.ApplyDamage({
    value: 10,
    targets: [vulnerableTarget, resistantTarget],
    instances: [new DamagePartModel({ value: 10, types: ["fire"] })],
    item: { actor: sourceActor },
  });
  const vulnerable = app.targets.get(vulnerableTarget.uuid);
  const resistant = app.targets.get(resistantTarget.uuid);

  assert.equal(app.value, 10);
  assert.equal(vulnerable.rawValue, 10);
  assert.equal(resistant.rawValue, 10);
  assert.equal(app._getTargetDamageOptions(vulnerable).ratio, 3);
  assert.equal(app._getTargetDamageOptions(vulnerable).reduction, 0);
  assert.equal(app._getTargetDamageOptions(resistant).ratio, 1);
  assert.equal(app._getTargetDamageOptions(resistant).reduction, 0);
});

run("keeps NAS half damage ratio with final PHM damage modifiers", () => {
  const targetActor = actor("nas-half-target", { damage: -50 });
  const app = new pf1.applications.ApplyDamage({
    value: 20,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 20, types: ["fire"] })],
  });
  const target = app.targets.get(targetActor.uuid);
  target.ratio = 0.5;
  target.instances[0].total = 20;
  const options = app._getTargetDamageOptions(target);
  const appliedValue = Math.max(
    0,
    Math.floor(app.value * options.ratio) - options.reduction,
  );

  assert.equal(options._pf1PhmFinalBaseValue, 20);
  assert.equal(options.ratio, 0.25);
  assert.equal(options.reduction, 0);
  assert.equal(appliedValue, 5);
});

run("does not double half NAS damage when DR was already applied to half damage", () => {
  const targetActor = actor("nas-half-dr-target", { damage: -50 });
  const app = new pf1.applications.ApplyDamage({
    value: 20,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 20, types: ["fire"] })],
  });
  const target = app.targets.get(targetActor.uuid);
  target.ratio = 0.5;
  target.reduction.total = 5;
  target.value = 5;
  target.instances[0].total = 5;

  const options = app._getTargetDamageOptions(target);
  const appliedValue = Math.max(
    0,
    Math.floor(app.value * options.ratio) - options.reduction,
  );

  assert.equal(options._pf1PhmFinalBaseValue, 5);
  assert.equal(options.ratio, 0.1);
  assert.equal(options.reduction, 0);
  assert.equal(appliedValue, 2);
});

run("keeps NAS half damage ratio when DR leaves a reduced full-damage total", () => {
  const targetActor = actor("nas-half-stale-dr-target", { damage: -50 });
  const app = new pf1.applications.ApplyDamage({
    value: 20,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 20, types: ["fire"] })],
  });
  const target = app.targets.get(targetActor.uuid);
  target.ratio = 0.5;
  target.reduction.total = 5;
  target.value = 15;
  target.instances[0].total = 15;

  const options = app._getTargetDamageOptions(target);
  const appliedValue = Math.max(
    0,
    Math.floor(app.value * options.ratio) - options.reduction,
  );

  assert.equal(options._pf1PhmFinalBaseValue, 15);
  assert.equal(options.ratio, 0.175);
  assert.equal(options.reduction, 0);
  assert.equal(appliedValue, 3);
});

run("applies deferred PHP half ratio after final PHM and full resistance", () => {
  const targetActor = actor("php-half-fire-target", { damageIncrease: 100 });
  targetActor.resistance = 5;
  const app = new pf1.applications.ApplyDamage({
    value: 100,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 100, types: ["fire"] })],
    _pf1phpNasResolved: true,
    _pf1phpDeferredApplyRatio: 0.5,
  });
  const target = app.targets.get(targetActor.uuid);
  const options = app._getTargetDamageOptions(target);
  const appliedValue = Math.max(
    0,
    Math.floor(app.value * options.ratio) - options.reduction,
  );

  assert.equal(target.value, 95);
  assert.equal(options._pf1PhmFinalBaseValue, 95);
  assert.equal(options.ratio, 0.95);
  assert.equal(options.reduction, 0);
  assert.equal(appliedValue, 95);
});

run("keeps deferred PHP half ratio on unmodified resisted damage", () => {
  const targetActor = actor("php-half-fire-no-phm-target");
  targetActor.resistance = 5;
  const app = new pf1.applications.ApplyDamage({
    value: 100,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 100, types: ["fire"] })],
    _pf1phpNasResolved: true,
    _pf1phpDeferredApplyRatio: 0.5,
  });
  const target = app.targets.get(targetActor.uuid);
  const options = app._getTargetDamageOptions(target);
  const appliedValue = Math.max(
    0,
    Math.floor(app.value * options.ratio) - options.reduction,
  );

  assert.equal(target.value, 95);
  assert.equal(options._pf1PhmFinalBaseValue, 95);
  assert.equal(options.ratio, 0.5);
  assert.equal(options.reduction, 5);
  assert.equal(appliedValue, 45);
});

run("applies outgoing healing before target-specific incoming healing", () => {
  const sourceActor = actor("healer", { outgoingHealing: 100 });
  const targetActor = actor("healing-recipient", { healing: 50 });
  const app = new pf1.applications.ApplyDamage({
    value: -10,
    isHealing: true,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 10 })],
    item: { actor: sourceActor },
  });
  const target = app.targets.get(targetActor.uuid);
  const options = app._getTargetDamageOptions(target);

  assert.equal(app.value, 10);
  assert.equal(app.instances[0].value, 10);
  assert.equal(target.rawValue, 10);
  assert.equal(options.ratio, 3);
  assert.equal(options.reduction, 0);
  assert.equal(options._pf1PhmOutgoingPrepared, true);
  assert.equal(options._pf1PhmPrepared, true);
});

run("rebuilds raw PF1 chat damage for final item and outgoing modifiers", () => {
  const sourceActor = actor(
    "message-source",
    { outgoingDamage: "@abilities.str.mod * 25" },
    { abilities: { str: { mod: 4 } } },
  );
  const item = sourceItem(
    "message-item",
    sourceActor,
    { itemDamage: 50 },
  );
  const button = {
    classList: {
      contains: () => false,
    },
    dataset: {
      action: "applyDamage",
      type: "normal",
      value: "10",
    },
    closest: (selector) =>
      selector === "[data-index]" ? { dataset: { index: "0" } } : null,
  };
  const data = buildNasChatApplyData(
    {
      actionSource: null,
      itemSource: item,
      system: {
        config: {},
      },
      systemRolls: {
        attacks: [{
          damage: [
            damagePart(6, ["fire"]),
            damagePart(4, ["slashing"]),
          ],
        }],
      },
      uuid: "ChatMessage.test",
    },
    { currentTarget: button },
  );

  assert.equal(data.value, 10);
  assert.deepEqual(
    data.options.instances.map((instance) => instance.value),
    [6, 4],
  );
  assert.equal(data.options.item, item);
  assert.equal(data.options._pf1PhmItemPrepared, undefined);
  assert.equal(data.options._pf1PhmOutgoingPrepared, undefined);
});

await runAsync("routes NAS Clustered Shots through final PHM target options", async () => {
  const sourceActor = actor("cluster-source", { outgoingDamage: 100 });
  const item = sourceItem(
    "cluster-item",
    sourceActor,
    { itemDamage: 50 },
  );
  const targetActor = actor("cluster-target", { damage: 50 });
  const apiCalls = [];
  const api = {
    applyNasHeadlessDamage: async (value, options) => {
      apiCalls.push({ options, value });
      const app = new pf1.applications.ApplyDamage({ ...options, value });
      const target = app.targets.get(targetActor.uuid);
      const targetOptions = app._getTargetDamageOptions(target);
      const appliedValue = Math.floor(value * targetOptions.ratio) -
        targetOptions.reduction;
      return { handled: true, result: `applied-${appliedValue}` };
    },
  };

  const result = await applyNasClusteredShotsDamage(
    () => {
      throw new Error("Clustered Shots should use NAS headless damage.");
    },
    null,
    10,
    {
      action: { actor: sourceActor, item },
      dialog: false,
      flags: {
        "nevelas-automation-suite": {
          clusteredShots: {
            criticalHits: [{
              criticalDamage: 0,
              index: "0",
              normalDamage: 10,
            }],
          },
        },
      },
      instances: [new DamagePartModel({ types: ["untyped"], value: 10 })],
      message: {
        flags: {},
        system: { config: {} },
        systemRolls: {
          attacks: [{
            damage: [
              damagePart(6, ["fire"]),
              damagePart(4, ["slashing"]),
            ],
          }],
        },
      },
      targets: [{ actor: targetActor }],
    },
    api,
  );

  assert.deepEqual(result, ["applied-45"]);
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].value, 10);
  assert.deepEqual(
    apiCalls[0].options.instances.map((instance) => instance.value),
    [6, 4],
  );
  assert.deepEqual(
    apiCalls[0].options.instances.map((instance) => [...instance.types]),
    [["fire"], ["slashing"]],
  );
  assert.equal(apiCalls[0].options._pf1PhmClusteredShotsPrepared, true);
  assert.equal(apiCalls[0].options._pf1PhmItemPrepared, undefined);
  assert.equal(apiCalls[0].options._pf1PhmOutgoingPrepared, undefined);
  assert.equal(apiCalls[0].options._pf1PhmPrepared, undefined);
});

await runAsync("applies Clustered Shots percentage reduction after DR", async () => {
  const targetActor = actor("cluster-dr-target", { damage: -50 });
  targetActor.resistance = 10;
  const apiCalls = [];
  const api = {
    applyNasHeadlessDamage: async (value, options) => {
      apiCalls.push({ options, value });
      const app = new pf1.applications.ApplyDamage({ ...options, value });
      const target = app.targets.get(targetActor.uuid);
      const targetOptions = app._getTargetDamageOptions(target);
      return {
        handled: true,
        result: Math.max(
          0,
          Math.floor(value * targetOptions.ratio) - targetOptions.reduction,
        ),
      };
    },
  };

  const result = await applyNasClusteredShotsDamage(
    () => {
      throw new Error("Clustered Shots should use NAS headless damage.");
    },
    null,
    23,
    {
      dialog: false,
      flags: {
        "nevelas-automation-suite": {
          clusteredShots: {
            criticalHits: [{
              criticalDamage: 0,
              index: "0",
              normalDamage: 23,
            }],
          },
        },
      },
      instances: [new DamagePartModel({ types: ["untyped"], value: 23 })],
      message: {
        flags: {},
        system: { config: {} },
        systemRolls: {
          attacks: [{
            damage: [
              damagePart(19, ["piercing"]),
              damagePart(4, ["divine"]),
            ],
          }],
        },
      },
      targets: [{ actor: targetActor }],
    },
    api,
  );

  assert.deepEqual(result, [6]);
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].value, 23);
  assert.deepEqual(
    apiCalls[0].options.instances.map((instance) => instance.value),
    [19, 4],
  );
  assert.deepEqual(
    apiCalls[0].options.instances.map((instance) => [...instance.types]),
    [["piercing"], ["divine"]],
  );
  assert.equal(apiCalls[0].options._pf1PhmPrepared, undefined);
  assert.equal(apiCalls[0].options._pf1PhmClusteredShotsPrepared, true);
});

run("does not double-apply inputs already prepared before NAS", () => {
  const targetActor = actor("prepared-target", { damageIncrease: 50 });
  const app = new pf1.applications.ApplyDamage({
    value: 15,
    targets: [targetActor],
    instances: [new DamagePartModel({ value: 15 })],
    _pf1PhmPrepared: true,
  });

  assert.equal(app.value, 15);
  assert.equal(app.instances[0].value, 15);
  assert.equal(
    app._getTargetDamageOptions(app.targets.get(targetActor.uuid))._pf1PhmPrepared,
    true,
  );
});

run("delegates PF1-PHP chat cards to the PHP NAS integration", () => {
  const button = {
    dataset: {
      action: "applyDamage",
      value: "10",
    },
  };
  const data = buildNasChatApplyData(
    {
      flags: {
        "pf1-php": {
          phpData: {},
        },
      },
    },
    { currentTarget: button },
  );

  assert.equal(data, null);
});

run("registers deterministic NAS damage render hooks", () => {
  assert.equal(registerNasHealthModifier(), true);
  assert.deepEqual(
    registrations.map(({ moduleId, target, type }) => ({ moduleId, target, type })),
    [{
      moduleId: "pf1-damage-suite",
      target: "pf1.documents.ActorPF.applyDamage",
      type: "WRAPPER",
    }, {
      moduleId: "pf1-damage-suite",
      target: "pf1.documents.actor.ActorPF.applyDamage",
      type: "WRAPPER",
    }],
  );
  assert.deepEqual(
    hookRegistrations.map(({ hook }) => hook),
    ["pf1ApplyDamage", "renderChatMessagePF", "renderChatMessageHTML"],
  );
  assert.equal(hookRegistrations[0].callback, applyFinalHealthModifiers);
  assert.equal(hookRegistrations[1].callback, bindNasDamageButtons);
  assert.equal(hookRegistrations[2].callback, bindNasDamageButtons);
});

console.log("All PF1 PHM NAS integration tests passed.");
