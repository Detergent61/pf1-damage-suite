import assert from "node:assert/strict";

import {
  buildItemSpecificAdjustment,
  clearModifierSourceCache,
} from "../../scripts/phm/modifiers.js";
import {
  ROLL_BONUSES_DAMAGE_FLAG,
  ROLL_BONUSES_DAMAGE_TYPE_TARGET_FLAG,
  ROLL_BONUSES_HEALING_FLAG,
  ROLL_BONUSES_HEALTH_MODIFIER_KEY,
  getRollBonusesHealthModifierBonus,
  getRollBonusesTargetCandidates,
  registerRollBonusesIntegration,
} from "../../scripts/phm/roll-bonuses-integration.js";

function resolvePath(data, path) {
  return path.split(".").reduce((value, key) => value?.[key], data);
}

class BaseBonus {
  static get sourceBaseType() {
    return "bonus";
  }

  static get key() {
    return `${this.sourceBaseType}_${this.sourceKey}`;
  }
}

let rollBonusSources = [];
const textInputs = [];
const handleCalls = [];
const api = {
  bonusTypeMap: {},
  inputs: {
    textInput: (...args) => textInputs.push(args),
  },
  sources: { BaseBonus },
  utils: {
    handleBonusesFor: (things, callback, options) => {
      handleCalls.push({ options, things });
      for (const source of rollBonusSources) {
        callback(options.specificBonusType, source);
      }
    },
    registerSource: (source) => {
      api.bonusTypeMap[source.key] = source;
    },
  },
};

globalThis.game = {
  i18n: {
    localize: (key) => ({
      "PF1PHM.RollBonuses.Label": "Damage Percentage",
      "PF1PHM.RollBonuses.Tooltip": "PHM targeted tooltip",
      "PF1PHM.RollBonuses.DamageLabel": "Damage Percent",
      "PF1PHM.RollBonuses.HealingLabel": "Healing Percent",
      "PF1PHM.RollBonuses.DamageHint": "Damage",
      "PF1PHM.RollBonuses.HealingHint": "Healing",
    })[key] ?? key,
  },
  modules: new Map([
    ["ckl-roll-bonuses", { active: true, api }],
  ]),
};

globalThis.pf1 = {
  dice: {
    RollPF: {
      safeRollSync: (formula, data) => {
        try {
          const expression = String(formula).replace(
            /@([a-zA-Z0-9_.]+)/g,
            (_match, path) => String(resolvePath(data, path) ?? 0),
          );
          return {
            total: Function(`"use strict"; return (${expression});`)(),
          };
        } catch (err) {
          return { err, total: 0 };
        }
      },
    },
  },
};

function item(name, actor, modifiers = {}) {
  return {
    actor,
    documentName: "Item",
    getFlag: (moduleId, flag) =>
      moduleId === "pf1-phm" && flag === "modifiers"
        ? modifiers
        : undefined,
    getRollData: () => ({}),
    id: name,
    name,
    type: "spell",
    uuid: `${actor?.uuid ?? "Actor.none"}.Item.${name}`,
  };
}

function rollBonusSource(name, flags = {}, rollData = {}, actor = null) {
  return {
    actor,
    documentName: "Item",
    getFlag: (moduleId, flag) =>
      moduleId === "ckl-roll-bonuses" ? flags[flag] : undefined,
    getRollData: () => rollData,
    id: name,
    name,
    type: "buff",
    uuid: `${actor?.uuid ?? "Actor.none"}.Item.${name}`,
  };
}

