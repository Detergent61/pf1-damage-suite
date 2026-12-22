import assert from "node:assert/strict";
import { damageRecorderItemSheetProvider } from "../../scripts/damage-recorder/item-sheet.js";

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.listeners = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.readOnly = false;
    this.textContent = "";
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  addEventListener(type, callback) {
    this.listeners[type] ??= [];
    this.listeners[type].push(callback);
  }

  setAttribute(name, value) {
    this[name] = value;
  }

  matches(selector) {
    return selector === "[data-pf1-dr-source-picker]" && this.dataset.pf1DrSourcePicker !== undefined;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    if (this.kind === "section") return querySection(this, selector);
    if (this.kind === "picker") return queryPicker(this, selector);
    return [];
  }
}

function field(fieldName, direction, { value = "", checked = false } = {}) {
  const input = new FakeElement("input");
  input.dataset.pf1DrField = fieldName;
  input.dataset.pf1DrDirection = direction;
  input.value = value;
  input.checked = checked;
  return input;
}

function queryFieldSelector(selector) {
  const match = selector.match(/\[data-pf1-dr-field="([^"]+)"\]\[data-pf1-dr-direction="([^"]+)"\]/);
  return match ? { fieldName: match[1], direction: match[2] } : null;
}

function querySection(section, selector) {
  if (selector === "[data-pf1-dr-field]") return Object.values(section.fields);
  if (selector === "[data-pf1-dr-source-picker]") return [section.picker];
  if (selector === "[data-pf1-dr-reset-now]") return [];
  if (selector.includes("[data-pf1-dr-reset-condition]")) return [];

  const fieldSelector = queryFieldSelector(selector);
  if (fieldSelector) {
    return [
      section.fields[`${fieldSelector.direction}:${fieldSelector.fieldName}`],
    ].filter(Boolean);
  }
  return [];
}

function queryPicker(picker, selector) {
  if (selector === "[data-pf1-dr-source-input]") return [picker.input];
  if (selector === "[data-pf1-dr-add-source]") return [picker.addButton];
  if (selector === "[data-pf1-dr-source-list]") return [picker.list];
  if (selector === "button, input[data-pf1-dr-source-input]") return [picker.addButton, picker.input];

  const fieldSelector = queryFieldSelector(selector);
  if (fieldSelector) {
    return [
      picker.fields[`${fieldSelector.direction}:${fieldSelector.fieldName}`],
    ].filter(Boolean);
  }
  return [];
}

async function run(name, test) {
  try {
    await awaitMaybe(test());
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

async function awaitMaybe(value) {
  if (value && typeof value.then === "function") await value;
}

function makeSection() {
  const section = new FakeElement("div");
  section.kind = "section";
  section.fields = {
    "incoming:enabled": field("enabled", "incoming", { checked: false }),
    "incoming:action": field("action", "incoming"),
    "incoming:allowedSourceUuids": field("allowedSourceUuids", "incoming"),
    "outgoing:enabled": field("enabled", "outgoing", { checked: true }),
    "outgoing:action": field("action", "outgoing"),
    "outgoing:allowedTargetUuids": field("allowedTargetUuids", "outgoing"),
    "outgoing:allowedRecordingTargetUuids": field("allowedRecordingTargetUuids", "outgoing"),
  };

  const picker = new FakeElement("div");
  picker.kind = "picker";
  picker.dataset.pf1DrSourcePicker = "";
  picker.dataset.pf1DrDirection = "outgoing";
  picker.dataset.pf1DrSourceType = "actor";
  picker.dataset.pf1DrSourceField = "allowedTargetUuids";
  picker.dataset.pf1DrSourceEmptyKey = "PF1DamageRecorder.Placeholders.AnyTarget";
  picker.fields = section.fields;
  picker.input = new FakeElement("input");
  picker.input.dataset.pf1DrSourceInput = "";
  picker.input.value = "Actor.allowed";
  picker.addButton = new FakeElement("button");
  picker.addButton.dataset.pf1DrAddSource = "";
  picker.list = new FakeElement("div");
  picker.list.dataset.pf1DrSourceList = "";

  section.picker = picker;
  return section;
}

await run("allowed target picker keeps transient input local and saves without rendering", async () => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (textContent) => ({ textContent }),
  };

  const writes = [];
  const item = {
    actor: {},
    isOwner: true,
    update: async (...args) => writes.push(args),
  };
  const section = makeSection();

  try {
    damageRecorderItemSheetProvider.activateContent(section, { isEditable: true }, item);

    const changeEvent = { stopped: false, stopImmediatePropagation() { this.stopped = true; } };
    section.picker.input.listeners.change[0](changeEvent);
    assert.equal(changeEvent.stopped, true);

    const mouseEvent = {
      prevented: false,
      stopped: false,
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; },
    };
    section.picker.addButton.listeners.mousedown[0](mouseEvent);
    assert.equal(mouseEvent.prevented, true);
    assert.equal(mouseEvent.stopped, true);

    const clickEvent = {
      preventDefault() {},
      stopImmediatePropagation() {},
    };
    await section.picker.addButton.listeners.click[0](clickEvent);

    assert.equal(section.fields["outgoing:allowedTargetUuids"].value, "Actor.allowed");
    assert.deepEqual(writes[0][0], {
      "flags.pf1-damage-recorder.config": {
        outgoing: {
          enabled: true,
          resets: [],
          allowedTargetUuids: ["Actor.allowed"],
        },
      },
    });
    assert.deepEqual(writes[0][1], { render: false });
  } finally {
    globalThis.document = previousDocument;
  }
});
