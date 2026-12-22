import assert from "node:assert/strict";
import { SKIP_OUTGOING_RECORDING } from "../../scripts/damage-recorder/constants.js";
import {
  clearAllRecords,
  getItemRecordedDamage,
  getItemRecordedOutgoingDamage,
  invalidateActorRecordableCache,
  recordDamageForActor,
  recordOutgoingDamageForTarget,
  resetAfterDot,
  resetActionRecord,
  resetRest,
  resetTurnEnd,
  resetTurnStart,
} from "../../scripts/damage-recorder/state.js";
import { invalidateItemConfigCache } from "../../scripts/damage-recorder/config.js";

function run(name, test) {
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

function makeItem(id, actor, config, { active = true } = {}) {
  return {
    id,
    actor,
    isActive: active,
    getFlag: () => config,
  };
}

run("records damage only on active configured items", () => {
  clearAllRecords();
  const emitted = [];
  globalThis.game = {
    user: { id: "user-a" },
    socket: {
      emit: (...args) => emitted.push(args),
    },
  };

  const actor = {
    uuid: "Actor.abc",
    items: [],
  };
  const active = makeItem("active", actor, { enabled: true });
  const inactive = makeItem("inactive", actor, { enabled: true }, { active: false });
  const disabled = makeItem("disabled", actor, { enabled: false });
  actor.items.push(active, inactive, disabled);

  recordDamageForActor(actor, 7);

  assert.equal(getItemRecordedDamage(active), 7);
  assert.equal(getItemRecordedDamage(inactive), 0);
  assert.equal(getItemRecordedDamage(disabled), 0);
  assert.equal(emitted.length, 1);
  assert.deepEqual(emitted[0][1].changes, [{ itemId: "active", value: 7 }]);

  delete globalThis.game;
});

run("recordable item cache invalidation picks up config changes", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.cacheInvalidation",
    items: [],
  };
  const config = { enabled: false };
  const item = makeItem("recorder", actor, config);
  actor.items.push(item);

  recordDamageForActor(actor, 5);
  assert.equal(getItemRecordedDamage(item), 0);

  config.enabled = true;
  invalidateItemConfigCache(item);
  invalidateActorRecordableCache(actor);

  recordDamageForActor(actor, 5);
  assert.equal(getItemRecordedDamage(item), 5);
});

run("recordable item cache checks active state live", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.cacheActive",
    items: [],
  };
  const item = makeItem("recorder", actor, { enabled: true }, { active: false });
  actor.items.push(item);

  recordDamageForActor(actor, 5);
  assert.equal(getItemRecordedDamage(item), 0);

  item.isActive = true;
  recordDamageForActor(actor, 5);
  assert.equal(getItemRecordedDamage(item), 5);

  item.isActive = false;
  recordDamageForActor(actor, 5);
  assert.equal(getItemRecordedDamage(item), 5);
});

run("records outgoing damage only on active outgoing configured source items", () => {
  clearAllRecords();
  const emitted = [];
  globalThis.game = {
    user: { id: "user-a" },
    socket: {
      emit: (...args) => emitted.push(args),
    },
  };

  const sourceActor = {
    uuid: "Actor.source",
    items: [],
  };
  const targetActor = {
    uuid: "Actor.target",
    items: [],
  };
  const active = makeItem("active", sourceActor, { outgoing: { enabled: true } });
  const inactive = makeItem("inactive", sourceActor, { outgoing: { enabled: true } }, { active: false });
  const disabled = makeItem("disabled", sourceActor, { outgoing: { enabled: false } });
  sourceActor.items.push(active, inactive, disabled);

  recordOutgoingDamageForTarget(targetActor, 7, {
    item: { documentName: "Item", actor: sourceActor },
  });

  assert.equal(getItemRecordedDamage(active), 0);
  assert.equal(getItemRecordedOutgoingDamage(active), 7);
  assert.equal(getItemRecordedOutgoingDamage(inactive), 0);
  assert.equal(getItemRecordedOutgoingDamage(disabled), 0);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0][1].direction, "outgoing");
  assert.deepEqual(emitted[0][1].changes, [{ itemId: "active", value: 7 }]);

  delete globalThis.game;
});

