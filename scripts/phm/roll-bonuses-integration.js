import {
  MODULE_ID,
  MODULE_TITLE,
  ROLL_BONUSES_MODULE_ID,
} from "./constants.js";
import { getFlagData } from "../shared/flags.js";

export const ROLL_BONUSES_READY_HOOK = `${ROLL_BONUSES_MODULE_ID}.ready`;
export const ROLL_BONUSES_HEALTH_MODIFIER_SOURCE_KEY = MODULE_ID;
export const ROLL_BONUSES_HEALTH_MODIFIER_KEY =
  `bonus_${ROLL_BONUSES_HEALTH_MODIFIER_SOURCE_KEY}`;
export const ROLL_BONUSES_DAMAGE_FLAG =
  `${ROLL_BONUSES_HEALTH_MODIFIER_KEY}-damage`;
export const ROLL_BONUSES_HEALING_FLAG =
  `${ROLL_BONUSES_HEALTH_MODIFIER_KEY}-healing`;
export const ROLL_BONUSES_DAMAGE_TYPE_TARGET_FLAG = "target_damage-type";

let rollBonusesHookRegistered = false;
let rollBonusesRegistered = false;
let rollBonusesHealthModifierBonus = null;
let warnedCollectionFailure = false;

function normalizeRollBonusFormula(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) && !Object.is(value, -0) ? String(value) : "";
  }
  if (typeof value !== "string") return "";
  return value.trim();
}

function isZeroRollBonusFormula(formula) {
  const normalized = normalizeRollBonusFormula(formula);
  if (!normalized) return true;
  return /^[+-]?(?:0+(?:\.0*)?|\.0+)$/.test(normalized);
}

function localize(key, fallback) {
  const localized = globalThis.game?.i18n?.localize?.(key);
  return localized && localized !== key ? localized : fallback;
}

function getSourceFormula(source, flag) {
  return normalizeRollBonusFormula(
    getFlagData(source, ROLL_BONUSES_MODULE_ID, flag),
  );
}

function getSourceArrayFlag(source, flag) {
  const value = getFlagData(source, ROLL_BONUSES_MODULE_ID, flag);
  if (Array.isArray(value)) return value.filter(Boolean);
  return [];
}

function formatHint(label, formula) {
  return `${label}: ${formula}%`;
}

export function getRollBonusesApi() {
  const rollBonuses = globalThis.game?.modules?.get?.(ROLL_BONUSES_MODULE_ID);
  if (rollBonuses?.active !== true) return null;
  return rollBonuses.api ?? globalThis.RollBonuses ?? null;
}

export function getRollBonusesHealthModifierBonus(api = getRollBonusesApi()) {
  return rollBonusesHealthModifierBonus ??
    api?.bonusTypeMap?.[ROLL_BONUSES_HEALTH_MODIFIER_KEY] ??
    null;
}

function createHealthModifierBonus(api) {
  const BaseBonus = api?.sources?.BaseBonus;
  if (typeof BaseBonus !== "function") return null;

  return class PercentageHealthModifierBonus extends BaseBonus {
    static get sourceKey() {
      return ROLL_BONUSES_HEALTH_MODIFIER_SOURCE_KEY;
    }

    static get label() {
      return localize(
        "PF1PHM.RollBonuses.Label",
        "Damage Percentage",
      );
    }

    static get tooltip() {
      return localize(
        "PF1PHM.RollBonuses.Tooltip",
        "Modify the damage (or healing) of the targeted action by a percentage.",
      );
    }

    static get journal() {
      return "";
    }

    static get damageFlag() {
      return ROLL_BONUSES_DAMAGE_FLAG;
    }

    static get healingFlag() {
      return ROLL_BONUSES_HEALING_FLAG;
    }

    static getFormula(source, modifierKey) {
      return getSourceFormula(
        source,
        modifierKey === "itemHealing" ? this.healingFlag : this.damageFlag,
      );
    }

    static getHints(source) {
      const hints = [];
      const damage = getSourceFormula(source, this.damageFlag);
      const healing = getSourceFormula(source, this.healingFlag);

      if (damage) {
        hints.push(formatHint(
          localize("PF1PHM.RollBonuses.DamageHint", "Damage"),
          damage,
        ));
      }
      if (healing) {
        hints.push(formatHint(
          localize("PF1PHM.RollBonuses.HealingHint", "Healing"),
          healing,
        ));
      }

      return hints.length ? hints : undefined;
    }

    static getItemChatCardInfo() {
      return;
    }

    static async configure(item, { damage = "", healing = "" } = {}) {
      await item.update({
        system: { flags: { boolean: { [this.key]: true } } },
        flags: {
          [ROLL_BONUSES_MODULE_ID]: {
            [this.damageFlag]: normalizeRollBonusFormula(damage),
            [this.healingFlag]: normalizeRollBonusFormula(healing),
          },
        },
      });
    }

    static showInputOnItemSheet({ html, isEditable, item }) {
      const textInput = api?.inputs?.textInput;
      if (typeof textInput !== "function") return;

      textInput({
        item,
        journal: this.journal,
        key: this.damageFlag,
        label: localize("PF1PHM.RollBonuses.DamageLabel", "Damage Percent"),
        parent: html,
        tooltip: this.tooltip,
      }, {
        canEdit: isEditable,
        inputType: "bonus",
        placeholder: "0",
      });

      textInput({
        item,
        journal: this.journal,
        key: this.healingFlag,
        label: localize("PF1PHM.RollBonuses.HealingLabel", "Healing Percent"),
        parent: html,
        tooltip: this.tooltip,
      }, {
        canEdit: isEditable,
        inputType: "bonus",
        placeholder: "0",
      });
    }
  };
}

