import { MODULE_ID } from "./constants.js";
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
  prepareIncomingHealthInput,
  applyFinalHealthModifiers,
  resolveSourceActorFromOptions,
  resolveSourceItemFromOptions,
} from "./adjustments.js";
import {
  collectRollBonusesItemModifierSources,
  getRollBonusesHealthModifierBonus,
  getRollBonusesTargetCandidates,
  registerRollBonusesIntegration,
} from "./roll-bonuses-integration.js";
import {
  prepareTemporaryHpInput,
  resolveLinkedTemporaryHpSourceActor,
} from "./temporary-hp.js";
import {
  applyHealingConditions,
  getHealingCondition,
  resolveHealingAmount,
} from "./healing-conditions.js";

Hooks.once("init", () => {
  registerModifierCacheHooks();
  registerItemSheetHooks();
  registerRollBonusesIntegration();

  exposeSuiteApi("phm", {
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
    prepareIncomingHealthInput,
    applyFinalHealthModifiers,
    prepareTemporaryHpInput,
    collectRollBonusesItemModifierSources,
    getRollBonusesHealthModifierBonus,
    getRollBonusesTargetCandidates,
    registerRollBonusesIntegration,
    resolveLinkedTemporaryHpSourceActor,
    resolveSourceActorFromOptions,
    resolveSourceItemFromOptions,
    resolveHealingAmount,
    resolvePf1FinalValue,
  });
});