run("accumulates damage and action reset clears matching tag", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.def",
    items: [],
  };
  const item = makeItem("painPool", actor, {
    enabled: true,
    resets: ["turnStart", "action"],
    actionTag: "releasePain",
  });
  actor.items.push(item);

  recordDamageForActor(actor, 4);
  recordDamageForActor(actor, 6);

  assert.equal(getItemRecordedDamage(item), 10);
  assert.equal(resetActionRecord({ item, action: { tag: "other" } }, { broadcast: false }), false);
  assert.equal(getItemRecordedDamage(item), 10);
  assert.equal(resetActionRecord({ item, action: { tag: "releasePain" } }, { broadcast: false }), true);
  assert.equal(getItemRecordedDamage(item), 0);
});

run("action reset can clear a recorder from another item action UUID", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.crossAction",
    items: [],
  };
  const recorder = makeItem("recorder", actor, {
    enabled: true,
    resets: ["action"],
    actionUuid: "Actor.crossAction.Item.trigger.Action.release",
  });
  const trigger = makeItem("trigger", actor, {
    enabled: false,
  });
  actor.items.push(recorder, trigger);

  recordDamageForActor(actor, 12);

  assert.equal(getItemRecordedDamage(recorder), 12);
  assert.equal(
    resetActionRecord({
      item: trigger,
      action: {
        uuid: "Actor.crossAction.Item.trigger.Action.release",
        item: trigger,
        actor,
      },
    }, { broadcast: false }),
    true,
  );
  assert.equal(getItemRecordedDamage(recorder), 0);
});

run("action reset can clear outgoing recorder configs", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.outgoingAction",
    items: [],
  };
  const recorder = makeItem("recorder", actor, {
    outgoing: {
      enabled: true,
      resets: ["action"],
      actionTag: "cashOut",
    },
  });
  const target = { uuid: "Actor.actionTarget", items: [] };
  actor.items.push(recorder);

  recordOutgoingDamageForTarget(target, 10, {
    action: { tag: "hit", actor, item: recorder },
  });

  assert.equal(getItemRecordedOutgoingDamage(recorder), 10);
  assert.equal(resetActionRecord({ item: recorder, action: { tag: "other" } }, { broadcast: false }), false);
  assert.equal(getItemRecordedOutgoingDamage(recorder), 10);
  assert.equal(resetActionRecord({ item: recorder, action: { tag: "cashOut" } }, { broadcast: false }), true);
  assert.equal(getItemRecordedOutgoingDamage(recorder), 0);
});

run("On-Struck retaliation does not credit outgoing damage to its recipient", () => {
  clearAllRecords();
  const previousFromUuidSync = globalThis.fromUuidSync;
  const previousFoundry = globalThis.foundry;
  const attacker = {
    uuid: "Actor.retaliationRecipient",
    documentName: "Actor",
    items: [],
  };
  const recorder = makeItem("recorder", attacker, {
    enabled: true,
    outgoing: { enabled: true },
  });
  attacker.items.push(recorder);
  globalThis.foundry = undefined;
  globalThis.fromUuidSync = (uuid) => uuid === attacker.uuid ? attacker : null;

  try {
    recordDamageForActor(attacker, 8, {
      _nasReactiveEffect: true,
      _nasReactiveSource: "onStruck",
      _nasReactiveAttackerUuid: attacker.uuid,
    });
    assert.equal(getItemRecordedDamage(recorder), 8);
    assert.equal(getItemRecordedOutgoingDamage(recorder), 0);

    recordOutgoingDamageForTarget({ uuid: "Actor.onHitTarget", items: [] }, 16, {
      _nasReactiveEffect: true,
      _nasReactiveSource: "onHit",
      _nasReactiveAttackerUuid: attacker.uuid,
    });
    assert.equal(getItemRecordedOutgoingDamage(recorder), 16);
  } finally {
    globalThis.fromUuidSync = previousFromUuidSync;
    globalThis.foundry = previousFoundry;
  }
});

