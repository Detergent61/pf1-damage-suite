import { MODULE_ID, MODULE_TITLE, NAS_MODULE_ID } from "./constants.js";
import "./item-hints.js";
import { exposeSuiteApi } from "../shared/module-ids.js";
import { registerItemSheetHooks } from "./item-sheet.js";
import {
  buildPreDefenseAdjustment,
  buildFinalAdjustment,
  buildIncomingTemporaryHpAdjustment,
  buildItemSpecificAdjustment,
  buildOutgoingDamageAdjustment,
  buildOutgoingHealingAdjustment,
  buildOutgoingTemporaryHpAdjustment,
  collectActiveModifiers,
  collectItemModifiers,
  evaluateModifierFormula,
  getItemModifierFormulas,
  getItemModifiers,
  isActivePhysicalItem,
  isEnabledModifierSource,
  registerModifierCacheHooks,
  resolvePf1FinalValue,
} from "./modifiers.js";
import {
  prepareOutgoingDamageInput,
  prepareOutgoingHealingInput,
  prepareItemSpecificHealthInput,
  prepareNasHealthInput,
  applyFinalHealthModifiers,
  registerNasHealthModifier,
  resolveSourceActorFromOptions,
  resolveSourceItemFromOptions,
} from "./nas-integration.js";
import {
  collectRollBonusesItemModifierSources,
  getRollBonusesHealthModifierBonus,
  getRollBonusesTargetCandidates,
  registerRollBonusesIntegration,
} from "./roll-bonuses-integration.js";
import {
  adjustNasTemporaryHpUpdate,
  handleNasTemporaryHpPreUpdate,
  prepareTemporaryHpInput,
  registerNasTemporaryHpModifiers,
  resolveLinkedTemporaryHpSourceActor,
} from "./temporary-hp.js";
import {
  applyHealingConditions,
  getHealingCondition,
  registerHealingConditions,
  resolveHealingAmount,
} from "./healing-conditions.js";

Hooks.once("init", () => {
  registerModifierCacheHooks();
  registerItemSheetHooks();
  registerNasTemporaryHpModifiers();
  registerRollBonusesIntegration();
});

Hooks.once("ready", () => {
  globalThis.setTimeout(() => {
    // PF1-PHP installs its ApplyDamage subclass from a ready-time callback.
    // Wait one additional turn so PHM always subclasses the PHP-aware class.
    globalThis.setTimeout(() => {
      const module = exposeSuiteApi("phm", {
          featureId: MODULE_ID,
          buildPreDefenseAdjustment,
          buildFinalAdjustment,
          buildIncomingTemporaryHpAdjustment,
          buildItemSpecificAdjustment,
          buildOutgoingDamageAdjustment,
          buildOutgoingHealingAdjustment,
          buildOutgoingTemporaryHpAdjustment,
          collectActiveModifiers,
          collectItemModifiers,
          evaluateModifierFormula,
          getItemModifierFormulas,
          getItemModifiers,
          isActivePhysicalItem,
          isEnabledModifierSource,
          applyHealingConditions,
          getHealingCondition,
          prepareOutgoingDamageInput,
          prepareOutgoingHealingInput,
          prepareItemSpecificHealthInput,
          prepareNasHealthInput,
          applyFinalHealthModifiers,
          prepareTemporaryHpInput,
          collectRollBonusesItemModifierSources,
          getRollBonusesHealthModifierBonus,
          getRollBonusesTargetCandidates,
          registerRollBonusesIntegration,
          adjustNasTemporaryHpUpdate,
          handleNasTemporaryHpPreUpdate,
          resolveLinkedTemporaryHpSourceActor,
          resolveSourceActorFromOptions,
          resolveSourceItemFromOptions,
          resolveHealingAmount,
          resolvePf1FinalValue,
      });

      if (game.modules.get(NAS_MODULE_ID)?.active !== true) {
        console.error(`${MODULE_TITLE} | Nevela's Automation Suite is not active.`);
        return;
      }

      registerHealingConditions();
      if (registerNasHealthModifier()) {
        console.log(`${MODULE_TITLE} | ${module?.version ?? "unknown"} | Ready`);
      }
    }, 0);
  }, 0);
});
