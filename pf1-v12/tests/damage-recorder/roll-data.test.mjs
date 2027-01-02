import assert from "node:assert/strict";
import {
  clearAllRecords,
  recordDamageForActor,
  recordOutgoingDamageForTarget,
} from "../../scripts/damage-recorder/state.js";

function run(name, test) {
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

const onceCallbacks = {};
const onCallbacks = {};
globalThis.Hooks = {
  once: (hook, callback) => {
    onceCallbacks[hook] = callback;
  },
  on: (hook, callback) => {
    onCallbacks[hook] = callback;
  },
  callAll: () => {},
};
globalThis.game = {
  combats: [],
  modules: {
    get: () => ({ version: "test" }),
  },
  socket: {
    on: () => {},
    emit: () => {},
  },
  user: { id: "user-a" },
};
globalThis.libWrapper = {
  WRAPPER: "WRAPPER",
  register: () => true,
};

await import(`../../scripts/damage-recorder/index.js?rollDataTest=${Date.now()}`);
onceCallbacks.init();
onceCallbacks["pf1.ready"]();

run("exposes per-item recorded damage as roll data", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.roll",
    items: [],
  };
  const item = {
    id: "item-a",
    name: "Defy",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Defy" },
    getFlag: () => ({ enabled: true }),
  };
  actor.items.push(item);
  recordDamageForActor(actor, 11);

  const rollData = {};
  onCallbacks["pf1.rollData"](item, rollData);

  assert.equal(rollData.damage.record.defy, 11);
  assert.equal(rollData.damage.record.item, 11);
  assert.equal(rollData.damage.record.total, 11);
});

run("exposes per-item recorded damage for action roll data", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.actionRoll",
    items: [],
  };
  const item = {
    id: "item-b",
    name: "Defy Pain",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Defy Pain" },
    getFlag: () => ({ enabled: true }),
  };
  const action = { item };
  actor.items.push(item);
  recordDamageForActor(actor, 3);

  const rollData = {};
  onCallbacks["pf1.rollData"](action, rollData);

  assert.equal(rollData.damage.record.defyPain, 3);
  assert.equal(rollData.damage.record.item, 3);
  assert.equal(rollData.damage.record.total, 3);
});

run("exposes outgoing per-item recorded damage under outgoing roll data", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.outgoingRoll",
    items: [],
  };
  const target = {
    uuid: "Actor.outgoingRollTarget",
    items: [],
  };
  const item = {
    id: "item-outgoing",
    name: "Momentum",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Momentum" },
    getFlag: () => ({ outgoing: { enabled: true } }),
  };
  actor.items.push(item);
  recordOutgoingDamageForTarget(target, 13, {
    item: { documentName: "Item", actor },
  });

  const rollData = {};
  onCallbacks["pf1.rollData"](item, rollData);

  assert.equal(rollData.damage.record.total, 0);
  assert.equal(rollData.damage.record.item, undefined);
  assert.equal(rollData.damage.record.momentum, undefined);
  assert.equal(rollData.damage.record.outgoing.momentum, 13);
  assert.equal(rollData.damage.record.outgoing.item, 13);
  assert.equal(rollData.damage.record.outgoing.total, 13);
});

run("actor roll data keeps total without scanning item keys", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.total",
    documentName: "Actor",
    items: [],
  };
  const item = {
    id: "item-c",
    name: "Defy",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Defy" },
    getFlag: () => ({ enabled: true }),
  };
  actor.items.push(item);
  recordDamageForActor(actor, 5);

  const rollData = {};
  onCallbacks["pf1.rollData"](actor, rollData);

  assert.equal(rollData.damage.record.total, 5);
  assert.equal(rollData.damage.record.defy, undefined);
});

run("actor roll data keeps outgoing total without scanning item keys", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.outgoingTotal",
    documentName: "Actor",
    items: [],
  };
  const target = {
    uuid: "Actor.outgoingTotalTarget",
    items: [],
  };
  const item = {
    id: "item-outgoing-total",
    name: "Momentum",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Momentum" },
    getFlag: () => ({ outgoing: { enabled: true } }),
  };
  actor.items.push(item);
  recordOutgoingDamageForTarget(target, 4, {
    item: { documentName: "Item", actor },
  });

  const rollData = {};
  onCallbacks["pf1.rollData"](actor, rollData);

  assert.equal(rollData.damage.record.total, 0);
  assert.equal(rollData.damage.record.outgoing.total, 4);
  assert.equal(rollData.damage.record.outgoing.momentum, undefined);
});