run("allowed source actors filter recorded damage", () => {
  clearAllRecords();
  const targetActor = {
    uuid: "Actor.target",
    items: [],
  };
  const allowedActor = {
    uuid: "Actor.allowed",
    documentName: "Actor",
  };
  const otherActor = {
    uuid: "Actor.other",
    documentName: "Actor",
  };
  const recorder = makeItem("recorder", targetActor, {
    enabled: true,
    allowedSourceUuids: ["Actor.allowed"],
  });
  targetActor.items.push(recorder);

  recordDamageForActor(targetActor, 5, {
    item: { documentName: "Item", actor: otherActor },
  });
  assert.equal(getItemRecordedDamage(recorder), 0);

  recordDamageForActor(targetActor, 5, {
    item: { documentName: "Item", actor: allowedActor },
  });
  assert.equal(getItemRecordedDamage(recorder), 5);
});

run("allowed target actors filter outgoing recorded damage", () => {
  clearAllRecords();
  const sourceActor = {
    uuid: "Actor.outgoingSource",
    items: [],
  };
  const allowedTarget = {
    uuid: "Actor.allowedTarget",
    documentName: "Actor",
    items: [],
  };
  const otherTarget = {
    uuid: "Actor.otherTarget",
    documentName: "Actor",
    items: [],
  };
  const recorder = makeItem("recorder", sourceActor, {
    outgoing: {
      enabled: true,
      allowedTargetUuids: ["Actor.allowedTarget"],
    },
  });
  sourceActor.items.push(recorder);

  recordOutgoingDamageForTarget(otherTarget, 5, {
    item: { documentName: "Item", actor: sourceActor },
  });
  assert.equal(getItemRecordedOutgoingDamage(recorder), 0);

  recordOutgoingDamageForTarget(allowedTarget, 5, {
    item: { documentName: "Item", actor: sourceActor },
  });
  assert.equal(getItemRecordedOutgoingDamage(recorder), 5);
});

run("allowed recording target items filter outgoing recorded damage", () => {
  clearAllRecords();
  const sourceActor = {
    uuid: "Actor.recordingTargetSource",
    items: [],
  };
  const targetActor = {
    uuid: "Actor.recordingTargetTarget",
    documentName: "Actor",
    items: [],
  };
  const allowedItem = {
    id: "allowedWeapon",
    uuid: "Actor.recordingTargetSource.Item.allowedWeapon",
    name: "Allowed Weapon",
    actor: sourceActor,
    documentName: "Item",
  };
  const otherItem = {
    id: "otherWeapon",
    uuid: "Actor.recordingTargetSource.Item.otherWeapon",
    name: "Other Weapon",
    actor: sourceActor,
    documentName: "Item",
  };
  const recorder = makeItem("recorder", sourceActor, {
    outgoing: {
      enabled: true,
      allowedRecordingTargetUuids: [allowedItem.uuid],
    },
  });
  sourceActor.items.push(recorder, allowedItem, otherItem);

  recordOutgoingDamageForTarget(targetActor, 5, {
    item: otherItem,
  });
  assert.equal(getItemRecordedOutgoingDamage(recorder), 0);

  recordOutgoingDamageForTarget(targetActor, 5, {
    item: allowedItem,
  });
  assert.equal(getItemRecordedOutgoingDamage(recorder), 5);
});

