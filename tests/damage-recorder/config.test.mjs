import assert from "node:assert/strict";
import {
  actionConfigFromInput,
  actionMatchesRecorderConfig,
  createRollDataKey,
  getActionChoices,
  getRecorderConfig,
  getItemRollDataKey,
  getRecordingTargetChoices,
  isRecordableItem,
  normalizeRecorderConfig,
  serializeRecorderConfig,
} from "../../scripts/damage-recorder/config.js";
import {
  RECORD_OUTGOING,
} from "../../scripts/damage-recorder/constants.js";

function run(name, test) {
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

run("normalizes empty recorder config", () => {
  const incoming = {
    enabled: false,
    resets: [],
    reset: "never",
    actionUuid: "",
    actionTag: "",
    allowedSourceUuids: [],
  };
  assert.deepEqual(normalizeRecorderConfig(), {
    ...incoming,
    incoming,
    outgoing: {
      enabled: false,
      resets: [],
      reset: "never",
      actionUuid: "",
      actionTag: "",
      allowedTargetUuids: [],
      allowedRecordingTargetUuids: [],
    },
  });
});

run("serializes disabled config as no flag", () => {
  assert.equal(serializeRecorderConfig({ enabled: false, reset: "turnStart" }), null);
});

run("keeps action tags only for action reset conditions", () => {
  assert.deepEqual(
    serializeRecorderConfig({
      enabled: true,
      resets: ["turnStart", "action"],
      actionTag: "spendPain",
    }),
    {
      enabled: true,
      resets: ["turnStart", "action"],
      actionTag: "spendPain",
    },
  );
  assert.deepEqual(
    serializeRecorderConfig({
      enabled: true,
      resets: ["turnEnd"],
      actionTag: "ignored",
    }),
    {
      enabled: true,
      resets: ["turnEnd"],
    },
  );
});

run("prefers action UUIDs over legacy action tags", () => {
  assert.deepEqual(
    serializeRecorderConfig({
      enabled: true,
      resets: ["action"],
      actionUuid: "Actor.actor.Item.item.Action.releasePain",
      actionTag: "releasePain",
    }),
    {
      enabled: true,
      resets: ["action"],
      actionUuid: "Actor.actor.Item.item.Action.releasePain",
    },
  );
});

run("normalizes allowed source actor UUIDs", () => {
  assert.deepEqual(
    serializeRecorderConfig({
      enabled: true,
      allowedSourceUuids: "Actor.a\nActor.b,Actor.a",
    }),
    {
      enabled: true,
      resets: [],
      allowedSourceUuids: ["Actor.a", "Actor.b"],
    },
  );
});

run("serializes outgoing config independently", () => {
  assert.deepEqual(
    serializeRecorderConfig({
      outgoing: {
        enabled: true,
        resets: ["turnEnd", "action"],
        actionTag: "cashOut",
        allowedTargetUuids: "Actor.target\nActor.other,Actor.target",
      },
    }),
    {
      outgoing: {
        enabled: true,
        resets: ["turnEnd", "action"],
        actionTag: "cashOut",
        allowedTargetUuids: ["Actor.target", "Actor.other"],
      },
    },
  );
});

run("normalizes outgoing allowed recording target UUIDs", () => {
  assert.deepEqual(
    serializeRecorderConfig({
      outgoing: {
        enabled: true,
        allowedRecordingTargetUuids:
          "Actor.a.Item.sword\nActor.a.Item.sword.Action.slash,Actor.a.Item.sword",
      },
    }),
    {
      outgoing: {
        enabled: true,
        resets: [],
        allowedRecordingTargetUuids: [
          "Actor.a.Item.sword",
          "Actor.a.Item.sword.Action.slash",
        ],
      },
    },
  );
});

run("normalizes outgoing self recording target", () => {
  assert.deepEqual(
    serializeRecorderConfig({
      outgoing: {
        enabled: true,
        allowedRecordingTargetUuids: "self",
      },
    }),
    {
      outgoing: {
        enabled: true,
        resets: [],
        allowedRecordingTargetUuids: ["self"],
      },
    },
  );
});

run("supports legacy single reset flags", () => {
  const incoming = {
    enabled: true,
    resets: ["turnStart"],
    reset: "turnStart",
    actionUuid: "",
    actionTag: "",
    allowedSourceUuids: [],
  };
  assert.deepEqual(normalizeRecorderConfig({
    enabled: true,
    reset: "turnStart",
  }), {
    ...incoming,
    incoming,
    outgoing: {
      enabled: false,
      resets: [],
      reset: "never",
      actionUuid: "",
      actionTag: "",
      allowedTargetUuids: [],
      allowedRecordingTargetUuids: [],
    },
  });
});

run("reads item flags and active state", () => {
  const item = {
    actor: {},
    isActive: true,
    getFlag: () => ({ enabled: true, reset: "turnStart" }),
  };

  assert.deepEqual(getRecorderConfig(item), {
    enabled: true,
    resets: ["turnStart"],
    reset: "turnStart",
    actionUuid: "",
    actionTag: "",
    allowedSourceUuids: [],
    incoming: {
      enabled: true,
      resets: ["turnStart"],
      reset: "turnStart",
      actionUuid: "",
      actionTag: "",
      allowedSourceUuids: [],
    },
    outgoing: {
      enabled: false,
      resets: [],
      reset: "never",
      actionUuid: "",
      actionTag: "",
      allowedTargetUuids: [],
      allowedRecordingTargetUuids: [],
    },
  });
  assert.equal(isRecordableItem(item), true);
});

run("reads missing item flags as disabled config", () => {
  const item = {
    actor: {},
    isActive: true,
    getFlag: () => undefined,
  };

  assert.equal(getRecorderConfig(item).incoming.enabled, false);
  assert.equal(getRecorderConfig(item).outgoing.enabled, false);
  assert.equal(isRecordableItem(item), false);
});

run("reads outgoing item flags and active state independently", () => {
  const item = {
    actor: {},
    isActive: true,
    getFlag: () => ({
      enabled: false,
      outgoing: {
        enabled: true,
        reset: "turnEnd",
      },
    }),
  };

  assert.equal(isRecordableItem(item), false);
  assert.equal(isRecordableItem(item, RECORD_OUTGOING), true);
});

run("does not record inactive configured items", () => {
  const item = {
    actor: {},
    isActive: false,
    getFlag: () => ({ enabled: true }),
  };

  assert.equal(isRecordableItem(item), false);
});

run("matches action reset tags exactly", () => {
  assert.equal(
    actionMatchesRecorderConfig(
      { enabled: true, resets: ["turnStart", "action"], actionTag: "releasePain" },
      { tag: "releasePain" },
    ),
    true,
  );
  assert.equal(
    actionMatchesRecorderConfig(
      { enabled: true, resets: ["turnStart", "action"], actionTag: "releasePain" },
      { tag: "other" },
    ),
    false,
  );
});

run("matches action reset UUIDs exactly", () => {
  assert.equal(
    actionMatchesRecorderConfig(
      {
        enabled: true,
        resets: ["turnStart", "action"],
        actionUuid: "Actor.actor.Item.source.Action.releasePain",
      },
      { uuid: "Actor.actor.Item.source.Action.releasePain", tag: "other" },
    ),
    true,
  );
  assert.equal(
    actionMatchesRecorderConfig(
      {
        enabled: true,
        resets: ["turnStart", "action"],
        actionUuid: "Actor.actor.Item.source.Action.releasePain",
      },
      { uuid: "Actor.actor.Item.source.Action.other", tag: "releasePain" },
    ),
    false,
  );
});

run("matches outgoing action reset tags exactly", () => {
  assert.equal(
    actionMatchesRecorderConfig(
      {
        outgoing: {
          enabled: true,
          resets: ["action"],
          actionTag: "spendMomentum",
        },
      },
      { tag: "spendMomentum" },
      RECORD_OUTGOING,
    ),
    true,
  );
  assert.equal(
    actionMatchesRecorderConfig(
      {
        outgoing: {
          enabled: true,
          resets: ["action"],
          actionTag: "spendMomentum",
        },
      },
      { tag: "other" },
      RECORD_OUTGOING,
    ),
    false,
  );
});

run("keeps typed action reset tags tag-specific", () => {
  const actor = { items: [] };
  const item = {
    name: "Defy Pain",
    actor,
    actions: [
      {
        name: "Defy",
        tag: "defy",
        uuid: "Compendium.oloringal-pf1.runeterra-items.Item.JzIlyCP8jZhVnM0b.Action.dE9fBhR4ul6pVYNU",
      },
    ],
  };
  actor.items.push(item);

  assert.deepEqual(actionConfigFromInput("defy", item), { actionTag: "defy" });
});

run("submitted action tag overrides stale action UUID flags", () => {
  assert.deepEqual(
    normalizeRecorderConfig({
      enabled: true,
      resets: ["action"],
      action: "defy",
      actionUuid: "Compendium.oloringal-pf1.runeterra-items.Item.JzIlyCP8jZhVnM0b.Action.dE9fBhR4ul6pVYNU",
    }),
    {
      enabled: true,
      resets: ["action"],
      reset: "action",
      actionUuid: "",
      actionTag: "defy",
      allowedSourceUuids: [],
      incoming: {
        enabled: true,
        resets: ["action"],
        reset: "action",
        actionUuid: "",
        actionTag: "defy",
        allowedSourceUuids: [],
      },
      outgoing: {
        enabled: false,
        resets: [],
        reset: "never",
        actionUuid: "",
        actionTag: "",
        allowedTargetUuids: [],
        allowedRecordingTargetUuids: [],
      },
    },
  );
});

run("submitted action UUID remains UUID-specific", () => {
  const actionUuid = "Compendium.oloringal-pf1.runeterra-items.Item.JzIlyCP8jZhVnM0b.Action.dE9fBhR4ul6pVYNU";
  const config = normalizeRecorderConfig({
    enabled: true,
    resets: ["action"],
    action: actionUuid,
    actionTag: "defy",
  });

  assert.equal(config.actionUuid, actionUuid);
  assert.equal(config.actionTag, "");
});

run("keeps explicitly entered tagged action UUIDs as UUIDs", () => {
  const actionUuid = "Compendium.oloringal-pf1.runeterra-items.Item.JzIlyCP8jZhVnM0b.Action.dE9fBhR4ul6pVYNU";
  const actor = { items: [] };
  const item = {
    name: "Defy Pain",
    actor,
    actions: [
      {
        name: "Defy",
        tag: "defy",
        uuid: actionUuid,
      },
    ],
  };
  actor.items.push(item);

  assert.deepEqual(actionConfigFromInput(actionUuid, item), { actionUuid });
});

run("keeps untagged action UUID reset choices as UUIDs", () => {
  const actionUuid = "Actor.actor.Item.item.Action.releasePain";
  const actor = { items: [] };
  const item = {
    name: "Untagged",
    actor,
    actions: [
      {
        name: "Release",
        tag: "",
        uuid: actionUuid,
      },
    ],
  };
  actor.items.push(item);

  assert.deepEqual(actionConfigFromInput(actionUuid, item), { actionUuid });
});

run("creates roll data keys from item identifiers", () => {
  assert.equal(createRollDataKey("Defy"), "defy");
  assert.equal(createRollDataKey("Defy Pain"), "defyPain");
  assert.equal(createRollDataKey("DefyPain"), "defyPain");
  assert.equal(getItemRollDataKey({
    name: "Fallback Name",
    system: { tag: "Defy" },
  }), "defy");
});

run("lists actor-wide action UUID choices", () => {
  const actor = { items: [] };
  const item = {
    name: "Recorder",
    actor,
    actions: [
      { name: "Spend", tag: "spendPain", uuid: "Actor.a.Item.recorder.Action.spend" },
    ],
  };
  const otherItem = {
    name: "Other",
    actor,
    actions: [
      { name: "No UUID", tag: "ignored" },
      { name: "Release", tag: "releasePain", uuid: "Actor.a.Item.other.Action.release" },
    ],
  };
  actor.items.push(item, otherItem);

  assert.deepEqual(getActionChoices(item), [
    {
      uuid: "Actor.a.Item.other.Action.release",
      tag: "releasePain",
      itemName: "Other",
      label: "Other - Release",
    },
    {
      uuid: "Actor.a.Item.recorder.Action.spend",
      tag: "spendPain",
      itemName: "Recorder",
      label: "Recorder - Spend",
    },
  ]);
});

run("lists actor-wide item and action recording target choices", () => {
  const actor = { items: [] };
  const item = {
    id: "recorder",
    uuid: "Actor.a.Item.recorder",
    name: "Recorder",
    actor,
    actions: [
      { name: "Spend", tag: "spendPain", uuid: "Actor.a.Item.recorder.Action.spend" },
    ],
  };
  const otherItem = {
    id: "other",
    uuid: "Actor.a.Item.other",
    name: "Other",
    actor,
    actions: [
      { name: "No UUID", tag: "ignored" },
      { name: "Release", tag: "releasePain", uuid: "Actor.a.Item.other.Action.release" },
    ],
  };
  actor.items.push(item, otherItem);

  assert.deepEqual(getRecordingTargetChoices(item), [
    {
      uuid: "Actor.a.Item.other",
      type: "item",
      itemName: "Other",
      label: "Other",
    },
    {
      uuid: "Actor.a.Item.other.Action.release",
      type: "action",
      itemName: "Other",
      actionName: "Release",
      tag: "releasePain",
      label: "Other - Release",
    },
    {
      uuid: "Actor.a.Item.recorder",
      type: "item",
      itemName: "Recorder",
      label: "Recorder",
    },
    {
      uuid: "Actor.a.Item.recorder.Action.spend",
      type: "action",
      itemName: "Recorder",
      actionName: "Spend",
      tag: "spendPain",
      label: "Recorder - Spend",
    },
  ]);
});