run("unchecked items do not expose item-specific roll data keys", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.unchecked",
    items: [],
  };
  const enabled = {
    id: "item-enabled",
    name: "Defy",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Defy" },
    getFlag: () => ({ enabled: true }),
  };
  const unchecked = {
    id: "item-unchecked",
    name: "Other",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Other" },
    getFlag: () => ({ enabled: false }),
  };
  actor.items.push(enabled, unchecked);
  recordDamageForActor(actor, 6);

  const rollData = {};
  onCallbacks["pf1.rollData"](unchecked, rollData);

  assert.equal(rollData.damage.record.total, 6);
  assert.equal(rollData.damage.record.other, undefined);
  assert.equal(rollData.damage.record.item, undefined);
});

run("checked items expose zero-valued item roll data after reset", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.zero",
    items: [],
  };
  const item = {
    id: "item-zero",
    name: "Defy",
    actor,
    documentName: "Item",
    isActive: true,
    system: { tag: "Defy" },
    getFlag: () => ({ enabled: true }),
  };
  actor.items.push(item);

  const rollData = {};
  onCallbacks["pf1.rollData"](item, rollData);

  assert.equal(rollData.damage.record.defy, 0);
  assert.equal(rollData.damage.record.item, 0);
});

run("after-dot hook resets after Health Over Time combat state changes", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.afterDotHook",
    items: [],
  };
  const item = {
    id: "item-dot",
    actor,
    documentName: "Item",
    isActive: true,
    getFlag: () => ({ enabled: true, resets: ["afterDot"] }),
  };
  actor.items.push(item);
  recordDamageForActor(actor, 8);

  onCallbacks.updateActor(actor, {
    "flags.pf1-health-over-time.combatState": { id: "combat", round: 2 },
  });

  assert.equal(rollDataValue(item), 0);
});

run("after-dot hook also detects nested Health Over Time combat state changes", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.afterDotNestedHook",
    items: [],
  };
  const item = {
    id: "item-dot-nested",
    actor,
    documentName: "Item",
    isActive: true,
    getFlag: () => ({ enabled: true, resets: ["afterDot"] }),
  };
  actor.items.push(item);
  recordDamageForActor(actor, 8);

  onCallbacks.updateActor(actor, {
    flags: {
      "pf1-health-over-time": {
        combatState: { id: "combat", round: 3 },
      },
    },
  });

  assert.equal(rollDataValue(item), 0);
});

run("item update hook invalidates recorder cache only for recorder flag changes", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.selectiveItemInvalidation",
    items: [],
  };
  const config = { enabled: false };
  const item = {
    id: "item-selective-cache",
    actor,
    documentName: "Item",
    isActive: true,
    getFlag: () => config,
  };
  actor.items.push(item);

  recordDamageForActor(actor, 5);
  assert.equal(rollDataValue(item), undefined);

  config.enabled = true;
  onCallbacks.updateItem(item, { "system.quantity": 2 });
  recordDamageForActor(actor, 5);
  assert.equal(rollDataValue(item), undefined);

  onCallbacks.updateItem(item, { "flags.pf1-damage-recorder.config.enabled": true });
  recordDamageForActor(actor, 5);
  assert.equal(rollDataValue(item), 5);
});

run("actor rest hook resets rest-configured recorders", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.restHook",
    items: [],
  };
  const item = {
    id: "item-rest",
    actor,
    documentName: "Item",
    isActive: true,
    getFlag: () => ({ enabled: true, resets: ["rest"] }),
  };
  actor.items.push(item);
  recordDamageForActor(actor, 8);

  onCallbacks["pf1.rest"](actor, { hours: 8 }, {}, []);

  assert.equal(rollDataValue(item), 0);
});

run("deleting a recorder removes its damage from the actor totals", () => {
  clearAllRecords();
  const actor = { uuid: "Actor.deletedRecorder", items: [] };
  const recorder = (id) => ({
    id,
    actor,
    documentName: "Item",
    isActive: true,
    getFlag: () => ({ enabled: true, outgoing: { enabled: true } }),
  });
  const totals = () => {
    const rollData = {};
    onCallbacks["pf1.rollData"]({ ...actor, documentName: "Actor" }, rollData);
    const { incoming, outgoing } = rollData.damage.record;
    return [incoming.total, outgoing.total];
  };
  const removed = recorder("removed");
  actor.items.push(removed);
  recordDamageForActor(actor, 25);
  recordOutgoingDamageForTarget({ uuid: "Actor.target" }, 15, { sourceActor: actor });
  assert.deepEqual(totals(), [25, 15]);

  actor.items.pop();
  onCallbacks.deleteItem(removed);
  assert.deepEqual(totals(), [0, 0]);

  actor.items.push(recorder("added"));
  recordDamageForActor(actor, 10);
  assert.deepEqual(totals(), [10, 0]);
});

function rollDataValue(item) {
  const rollData = {};
  onCallbacks["pf1.rollData"](item, rollData);
  return rollData.damage.record.item;
}

delete globalThis.Hooks;
delete globalThis.game;
delete globalThis.libWrapper;
