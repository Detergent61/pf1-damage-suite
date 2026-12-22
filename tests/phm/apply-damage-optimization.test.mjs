import assert from "node:assert/strict";

import { clearModifierSourceCache } from "../../scripts/phm/modifiers.js";
import { patchApplyDamageApplication } from "../../scripts/phm/nas-integration.js";

function modifierItem(name, modifiers, owner = null) {
  return {
    actor: owner,
    documentName: "Item",
    getFlag: (moduleId, flag) =>
      moduleId === "pf1-phm" && flag === "modifiers"
        ? modifiers
        : undefined,
    getRollData: () => ({}),
    id: name,
    isActive: true,
    name,
    type: "buff",
    uuid: `${owner?.uuid ?? "Actor.none"}.Item.${name}`,
  };
}

function actor(name, modifiers = {}) {
  const result = {
    documentName: "Actor",
    id: name,
    items: [],
    name,
    uuid: `Actor.optimized-${name}`,
  };
  result.items.push(modifierItem(`${name}-modifier`, modifiers, result));
  return result;
}

class LifecycleApplyDamage {
  constructor(options) {
    this.options = options;
    this.isHealing = options.value < 0;
    this.value = Math.abs(options.value);
    this.instances = options.instances ?? [];
    this.targets = new Map();
    this._prepareTargets();
  }

  _prepareTargets() {
    for (const targetActor of this.options.targets ?? []) {
      const target = {
        actor: targetActor,
        ratio: this.options.ratio ?? 1,
        reduction: { total: 0 },
        uuid: targetActor.uuid,
      };
      this.targets.set(target.uuid, target);
      this._refreshTarget(target.uuid);
    }
  }

  _refreshTarget(targetId) {
    this.refreshCount = (this.refreshCount ?? 0) + 1;
    const target = this.targets.get(targetId);
    target.rawValue = this.instances.reduce(
      (sum, instance) => sum + (Number(instance.value) || 0),
      0,
    ) * target.ratio;
    target.value = target.rawValue;
    target.instances = this.instances.map((instance) => ({ ...instance }));
  }

  _getTargetDamageOptions(target) {
    return {
      instances: target.instances,
      ratio: target.ratio,
      reduction: target.reduction.total,
    };
  }
}

globalThis.pf1.applications.ApplyDamage = LifecycleApplyDamage;
clearModifierSourceCache();
assert.equal(patchApplyDamageApplication(), true);

const sourceActor = actor("source", { outgoingDamage: 100 });
const sourceItem = modifierItem(
  "source-item",
  { itemDamage: 50 },
  sourceActor,
);
const singleTarget = actor("single", { damage: 50 });
const single = new pf1.applications.ApplyDamage({
  instances: [{ types: new Set(["fire"]), value: 10 }],
  item: sourceItem,
  targets: [singleTarget],
  value: 10,
});

const singleOptions = single._getTargetDamageOptions(
  single.targets.get(singleTarget.uuid),
);
assert.equal(single.value, 10);
assert.equal(single.targets.get(singleTarget.uuid).rawValue, 10);
assert.equal(singleOptions.ratio, 4.5);
assert.equal(singleOptions.reduction, 0);
assert.equal(single.refreshCount, 1);
console.log("PASS keeps PHM finalization out of plain PF1's first single-target refresh");

const vulnerable = actor("vulnerable", { damage: 50 });
const resistant = actor("resistant", { damage: -50 });
const multi = new pf1.applications.ApplyDamage({
  instances: [{ types: new Set(["fire"]), value: 10 }],
  item: sourceItem,
  targets: [vulnerable, resistant],
  value: 10,
});

const vulnerableOptions = multi._getTargetDamageOptions(
  multi.targets.get(vulnerable.uuid),
);
const resistantOptions = multi._getTargetDamageOptions(
  multi.targets.get(resistant.uuid),
);
assert.equal(multi.value, 10);
assert.equal(multi.targets.get(vulnerable.uuid).rawValue, 10);
assert.equal(multi.targets.get(resistant.uuid).rawValue, 10);
assert.equal(vulnerableOptions.ratio, 4.5);
assert.equal(vulnerableOptions.reduction, 0);
assert.equal(resistantOptions.ratio, 1.5);
assert.equal(resistantOptions.reduction, 0);
assert.equal(multi.refreshCount, 2);
console.log("PASS resolves each plain PF1 target only once");
