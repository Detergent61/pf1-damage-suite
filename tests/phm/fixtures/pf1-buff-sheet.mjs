import { injectBuffConfig } from "/scripts/item-sheet.js";

const translations = {
  "PF1.Advanced": "Advanced",
  "PF1PHM.Section.Title": "Percentage Health Modifiers",
  "PF1PHM.Section.BuffHint": "These formulas apply while this buff is active.",
  "PF1PHM.Section.ItemHint": "These formulas apply while this item is owned.",
  "PF1PHM.Fields.Damage.Label": "Incoming Damage",
  "PF1PHM.Fields.Damage.Hint": "Applied before target defenses.",
  "PF1PHM.Fields.Healing.Label": "Incoming Healing",
  "PF1PHM.Fields.Healing.Hint": "Applied before healing conditions.",
  "PF1PHM.Fields.OutgoingDamage.Label": "Damage Dealt",
  "PF1PHM.Fields.OutgoingDamage.Hint": "Applied before the target's incoming modifier and defenses.",
  "PF1PHM.Fields.OutgoingHealing.Label": "Healing Done",
  "PF1PHM.Fields.OutgoingHealing.Hint": "Applied before the recipient's incoming modifier and healing conditions.",
};

globalThis.game = {
  i18n: {
    localize: (key) => translations[key] ?? key,
  },
};

const item = {
  type: "feat",
  isOwner: true,
  getFlag: () => ({
    damage: "@abilities.con.mod * 5",
    healing: "-10",
    outgoingDamage: "@abilities.str.mod * 25",
    outgoingHealing: "@abilities.wis.mod * 20",
  }),
  setFlag: async () => {},
  unsetFlag: async () => {},
};

const root = document.querySelector(".window-app");
injectBuffConfig(
  {
    element: root,
    isEditable: true,
    item,
  },
  [root.querySelector("form")],
);

document.body.dataset.fixtureReady = "true";
