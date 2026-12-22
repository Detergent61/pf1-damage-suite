import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const {
  buildConfigSection,
  elementFromHtmlLike,
  findConfigTab,
  getSheetRoot,
  injectBuffConfig,
  insertConfigSection,
  registerItemSheetHooks,
  refreshFormulaPreviews,
  updateModifier,
} = await import("../../scripts/phm/item-sheet.js");
const {
  beginItemSheetUiSelectionCommit,
} = await import("../../scripts/shared/item-sheet-ui.js");

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.parentElement = null;
    this.textContent = "";
  }

  append(...children) {
    for (const child of children) {
      if (child && typeof child === "object") child.parentElement = this;
    }
    this.children.push(...children);
  }

  after(element) {
    const siblings = this.parentElement?.children;
    if (!siblings) return;
    const index = siblings.indexOf(this);
    element.parentElement = this.parentElement;
    siblings.splice(index + 1, 0, element);
  }

  remove() {
    const siblings = this.parentElement?.children;
    if (!siblings) return;
    const index = siblings.indexOf(this);
    if (index >= 0) siblings.splice(index, 1);
    this.parentElement = null;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    const candidates = descendants(this);
    if (selector === "input[data-pf1-phm-key]") {
      return candidates.filter(
        (element) =>
          element.tagName === "INPUT" &&
          element.dataset.pf1PhmKey,
      );
    }
    if (selector.includes("resolved-formula")) {
      const requestedClasses = selector
        .split(",")
        .map((part) => part.trim().replace(/^\./, ""));
      return candidates.filter((element) =>
        String(element.className ?? "")
          .split(/\s+/)
          .some((className) => requestedClasses.includes(className))
      );
    }
    return [];
  }
}

function tab(name) {
  return {
    name,
    matches: (selector) =>
      selector.includes(`.tab.${name}`) &&
      selector.includes('[data-group="primary"]'),
    querySelector: () => null,
  };
}

function rootWith({ details = null, advanced = null } = {}) {
  return {
    matches: () => false,
    querySelector: (selector) => {
      if (selector.includes("details")) return details;
      if (selector.includes("advanced")) return advanced;
      return null;
    },
  };
}