function run(name, test) {
  clearModifierSourceCache();
  rollBonusSources = [];
  handleCalls.length = 0;
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

run("registers the PHM Roll Bonuses source and sheet inputs", () => {
  assert.equal(registerRollBonusesIntegration(), true);
  const Bonus = getRollBonusesHealthModifierBonus();

  assert.equal(Bonus.key, ROLL_BONUSES_HEALTH_MODIFIER_KEY);
  assert.equal(api.bonusTypeMap[ROLL_BONUSES_HEALTH_MODIFIER_KEY], Bonus);
  assert.equal(Bonus.label, "Damage Percentage");
  assert.equal(Bonus.getItemChatCardInfo(), undefined);

  Bonus.showInputOnItemSheet({
    html: {},
    isEditable: true,
    item: rollBonusSource("source"),
  });

  assert.deepEqual(
    textInputs.map(([inputArgs, options]) => [
      inputArgs.key,
      inputArgs.label,
      options.inputType,
    ]),
    [
      [ROLL_BONUSES_DAMAGE_FLAG, "Damage Percent", "bonus"],
      [ROLL_BONUSES_HEALING_FLAG, "Healing Percent", "bonus"],
    ],
  );
});

run("stacks targeted Roll Bonuses damage with local item-specific damage", () => {
  const actor = { uuid: "Actor.rb-damage" };
  const targetItem = item("fireball", actor, { itemDamage: 25 });
  const action = {
    actor,
    actionType: "spellsave",
    item: targetItem,
  };

  rollBonusSources = [
    rollBonusSource(
      "Empowered Spell",
      { [ROLL_BONUSES_DAMAGE_FLAG]: "@value * 10" },
      { value: 5 },
      actor,
    ),
    rollBonusSource(
      "Dampened Spell",
      { [ROLL_BONUSES_DAMAGE_FLAG]: "-10" },
      {},
      actor,
    ),
  ];

  const adjustment = buildItemSpecificAdjustment(targetItem, 10, {
    rollBonusTargets: getRollBonusesTargetCandidates(targetItem, { action }),
  });

  assert.equal(adjustment.netPercent, 65);
  assert.equal(adjustment.adjustedValue, 16);
  assert.deepEqual(
    adjustment.sources.map((source) => [source.name, source.rollBonuses === true]),
    [
      ["fireball", false],
      ["Empowered Spell", true],
      ["Dampened Spell", true],
    ],
  );
  assert.equal(handleCalls.length, 1);
  assert.deepEqual(handleCalls[0].things, [action]);
  assert.equal(
    handleCalls[0].options.specificBonusType,
    getRollBonusesHealthModifierBonus(),
  );
});

run("scopes Roll Bonuses damage type targets to matching instances", () => {
  const actor = { uuid: "Actor.rb-damage-type" };
  const targetItem = item("flame-blade", actor);
  const action = {
    actor,
    actionType: "mwak",
    item: targetItem,
  };
  const instances = [
    { value: 6, types: new Set(["fire"]) },
    { value: 4, types: new Set(["slashing"]) },
  ];

  rollBonusSources = [
    rollBonusSource(
      "Fire Amp",
      {
        [ROLL_BONUSES_DAMAGE_FLAG]: "100",
        [ROLL_BONUSES_DAMAGE_TYPE_TARGET_FLAG]: ["fire"],
      },
      {},
      actor,
    ),
  ];

  const adjustment = buildItemSpecificAdjustment(targetItem, 10, {
    instances,
    rollBonusTargets: getRollBonusesTargetCandidates(targetItem, { action }),
  });

  assert.equal(adjustment.adjustedValue, 16);
  assert.deepEqual(adjustment.instanceValues, [12, 4]);
  assert.equal(adjustment.netPercent, 60);
  assert.deepEqual(adjustment.sources[0].damageTypes, ["fire"]);
});

run("uses the Roll Bonuses healing field only for healing", () => {
  const actor = { uuid: "Actor.rb-healing" };
  const targetItem = item("cure", actor);
  rollBonusSources = [
    rollBonusSource(
      "Merciful Focus",
      {
        [ROLL_BONUSES_DAMAGE_FLAG]: "1000",
        [ROLL_BONUSES_HEALING_FLAG]: "50",
      },
      {},
      actor,
    ),
  ];

  const adjustment = buildItemSpecificAdjustment(targetItem, -10, {
    isHealing: true,
  });

  assert.equal(adjustment.netPercent, 50);
  assert.equal(adjustment.adjustedValue, -15);
  assert.deepEqual(
    adjustment.sources.map((source) => source.name),
    ["Merciful Focus"],
  );
});

run("builds Roll Bonuses target candidates from action options", () => {
  const actor = { uuid: "Actor.rb-targets" };
  const targetItem = item("acid-arrow", actor);
  const action = { actor, item: targetItem };
  const candidates = getRollBonusesTargetCandidates(targetItem, {
    action,
    message: { actionSource: action },
  });

  assert.deepEqual(candidates, [action]);
});

console.log("All PF1 PHM Roll Bonuses integration tests passed.");
