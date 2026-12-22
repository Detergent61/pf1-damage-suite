import { LEGACY_MODULE_IDS, SUITE_MODULE_ID } from "../shared/module-ids.js";

export const ACTIVE_MODULE_ID = SUITE_MODULE_ID;
export const MODULE_ID = LEGACY_MODULE_IDS.damageRecorder;
export const MODULE_TITLE = "PF1 Damage Recorder";
export const CONFIG_FLAG = "config";
export const SOCKET_NAME = `module.${ACTIVE_MODULE_ID}`;

export const RECORD_INCOMING = "incoming";
export const RECORD_OUTGOING = "outgoing";
export const RECORDING_TARGET_SELF = "self";
export const SKIP_OUTGOING_RECORDING = "_pf1DamageRecorderSkipOutgoing";
export const RECORD_DIRECTIONS = Object.freeze([
  RECORD_INCOMING,
  RECORD_OUTGOING,
]);

export const RESET_NEVER = "never";
export const RESET_TURN_START = "turnStart";
export const RESET_TURN_END = "turnEnd";
export const RESET_AFTER_DOT = "afterDot";
export const RESET_REST = "rest";
export const RESET_ACTION = "action";

export const RESET_CONDITIONS = Object.freeze([
  RESET_TURN_START,
  RESET_TURN_END,
  RESET_AFTER_DOT,
  RESET_REST,
  RESET_ACTION,
]);

export const RESET_MODES = Object.freeze([
  RESET_NEVER,
  ...RESET_CONDITIONS,
]);