function run(name, test) {
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

function descendants(element) {
  return [
    ...(element.children ?? []),
    ...(element.children ?? []).flatMap(descendants),
  ];
}

function resolvePath(data, path) {
  return path.split(".").reduce((value, key) => value?.[key], data);
}

run("prefers the Advanced tab used by working PF1 modules", () => {
  const details = tab("details");
  const advanced = tab("advanced");
  assert.equal(findConfigTab(rootWith({ details, advanced })), advanced);
});

run("falls back to the Details tab", () => {
  const details = tab("details");
  assert.equal(findConfigTab(rootWith({ details })), details);
});

run("recognizes a tab fragment as the render root", () => {
  const advanced = tab("advanced");
  assert.equal(findConfigTab(advanced), advanced);
});

run("accepts Foundry DOM-like sheet elements", () => {
  const root = rootWith({ details: tab("details") });
  assert.equal(elementFromHtmlLike(root), root);
});

run("prefers the rendered hook html used by CKL and Little Helper", () => {
  const sheetElement = rootWith({ details: tab("details") });
  const hookHtml = rootWith({ advanced: tab("advanced") });
  assert.equal(getSheetRoot({ element: sheetElement }, hookHtml), hookHtml);
});

run("the render-hook injector is synchronous", () => {
  assert.equal(injectBuffConfig.constructor.name, "Function");
  assert.equal(injectBuffConfig({ item: { type: "feat" } }, null), undefined);
});

run("ignores non-item ApplicationV1 renders", () => {
  const actor = { documentName: "Actor", type: "character" };
  assert.equal(injectBuffConfig({ document: actor }, null), undefined);
});

run("builds actor and item-specific formula inputs in a div", () => {
  globalThis.document = {
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (textContent) => ({ textContent }),
  };
  globalThis.game = {
    i18n: {
      localize: (key) => key,
    },
  };

  const config = buildConfigSection({
    type: "feat",
    getFlag: () => ({
      damage: "@abilities.con.mod * -5",
      healing: "10",
      temporaryHp: "@abilities.cha.mod * 5",
      outgoingDamage: "@abilities.str.mod * 10",
      outgoingHealing: "@abilities.wis.mod * 10",
      outgoingTemporaryHp: "@abilities.cha.mod * 10",
      itemDamage: "25",
      itemHealing: "-25",
    }),
  });

  assert.equal(config.tagName, "DIV");
  const headers = descendants(config).filter(({ tagName }) => tagName === "H2");
  assert.equal(headers[0].className, "pf1-ds-feature-header bonus-header");
  assert.equal(headers[0].textContent, "PF1PHM.Section.Title");
  const inputs = descendants(config).filter(({ tagName }) => tagName === "INPUT");
  assert.deepEqual(
    inputs.map((input) => [input.dataset.pf1PhmKey, input.value]),
    [
      ["damage", "@abilities.con.mod * -5"],
      ["healing", "10"],
      ["temporaryHp", "@abilities.cha.mod * 5"],
      ["outgoingDamage", "@abilities.str.mod * 10"],
      ["outgoingHealing", "@abilities.wis.mod * 10"],
      ["outgoingTemporaryHp", "@abilities.cha.mod * 10"],
      ["itemDamage", "25"],
      ["itemHealing", "-25"],
    ],
  );
  assert.ok(inputs.every((input) => input.type === "text"));
  assert.ok(inputs.every((input) => input.className === "formula"));
  assert.deepEqual(
    inputs.map((input) => input.name),
    [
      "flags.pf1-phm.modifiers.damage",
      "flags.pf1-phm.modifiers.healing",
      "flags.pf1-phm.modifiers.temporaryHp",
      "flags.pf1-phm.modifiers.outgoingDamage",
      "flags.pf1-phm.modifiers.outgoingHealing",
      "flags.pf1-phm.modifiers.outgoingTemporaryHp",
      "flags.pf1-phm.modifiers.itemDamage",
      "flags.pf1-phm.modifiers.itemHealing",
    ],
  );
  const paragraphs = descendants(config)
    .filter(({ tagName }) => tagName === "P");
  assert.equal(paragraphs.length, 0);
  const buttons = descendants(config)
    .filter(({ tagName }) => tagName === "BUTTON");
  assert.equal(buttons.length, 0);
  delete globalThis.document;
  delete globalThis.game;
});

run("uses the requested field labels and consolidated section description", () => {
  const lang = JSON.parse(
    readFileSync(new URL("../../lang/en.json", import.meta.url), "utf8"),
  ).PF1PHM;

  assert.deepEqual(
    Object.values(lang.Fields).map(({ Label }) => Label),
    [
      "Incoming Damage",
      "Incoming Healing",
      "Incoming Temporary Hit Points",
      "Outgoing Damage",
      "Outgoing Healing",
      "Outgoing Temporary Hit Points",
      "Item Specific Damage",
      "Item Specific Healing",
      "Item Specific Temporary Hit Points",
    ],
  );
  assert.ok(
    lang.Section.BuffHint.includes(
      "Damage modifiers apply after defenses in item, outgoing, then incoming order",
    ),
  );
  assert.ok(
    Object.values(lang.Fields).every(
      (field) => !Object.hasOwn(field, "Hint"),
    ),
  );
});

run("adds fallback previews only for unresolved mathematical formulas", () => {
  globalThis.document = {
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (textContent) => ({ textContent }),
  };
  globalThis.game = {
    i18n: {
      localize: (key) => key,
    },
  };
  globalThis.pf1 = {
    dice: {
      RollPF: {
        safeRollSync: (formula, data) => {
          try {
            const expression = formula.replace(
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

  const item = {
    actor: {},
    getFlag: () => ({
      damage: "@value * 2",
      healing: "25",
      temporaryHp: "10 + 5",
    }),
    getRollData: () => ({ value: 5 }),
    type: "feat",
  };
  const config = buildConfigSection(item);
  const inputs = descendants(config).filter(
    ({ tagName }) => tagName === "INPUT",
  );
  const littleHelperOutput = new FakeElement("output");
  littleHelperOutput.className = "lil-resolved-formula";
  inputs[0].after(littleHelperOutput);

  refreshFormulaPreviews(config, item);

  assert.equal(inputs[0].parentElement.querySelectorAll(
    ".lil-resolved-formula, .pf1-phm-resolved-formula",
  ).length, 1);
  assert.equal(
    inputs[1].parentElement.querySelector(
      ".pf1-phm-resolved-formula",
    ),
    null,
  );
  assert.equal(
    inputs[2].parentElement.querySelector(
      ".pf1-phm-resolved-formula",
    )?.textContent,
    "= 15",
  );

  inputs[0].value = "@value * 3";
  refreshFormulaPreviews(inputs[0].parentElement, item, {
    replaceExternal: true,
  });
  assert.equal(
    inputs[0].parentElement.querySelector(
      ".lil-resolved-formula",
    ),
    null,
  );
  assert.equal(
    inputs[0].parentElement.querySelector(
      ".pf1-phm-resolved-formula",
    )?.textContent,
    "= 15",
  );
  delete globalThis.document;
  delete globalThis.game;
  delete globalThis.pf1;
});

run("shows legacy values in the new signed inputs", () => {
  globalThis.document = {
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (textContent) => ({ textContent }),
  };
  globalThis.game = {
    i18n: {
      localize: (key) => key,
    },
  };

  const config = buildConfigSection({
    type: "buff",
    getFlag: () => ({
      damageDecrease: 25,
      healingIncrease: 50,
      itemTemporaryHp: 25,
    }),
  });
  const inputs = descendants(config).filter(({ tagName }) => tagName === "INPUT");
  assert.deepEqual(
    inputs.map(({ value }) => value),
    ["-25", "50", "25"],
  );
  delete globalThis.document;
  delete globalThis.game;
});

run("uses pending picker selection over stale configured PHM flags", () => {
  const item = {
    flags: {
      "pf1-phm": {
        modifiers: {
          itemDamage: "25",
        },
      },
    },
    type: "feat",
  };
  const release = beginItemSheetUiSelectionCommit(item, { phm: [] });

  try {
    assert.equal(buildConfigSection(item), null);
  } finally {
    release();
  }
});

run("appends PHM after all existing Advanced-tab content", () => {
  const section = {};
  const appended = [];
  const advanced = {
    matches: (selector) => selector.includes(".tab.advanced"),
    append: (element) => appended.push(element),
  };

  insertConfigSection(advanced, section);
  assert.deepEqual(appended, [section]);
});

run("registers PHM as a Damage Suite provider without standalone sheet hooks", () => {
  const registered = [];
  globalThis.Hooks = {
    on: (hook, callback) => registered.push({ hook, callback }),
  };

  assert.equal(registerItemSheetHooks(), true);

  assert.deepEqual(registered, []);
  delete globalThis.Hooks;
});

const writes = [];
const editableItem = {
  getFlag: () => ({ damageIncrease: 25, healingDecrease: 10 }),
  setFlag: async (...args) => writes.push(["setFlag", ...args]),
  unsetFlag: async (...args) => writes.push(["unsetFlag", ...args]),
};

await updateModifier(editableItem, "damage", "-15");
assert.deepEqual(writes, [
  ["unsetFlag", "pf1-phm", "modifiers"],
  [
    "setFlag",
    "pf1-phm",
    "modifiers",
    { damage: "-15", healing: "-10" },
  ],
]);
console.log("PASS rewrites legacy flags into the signed format on edit");

const clearWrites = [];
await updateModifier({
  getFlag: () => ({ damageDecrease: 25 }),
  setFlag: async (...args) => clearWrites.push(["setFlag", ...args]),
  unsetFlag: async (...args) => clearWrites.push(["unsetFlag", ...args]),
}, "damage", "0");
assert.deepEqual(clearWrites, [["unsetFlag", "pf1-phm", "modifiers"]]);
console.log("PASS clearing a signed field removes its legacy value");
