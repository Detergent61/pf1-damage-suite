import assert from "node:assert/strict";

const labels = { max: "Maximum Hit Points", value: "Current Hit Points" };
const saved = { Hooks: globalThis.Hooks, game: globalThis.game, pf1: globalThis.pf1, foundry: globalThis.foundry };
let render;
globalThis.Hooks = { on: (name, fn) => { assert.equal(name, "renderActionSheet"); render = fn; } };
globalThis.game = { i18n: { localize: key => labels[key.split(".").pop()] ?? key } };
globalThis.foundry = { dice: { Roll: { safeEval: s => Function(`return (${s})`)() } } };
globalThis.pf1 = { utils: { formula: {
  compress: s => s.replaceAll(/\s+/g, ""),
  simplify(formula) {
    if (formula.includes("blep")) throw Error("Unresolved StringTerm");
    return /^[\d\s+*-]+$/.test(formula) ? String(Function(`return (${formula})`)()) : formula;
  },
} } };

const { registerFormulaDisplay } = await import("../../scripts/php/formula-display.js");

// Little Helper's markup: an output after the input, flagged as a syntax error.
function output() {
  const classes = new Set(["lil-resolved-formula", "lil-broken-formula", "broken"]);
  const value = { textContent: "1" };
  let warning = { remove() { warning = null; } };
  return {
    classes, value, dataset: {},
    get warned() { return warning !== null; },
    classList: { remove: (...names) => names.forEach(name => classes.delete(name)) },
    matches: selector => selector === "output.lil-resolved-formula",
    querySelector: selector => selector === ".lil-resolved-value" ? value : warning,
    cloneNode: output,
  };
}
function field(value, { target, helper = true } = {}) {
  const input = {
    value, nextElementSibling: null,
    classList: { contains: name => name === "damage-formula" && !target },
    closest: () => ({ querySelector: () => ({ value: target }) }),
  };
  if (helper) {
    input.nextElementSibling = output();
    input.nextElementSibling.replaceWith = copy => { input.nextElementSibling = copy; };
  }
  return input;
}

try {
  registerFormulaDisplay();
  const fields = {
    literal: field("1%hp.max"),
    scaled: field("(@attributes.hd.total)%hp.value"),
    mixed: field("10%hp.max + 1d6 + 5%hp.value"),
    conditional: field("25%hp.max", { target: "damage" }),
    attack: field("25%hp.max", { target: "attack" }),
    unknown: field("(@nope)%hp.max"),
    invalid: field("10%hp.max + blep"),
    ordinary: field("1d6"),
    noHelper: field("10%hp.max", { helper: false }),
  };
  const action = { getRollData: () => ({ attributes: { hd: { total: 10 } } }) };
  render({ action }, { querySelectorAll: () => Object.values(fields) });
  assert.equal(fields.literal.nextElementSibling.value.textContent, "1", "waits for Little Helper");
  await Promise.resolve();

  const shown = name => {
    const el = fields[name].nextElementSibling;
    return [el.value.textContent, el.warned, el.dataset.tooltipText];
  };
  assert.deepEqual(shown("literal"), ["1%", false, "1% Maximum Hit Points"]);
  assert.deepEqual([...fields.literal.nextElementSibling.classes], ["lil-resolved-formula"]);
  assert.deepEqual(shown("scaled"), ["10%", false, "10% Current Hit Points"]);
  assert.deepEqual(shown("mixed"), ["1d6+10%+5%", false, "1d6 + 10% Maximum Hit Points + 5% Current Hit Points"]);
  assert.deepEqual(shown("conditional"), ["25%", false, "25% Maximum Hit Points"]);
  assert.deepEqual(shown("unknown"), ["?%", true, "?% Maximum Hit Points"]);
  for (const name of ["attack", "invalid", "ordinary"]) assert.deepEqual(shown(name), ["1", true, undefined], name);
  assert.equal(fields.noHelper.nextElementSibling, null);
  console.log("PASS Little Helper shows the percentage damage uses and keeps real warnings");
} finally {
  Object.assign(globalThis, saved);
}
