import { LEGACY_MODULE_IDS, SUITE_MODULE_ID } from "../shared/module-ids.js";

export const ACTIVE_MODULE_ID = SUITE_MODULE_ID;
export const MODULE_ID = LEGACY_MODULE_IDS.phm;
export const MODULE_TITLE = "PF1 Percentage Health Modifiers";
export const NAS_MODULE_ID = "nevelas-automation-suite";
export const ROLL_BONUSES_MODULE_ID = "ckl-roll-bonuses";
export const MODIFIER_FLAG = "modifiers";

export const ACTOR_MODIFIER_KEYS = Object.freeze([
  "damage",
  "healing",
  "temporaryHp",
  "outgoingDamage",
  "outgoingHealing",
  "outgoingTemporaryHp",
]);

export const ITEM_MODIFIER_KEYS = Object.freeze([
  "itemDamage",
  "itemHealing",
  "itemTemporaryHp",
]);

export const MODIFIER_KEYS = Object.freeze([
  ...ACTOR_MODIFIER_KEYS,
  ...ITEM_MODIFIER_KEYS,
]);
