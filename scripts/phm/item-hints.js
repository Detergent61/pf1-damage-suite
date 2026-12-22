import {
  MODIFIER_KEYS,
} from "./constants.js";
import {
  getItemModifierFormulas,
  isZeroModifierFormula,
  normalizeModifierFormula,
} from "./modifiers.js";
import { registerDamageSuiteItemHintProvider } from "../shared/item-hints.js";

const FIELD_LABEL_KEYS = Object.freeze({
  damage: "PF1PHM.Fields.Damage.Label",
  healing: "PF1PHM.Fields.Healing.Label",
  temporaryHp: "PF1PHM.Fields.TemporaryHp.Label",
  outgoingDamage: "PF1PHM.Fields.OutgoingDamage.Label",
  outgoingHealing: "PF1PHM.Fields.OutgoingHealing.Label",
  outgoingTemporaryHp: "PF1PHM.Fields.OutgoingTemporaryHp.Label",
  itemDamage: "PF1PHM.Fields.ItemDamage.Label",
  itemHealing: "PF1PHM.Fields.ItemHealing.Label",
  itemTemporaryHp: "PF1PHM.Fields.ItemTemporaryHp.Label",
});

function localize(key) {
  return globalThis.game?.i18n?.localize?.(key) ?? key;
}

function format(key, data, fallback) {
  const formatted = globalThis.game?.i18n?.format?.(key, data);
  if (formatted && formatted !== key) return formatted;
  return fallback;
}

function buildFormulaHint(label, formula) {
  return format(
    "PF1PHM.ItemHint.Formula",
    { formula, label },
    `${label}: ${formula}%`,
  );
}

export function getPhmItemHintData(item) {
  const formulas = getItemModifierFormulas(item);
  const hints = [];

  for (const key of MODIFIER_KEYS) {
    const formula = normalizeModifierFormula(formulas[key]);
    if (isZeroModifierFormula(formula)) continue;

    const label = localize(FIELD_LABEL_KEYS[key]);
    hints.push({
      classes: ["pf1-ds-phm"],
      icon: ["fas", "fa-percent"],
      key,
      label,
      tooltip: buildFormulaHint(label, formula),
    });
  }

  return hints;
}

export function createPhmItemHints(hintClass, item) {
  return getPhmItemHintData(item).map((hint) => hintClass.create(
    hint.label,
    hint.classes,
    { hint: hint.tooltip, icon: hint.icon },
  ));
}

export const phmItemHintProvider = {
  id: "phm",
  createHints: ({ hintClass, item }) => createPhmItemHints(hintClass, item),
};

registerDamageSuiteItemHintProvider(phmItemHintProvider);
