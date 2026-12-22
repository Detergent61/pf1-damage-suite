import assert from "node:assert/strict";
import { insertDamageSuiteSection } from "../scripts/shared/damage-suite-item-sheet.js";

class FakeElement {
  constructor({ id = "", className = "", advanced = false } = {}) {
    this.id = id;
    this.className = className;
    this.advanced = advanced;
    this.children = [];
    this.parentElement = null;
  }

  append(...elements) {
    for (const element of elements) {
      element.parentElement = this;
      this.children.push(element);
    }
  }

  before(element) {
    const siblings = this.parentElement?.children;
    const index = siblings?.indexOf(this) ?? -1;
    if (index < 0) return;
    element.parentElement = this.parentElement;
    siblings.splice(index, 0, element);
  }

  after(element) {
    const siblings = this.parentElement?.children;
    const index = siblings?.indexOf(this) ?? -1;
    if (index < 0) return;
    element.parentElement = this.parentElement;
    siblings.splice(index + 1, 0, element);
  }

  matches(selector) {
    return this.advanced && selector.includes(".tab.advanced");
  }

  querySelector(selector) {
    const matcher = selector === "#ckl-roll-bonus-container"
      ? (element) => element.id === "ckl-roll-bonus-container"
      : selector === ".tags"
        ? (element) => element.className.split(/\s+/).includes("tags")
        : selector === ".flags"
          ? (element) => element.className.split(/\s+/).includes("flags")
          : () => false;
    return this.children.find(matcher) ?? null;
  }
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

run("inserts Damage Suite directly after Roll Bonuses when present", () => {
  const tab = new FakeElement({ advanced: true });
  const rollBonuses = new FakeElement({ id: "ckl-roll-bonus-container" });
  const flags = new FakeElement({ className: "tags" });
  const section = new FakeElement();
  tab.append(rollBonuses, flags);

  insertDamageSuiteSection(tab, section);

  assert.deepEqual(tab.children, [rollBonuses, section, flags]);
});

run("inserts Damage Suite before flags without Roll Bonuses", () => {
  const tab = new FakeElement({ advanced: true });
  const flags = new FakeElement({ className: "flags" });
  const section = new FakeElement();
  tab.append(flags);

  insertDamageSuiteSection(tab, section);

  assert.deepEqual(tab.children, [section, flags]);
});