run("self recording target matches the configured recorder item without a UUID", () => {
  clearAllRecords();
  const sourceActor = {
    uuid: "Actor.selfRecordingSource",
    items: [],
  };
  const targetActor = {
    uuid: "Actor.selfRecordingTarget",
    documentName: "Actor",
    items: [],
  };
  const recorder = makeItem("recorder", sourceActor, {
    outgoing: {
      enabled: true,
      allowedRecordingTargetUuids: ["self"],
    },
  });
  const otherItem = {
    id: "other",
    name: "Other Item",
    actor: sourceActor,
    documentName: "Item",
  };
  sourceActor.items.push(recorder, otherItem);

  recordOutgoingDamageForTarget(targetActor, 3, {
    item: otherItem,
  });
  assert.equal(getItemRecordedOutgoingDamage(recorder), 0);

  recordOutgoingDamageForTarget(targetActor, 3, {
    item: recorder,
  });
  assert.equal(getItemRecordedOutgoingDamage(recorder), 3);

  recordOutgoingDamageForTarget(targetActor, 4, {
    action: {
      actor: sourceActor,
      item: recorder,
      documentName: "Action",
    },
  });
  assert.equal(getItemRecordedOutgoingDamage(recorder), 7);
});

run("allowed recording target actions filter outgoing recorded damage", () => {
  clearAllRecords();
  const previousFromUuidSync = globalThis.fromUuidSync;
  const sourceActor = {
    uuid: "Actor.recordingActionSource",
    items: [],
  };
  const targetActor = {
    uuid: "Actor.recordingActionTarget",
    documentName: "Actor",
    items: [],
  };
  const weapon = {
    id: "weapon",
    uuid: "Actor.recordingActionSource.Item.weapon",
    name: "Weapon",
    actor: sourceActor,
    documentName: "Item",
  };
  const allowedAction = {
    uuid: "Actor.recordingActionSource.Item.weapon.Action.slash",
    tag: "slash",
    actor: sourceActor,
    item: weapon,
    documentName: "Action",
  };
  const otherAction = {
    uuid: "Actor.recordingActionSource.Item.weapon.Action.bash",
    tag: "bash",
    actor: sourceActor,
    item: weapon,
    documentName: "Action",
  };
  const recorder = makeItem("recorder", sourceActor, {
    outgoing: {
      enabled: true,
      allowedRecordingTargetUuids: [allowedAction.uuid],
    },
  });
  globalThis.fromUuidSync = (uuid) => {
    if (uuid === allowedAction.uuid) return allowedAction;
    if (uuid === otherAction.uuid) return otherAction;
    if (uuid === weapon.uuid) return weapon;
    return null;
  };
  try {
    sourceActor.items.push(recorder, weapon);

    recordOutgoingDamageForTarget(targetActor, 4, {
      action: otherAction,
    });
    assert.equal(getItemRecordedOutgoingDamage(recorder), 0);

    recordOutgoingDamageForTarget(targetActor, 4, {
      action: allowedAction,
    });
    assert.equal(getItemRecordedOutgoingDamage(recorder), 4);
  } finally {
    globalThis.fromUuidSync = previousFromUuidSync;
  }
});

run("source-linked damage items can satisfy allowed actor filters", () => {
  clearAllRecords();
  const previousFromUuidSync = globalThis.fromUuidSync;
  const sourceActor = {
    uuid: "Actor.linkedSource",
    documentName: "Actor",
  };
  globalThis.fromUuidSync = (uuid) => (uuid === sourceActor.uuid ? sourceActor : null);

  const targetActor = {
    uuid: "Actor.sourceLinkedTarget",
    items: [],
  };
  const recorder = makeItem("recorder", targetActor, {
    enabled: true,
    allowedSourceUuids: [sourceActor.uuid],
  });
  const healthOverTimeItem = {
    id: "hot",
    name: "Linked DoT",
    actor: targetActor,
    documentName: "Item",
    getFlag: (moduleId, flag) => (
      moduleId === "pf1-source-link" && flag === "sourceActor"
        ? { uuid: sourceActor.uuid }
        : null
    ),
  };
  targetActor.items.push(recorder, healthOverTimeItem);

  recordDamageForActor(targetActor, 6, {
    reference: "Linked DoT",
  });

  assert.equal(getItemRecordedDamage(recorder), 6);
  globalThis.fromUuidSync = previousFromUuidSync;
});

