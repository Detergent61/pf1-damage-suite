import {
  RECORD_INCOMING,
  RECORD_OUTGOING,
  RECORDING_TARGET_SELF,
  RESET_ACTION,
  RESET_AFTER_DOT,
  RESET_NEVER,
  RESET_REST,
  RESET_TURN_END,
  RESET_TURN_START,
} from "./constants.js";
import {
  getDirectionRecorderConfig,
  getItemRollDataKey,
  getRecorderConfig,
} from "./config.js";
import { registerDamageSuiteItemHintProvider } from "../shared/item-hints.js";

const DIRECTION_HINTS = Object.freeze({
  [RECORD_INCOMING]: {
    allowedKey: "allowedSourceUuids",
    anyAllowedKey: "PF1DamageRecorder.Placeholders.AnySource",
    labelKey: "PF1DamageRecorder.Fields.EnabledIncoming",
    rollDataPrefix: "@damage.record",
    sourceLabelKey: "PF1DamageRecorder.Fields.AllowedSources",
  },
  [RECORD_OUTGOING]: {
    allowedKey: "allowedTargetUuids",
    anyAllowedKey: "PF1DamageRecorder.Placeholders.AnyTarget",
    labelKey: "PF1DamageRecorder.Fields.EnabledOutgoing",
    rollDataPrefix: "@damage.record.outgoing",
    sourceLabelKey: "PF1DamageRecorder.Fields.AllowedTargets",
  },
});

const RESET_LABEL_KEYS = Object.freeze({
  [RESET_NEVER]: "PF1DamageRecorder.ResetModes.Never",
  [RESET_TURN_START]: "PF1DamageRecorder.ResetModes.TurnStart",
  [RESET_TURN_END]: "PF1DamageRecorder.ResetModes.TurnEnd",
  [RESET_AFTER_DOT]: "PF1DamageRecorder.ResetModes.AfterDot",
  [RESET_REST]: "PF1DamageRecorder.ResetModes.Rest",
  [RESET_ACTION]: "PF1DamageRecorder.ResetModes.Action",
});

function localize(key) {
  return globalThis.game?.i18n?.localize?.(key) ?? key;
}

function getDirectionDetails(direction) {
  return DIRECTION_HINTS[direction] ?? DIRECTION_HINTS[RECORD_INCOMING];
}

function getRollDataPath(item, direction) {
  const details = getDirectionDetails(direction);
  const key = getItemRollDataKey(item) || "<item>";
  return `${details.rollDataPrefix}.${key}`;
}

function getResetLabel(config) {
  const resets = config.resets.length ? config.resets : [RESET_NEVER];
  return resets
    .map((reset) => localize(RESET_LABEL_KEYS[reset] ?? reset))
    .join(", ");
}

function getActionLabel(config) {
  if (!config.resets.includes(RESET_ACTION)) return "";
  return config.actionUuid || config.actionTag || "";
}

function getAllowedLabel(config, direction) {
  const details = getDirectionDetails(direction);
  const values = config[details.allowedKey];
  return values.length ? values.join(", ") : localize(details.anyAllowedKey);
}

function getRecordingTargetLabel(uuid) {
  return uuid === RECORDING_TARGET_SELF
    ? localize("PF1DamageRecorder.Placeholders.SelfRecordingTarget")
    : uuid;
}

function buildTooltip(item, config, direction) {
  const details = getDirectionDetails(direction);
  const action = getActionLabel(config);
  const parts = [
    `${localize("PF1DamageRecorder.ItemHint.RollData")}: ${getRollDataPath(item, direction)}`,
    `${localize("PF1DamageRecorder.ItemHint.Resets")}: ${getResetLabel(config)}`,
    `${localize(details.sourceLabelKey)}: ${getAllowedLabel(config, direction)}`,
  ];
  if (direction === RECORD_OUTGOING && config.allowedRecordingTargetUuids.length > 0) {
    parts.push(
      `${localize("PF1DamageRecorder.Fields.AllowedRecordingTargets")}: ${
        config.allowedRecordingTargetUuids.map(getRecordingTargetLabel).join(", ")
      }`,
    );
  }
  if (action) {
    parts.push(`${localize("PF1DamageRecorder.Fields.Action")}: ${action}`);
  }
  return parts.join("\n");
}

export function getDamageRecorderItemHintData(item) {
  const config = getRecorderConfig(item);
  const hints = [];

  for (const direction of [RECORD_INCOMING, RECORD_OUTGOING]) {
    const directionConfig = getDirectionRecorderConfig(config, direction);
    if (!directionConfig.enabled) continue;

    const details = getDirectionDetails(direction);
    hints.push({
      classes: ["pf1-ds-damage-recorder"],
      direction,
      icon: ["fas", "fa-clipboard-list"],
      label: localize(details.labelKey),
      tooltip: buildTooltip(item, directionConfig, direction),
    });
  }

  return hints;
}

export function createDamageRecorderItemHints(hintClass, item) {
  return getDamageRecorderItemHintData(item).map((hint) => hintClass.create(
    hint.label,
    hint.classes,
    { hint: hint.tooltip, icon: hint.icon },
  ));
}

export const damageRecorderItemHintProvider = {
  id: "damageRecorder",
  createHints: ({ hintClass, item }) => createDamageRecorderItemHints(hintClass, item),
};

registerDamageSuiteItemHintProvider(damageRecorderItemHintProvider);