function registerWithRollBonusesApi(api) {
  if (!api) return false;
  if (rollBonusesRegistered) return true;

  const registerSource = api.utils?.registerSource;
  if (typeof registerSource !== "function") return false;

  const existing = api.bonusTypeMap?.[ROLL_BONUSES_HEALTH_MODIFIER_KEY];
  if (existing) {
    rollBonusesHealthModifierBonus = existing;
    rollBonusesRegistered = true;
    return true;
  }

  const Bonus = createHealthModifierBonus(api);
  if (!Bonus) return false;

  registerSource(Bonus);
  if (api.bonusTypeMap?.[ROLL_BONUSES_HEALTH_MODIFIER_KEY] !== Bonus) {
    return false;
  }

  Bonus.init?.();
  rollBonusesHealthModifierBonus = Bonus;
  rollBonusesRegistered = true;
  console.log(`${MODULE_TITLE} | Roll Bonuses support registered.`);
  return true;
}

export function registerRollBonusesIntegration(api = getRollBonusesApi()) {
  if (registerWithRollBonusesApi(api)) return true;

  const hooks = globalThis.Hooks;
  const registerHook = hooks?.once ?? hooks?.on;
  if (!rollBonusesHookRegistered && typeof registerHook === "function") {
    registerHook.call(hooks, ROLL_BONUSES_READY_HOOK, (readyApi) => {
      registerWithRollBonusesApi(readyApi);
    });
    rollBonusesHookRegistered = true;
  }

  return false;
}

export function getRollBonusesTargetCandidates(item, options = {}) {
  const actionTarget =
    options.actionUse ??
    options.action ??
    options.message?.actionSource;

  if (actionTarget) return [actionTarget];
  return item ? [item] : [];
}

export function getRollBonusesDamageTypeTargets(sourceItem) {
  return getSourceArrayFlag(
    sourceItem,
    ROLL_BONUSES_DAMAGE_TYPE_TARGET_FLAG,
  );
}

export function collectRollBonusesItemModifierSources(
  targets,
  modifierKey,
) {
  if (modifierKey !== "itemDamage" && modifierKey !== "itemHealing") return [];

  const api = getRollBonusesApi();
  const bonusType = getRollBonusesHealthModifierBonus(api);
  const handleBonusesFor = api?.utils?.handleBonusesFor;
  if (!api || !bonusType || typeof handleBonusesFor !== "function") return [];

  const sources = [];
  try {
    handleBonusesFor(
      targets,
      (matchedBonusType, sourceItem) => {
        const formula = normalizeRollBonusFormula(
          matchedBonusType?.getFormula?.(sourceItem, modifierKey) ??
            bonusType.getFormula(sourceItem, modifierKey),
        );
        if (isZeroRollBonusFormula(formula)) return;

        sources.push({
          damageTypes: getRollBonusesDamageTypeTargets(sourceItem),
          formula,
          sourceItem,
        });
      },
      { specificBonusType: bonusType },
    );
  } catch (error) {
    if (!warnedCollectionFailure) {
      warnedCollectionFailure = true;
      console.warn(
        `${MODULE_TITLE} | Roll Bonuses item-specific modifiers could not be collected.`,
        error,
      );
    }
  }

  return sources;
}