run("source-linked damage items credit outgoing damage to the linked source actor", () => {
  clearAllRecords();
  const previousFromUuidSync = globalThis.fromUuidSync;
  const sourceActor = {
    uuid: "Actor.linkedOutgoingSource",
    documentName: "Actor",
    items: [],
  };
  globalThis.fromUuidSync = (uuid) => (uuid === sourceActor.uuid ? sourceActor : null);

  const targetActor = {
    uuid: "Actor.linkedOutgoingTarget",
    items: [],
  };
  const sourceRecorder = makeItem("sourceRecorder", sourceActor, {
    outgoing: { enabled: true },
  });
  const targetRecorder = makeItem("targetRecorder", targetActor, {
    outgoing: { enabled: true },
  });
  const healthOverTimeItem = {
    id: "hot",
    name: "Linked DoT",
    actor: targetActor,
    documentName: "Item",
    getFlag: (moduleId, flag) => (
      moduleId === "pf1-source-link" && flag === "sourceActor"
        ? { uuid: sourceActor.uuid }
        : null
    ),
  };
  sourceActor.items.push(sourceRecorder);
  targetActor.items.push(targetRecorder, healthOverTimeItem);

  recordOutgoingDamageForTarget(targetActor, 6, {
    reference: "Linked DoT",
  });

  assert.equal(getItemRecordedOutgoingDamage(sourceRecorder), 6);
  assert.equal(getItemRecordedOutgoingDamage(targetRecorder), 0);
  globalThis.fromUuidSync = previousFromUuidSync;
});

run("source-linked Health Over Time deferred damage credits outgoing damage from recorder callback", () => {
  clearAllRecords();
  const previousFromUuidSync = globalThis.fromUuidSync;
  const sourceActor = {
    uuid: "Actor.deferredLinkedOutgoingSource",
    documentName: "Actor",
    items: [],
  };
  globalThis.fromUuidSync = (uuid) => (uuid === sourceActor.uuid ? sourceActor : null);

  const targetActor = {
    uuid: "Actor.deferredLinkedOutgoingTarget",
    items: [],
  };
  const sourceRecorder = makeItem("sourceRecorder", sourceActor, {
    outgoing: { enabled: true },
  });
  const targetRecorder = makeItem("targetRecorder", targetActor, {
    outgoing: { enabled: true },
  });
  const healthOverTimeItem = {
    id: "hot",
    name: "Linked DoT",
    actor: targetActor,
    documentName: "Item",
    getFlag: (moduleId, flag) => (
      moduleId === "pf1-source-link" && flag === "sourceActor"
        ? { uuid: sourceActor.uuid }
        : null
    ),
  };
  sourceActor.items.push(sourceRecorder);
  targetActor.items.push(targetRecorder, healthOverTimeItem);

  recordDamageForActor(targetActor, 6, {
    reference: "Linked DoT",
  });

  assert.equal(getItemRecordedDamage(targetRecorder), 0);
  assert.equal(getItemRecordedOutgoingDamage(sourceRecorder), 6);
  assert.equal(getItemRecordedOutgoingDamage(targetRecorder), 0);
  globalThis.fromUuidSync = previousFromUuidSync;
});

run("incoming recorder callback can skip outgoing bridge when wrapper records it explicitly", () => {
  clearAllRecords();
  const previousFromUuidSync = globalThis.fromUuidSync;
  const sourceActor = {
    uuid: "Actor.skipLinkedOutgoingSource",
    documentName: "Actor",
    items: [],
  };
  globalThis.fromUuidSync = (uuid) => (uuid === sourceActor.uuid ? sourceActor : null);

  const targetActor = {
    uuid: "Actor.skipLinkedOutgoingTarget",
    items: [],
  };
  const sourceRecorder = makeItem("sourceRecorder", sourceActor, {
    outgoing: { enabled: true },
  });
  const healthOverTimeItem = {
    id: "hot",
    name: "Linked DoT",
    actor: targetActor,
    documentName: "Item",
    getFlag: (moduleId, flag) => (
      moduleId === "pf1-source-link" && flag === "sourceActor"
        ? { uuid: sourceActor.uuid }
        : null
    ),
  };
  sourceActor.items.push(sourceRecorder);
  targetActor.items.push(healthOverTimeItem);

  recordDamageForActor(targetActor, 6, {
    [SKIP_OUTGOING_RECORDING]: true,
    reference: "Linked DoT",
  });
  recordOutgoingDamageForTarget(targetActor, 6, {
    reference: "Linked DoT",
  });

  assert.equal(getItemRecordedOutgoingDamage(sourceRecorder), 6);
  globalThis.fromUuidSync = previousFromUuidSync;
});

