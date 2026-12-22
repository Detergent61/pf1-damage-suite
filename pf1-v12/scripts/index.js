import { getSuiteModule, SUITE_MODULE_TITLE } from "./shared/module-ids.js";
import { registerDamageSuiteItemSheetHooks } from "./shared/damage-suite-item-sheet.js";
import { registerDamageSuiteItemHintHooks } from "./shared/item-hints.js";

import { registerDamageIntegration } from "./shared/damage.js";
import "./php/index.js";
import "./phm/index.js";
import "./damage-recorder/index.js";
import "../src/health-over-time/health-over-time.mjs";

Hooks.once("init", () => {
  registerDamageIntegration();
  registerDamageSuiteItemSheetHooks();
  registerDamageSuiteItemHintHooks();
  const moduleRecord = getSuiteModule();
  if (!moduleRecord) return;
  moduleRecord.api ??= {};
  moduleRecord.api.suite = {
    title: SUITE_MODULE_TITLE,
    features: ["php", "phm", "damageRecorder", "healthOverTime"],
  };
});
