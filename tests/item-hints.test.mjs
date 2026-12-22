import assert from "node:assert/strict";

const translations = {
  "PF1PHM.Fields.Damage.Label": "Incoming Damage",
  "PF1PHM.Fields.ItemDamage.Label": "Item Specific Damage",
  "PF1PHM.ItemHint.Formula": "{label}: {formula}%",
  "PF1DamageRecorder.Fields.Action": "Reset Action",
  "PF1DamageRecorder.Fields.AllowedRecordingTargets": "Allowed Recording Targets",
  "PF1DamageRecorder.Fields.AllowedSources": "Allowed Damage Sources",
  "PF1DamageRecorder.Fields.AllowedTargets": "Allowed Damage Targets",
  "PF1DamageRecorder.Fields.EnabledIncoming": "Record Incoming Damage",
  "PF1DamageRecorder.Fields.EnabledOutgoing": "Record Outgoing Damage",
  "PF1DamageRecorder.ItemHint.Resets": "Resets",
  "PF1DamageRecorder.ItemHint.RollData": "Roll data",
  "PF1DamageRecorder.Placeholders.AnyTarget": "Any damage target",
  "PF1DamageRecorder.Placeholders.SelfRecordingTarget": "Self (this item)",
  "PF1DamageRecorder.ResetModes.Action": "Matching Action Use",
  "PF1DamageRecorder.ResetModes.AfterDot": "After DoT",
  "PF1DamageRecorder.ResetModes.Rest": "Rest",
  "PF1DamageRecorder.ResetModes.TurnStart": "Turn Start",
  "HealthOverTime.ItemHint.Dot": "DoT",
  "HealthOverTime.ItemHint.DotHint": "DoT: {formula}{types}",
  "HealthOverTime.ItemHint.FastHeal": "FastHeal",
  "HealthOverTime.ItemHint.FastHealHint": "Fast Healing: {formula}",
  "HealthOverTime.ItemHint.Regen": "Regen",
  "HealthOverTime.ItemHint.RegenHint": "Regenerate: {formula}",
};

globalThis.game = {
  i18n: {
    format: (key, data = {}) => {
      let value = translations[key] ?? key;
      for (const [token, replacement] of Object.entries(data)) {
        value = value.replaceAll(`{${token}}`, String(replacement));
      }
      return value;
    },
    localize: (key) => translations[key] ?? key,
  },
};

globalThis.pf1 = {
  registry: {
    damageTypes: {
      get: (type) => (type === "bleed" ? { name: "Bleed" } : null),
      has: (type) => type === "bleed",
    },
    materials: {
      get: () => null,
    },
  },
};

const { getDamageRecorderItemHintData } = await import("../scripts/damage-recorder/item-hints.js");
const { getPhmItemHintData } = await import("../scripts/phm/item-hints.js");
const { getHealthOverTimeItemHintData } = await import("../src/health-over-time/modules/item-hints.mjs");

const phmHints = getPhmItemHintData({
  flags: {
    "pf1-phm": {
      modifiers: {
        damage: "0",
        itemDamage: "25",
      },
    },
  },
});

assert.deepEqual(
  phmHints.map(({ label, tooltip }) => [label, tooltip]),
  [["Item Specific Damage", "Item Specific Damage: 25%"]],
);

const recorderHints = getDamageRecorderItemHintData({
  id: "abc123",
  name: "Blood Ledger",
  system: { tag: "blood-ledger" },
  flags: {
    "pf1-damage-recorder": {
      config: {
        enabled: true,
        resets: ["turnStart", "action"],
        actionTag: "heal",
        allowedSourceUuids: ["Actor.A"],
        outgoing: {
          enabled: true,
          resets: ["afterDot"],
          allowedRecordingTargetUuids: ["self", "Actor.A.Item.sword.Action.slash"],
        },
      },
    },
  },
});

assert.deepEqual(
  recorderHints.map(({ label }) => label),
  ["Record Incoming Damage", "Record Outgoing Damage"],
);
assert.deepEqual(recorderHints.map(({ icon }) => icon), [
  ["fas", "fa-clipboard-list"],
  ["fas", "fa-clipboard-list"],
]);
assert.ok(recorderHints[0].tooltip.includes("@damage.record.bloodledger"));
assert.ok(recorderHints[0].tooltip.includes("Actor.A"));
assert.ok(recorderHints[0].tooltip.includes("heal"));
assert.ok(recorderHints[1].tooltip.includes("@damage.record.outgoing.bloodledger"));
assert.ok(recorderHints[1].tooltip.includes("Any damage target"));
assert.ok(recorderHints[1].tooltip.includes("Self (this item)"));
assert.ok(recorderHints[1].tooltip.includes("Actor.A.Item.sword.Action.slash"));

const healthHints = getHealthOverTimeItemHintData({
  flags: {
    "pf1-health-over-time": {
      dot: { formula: "1d6", types: ["bleed"] },
      fastHeal: "3",
      regen: "2",
    },
  },
  system: {
    flags: {
      boolean: {
        dot: true,
        fastHeal: true,
        regen: true,
      },
    },
    level: 1,
  },
});

assert.deepEqual(
  healthHints.map(({ label }) => label),
  ["Regen", "FastHeal", "DoT"],
);
assert.equal(healthHints[2].tooltip, "DoT: 1d6 (Bleed)");

delete globalThis.game;
delete globalThis.pf1;

console.log("PASS Damage Suite item hint data reflects configured item effects");