run("turn-start reset clears only turn-start items", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.ghi",
    items: [],
  };
  const turnStart = makeItem("turnStart", actor, {
    enabled: true,
    reset: "turnStart",
  });
  const never = makeItem("never", actor, {
    enabled: true,
    reset: "never",
  });
  actor.items.push(turnStart, never);

  recordDamageForActor(actor, 5);
  resetTurnStart(actor);

  assert.equal(getItemRecordedDamage(turnStart), 0);
  assert.equal(getItemRecordedDamage(never), 5);
});

run("turn-end reset clears outgoing turn-end items", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.outgoingReset",
    items: [],
  };
  const turnEnd = makeItem("turnEnd", actor, {
    outgoing: {
      enabled: true,
      resets: ["turnEnd"],
    },
  });
  const never = makeItem("never", actor, {
    outgoing: {
      enabled: true,
      resets: [],
    },
  });
  const target = { uuid: "Actor.resetTarget", items: [] };
  actor.items.push(turnEnd, never);

  recordOutgoingDamageForTarget(target, 5, {
    item: { documentName: "Item", actor },
  });
  resetTurnEnd(actor);

  assert.equal(getItemRecordedOutgoingDamage(turnEnd), 0);
  assert.equal(getItemRecordedOutgoingDamage(never), 5);
});

run("after-dot reset clears only after-dot items", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.dot",
    items: [],
  };
  const afterDot = makeItem("afterDot", actor, {
    enabled: true,
    resets: ["afterDot"],
  });
  const turnStart = makeItem("turnStart", actor, {
    enabled: true,
    resets: ["turnStart"],
  });
  actor.items.push(afterDot, turnStart);

  recordDamageForActor(actor, 9);
  resetAfterDot(actor);

  assert.equal(getItemRecordedDamage(afterDot), 0);
  assert.equal(getItemRecordedDamage(turnStart), 9);
});

run("rest reset clears incoming and outgoing rest items", () => {
  clearAllRecords();
  const actor = {
    uuid: "Actor.rest",
    items: [],
  };
  const incomingRest = makeItem("incomingRest", actor, {
    enabled: true,
    resets: ["rest"],
  });
  const outgoingRest = makeItem("outgoingRest", actor, {
    outgoing: {
      enabled: true,
      resets: ["rest"],
    },
  });
  const incomingNever = makeItem("incomingNever", actor, {
    enabled: true,
    resets: [],
  });
  const outgoingNever = makeItem("outgoingNever", actor, {
    outgoing: {
      enabled: true,
      resets: [],
    },
  });
  const target = { uuid: "Actor.restTarget", items: [] };
  actor.items.push(incomingRest, outgoingRest, incomingNever, outgoingNever);

  recordDamageForActor(actor, 7);
  recordOutgoingDamageForTarget(target, 5, {
    item: { documentName: "Item", actor },
  });
  resetRest(actor, { broadcast: false });

  assert.equal(getItemRecordedDamage(incomingRest), 0);
  assert.equal(getItemRecordedDamage(incomingNever), 7);
  assert.equal(getItemRecordedOutgoingDamage(outgoingRest), 0);
  assert.equal(getItemRecordedOutgoingDamage(outgoingNever), 5);
});
