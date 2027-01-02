import { getHpTypeName, hasPhp, parseTerms, simplifyPctExpr } from "./php-terms.js";

// Little Helper resolves formulas through PF1, which only sees the placeholder
// of 1 and reports the percentage as a syntax error. Describe what the damage
// roll will use instead: the ordinary part plus each percentage.
export function describePercentageFormula(formula, rollData) {
  const { terms, remainder } = parseTerms(formula);
  const utils = pf1.utils.formula;
  // Throws for an invalid formula, which keeps Little Helper's own warning.
  const rest = utils.compress(utils.simplify(remainder, rollData))
    .replaceAll(/\+0(?![\d.d])/g, "")
    .replace(/^0(?=[+-]|$)\+?/, "");
  const percentages = terms.map(({ pctExpr, hpType }) => {
    const value = simplifyPctExpr(pctExpr, rollData);
    const percent = value == null ? "?" : Number(Math.max(0, Number(value)).toFixed(2));
    return { text: `${percent}%`, label: `${percent}% ${getHpTypeName(hpType)}`, resolved: value != null };
  });
  return {
    text: [rest, ...percentages.map(p => p.text)].filter(Boolean).join("+"),
    label: [rest, ...percentages.map(p => p.label)].filter(Boolean).join(" + "),
    resolved: percentages.every(p => p.resolved),
  };
}

// Other formula fields really do evaluate a percentage as its placeholder.
function dealsDamage(input) {
  if (input.classList.contains("damage-formula")) return true;
  return input.closest(".conditional-modifier")?.querySelector(".conditional-target")?.value === "damage";
}

export function showResolvedPercentages(action, element) {
  let rollData;
  for (const input of element.querySelectorAll("input.damage-formula, input.conditional-formula")) {
    const output = input.nextElementSibling;
    if (!output?.matches("output.lil-resolved-formula") || !hasPhp(input.value) || !dealsDamage(input)) continue;
    try {
      const shown = describePercentageFormula(input.value.trim(), rollData ??= action.getRollData());
      // A copy drops the hover text that reports the syntax error.
      const copy = output.cloneNode(true);
      copy.querySelector(".lil-resolved-value").textContent = shown.text;
      copy.dataset.tooltipText = shown.label;
      if (shown.resolved) {
        copy.classList.remove("broken", "lil-broken-formula", "NaN");
        copy.querySelector(".lil-formula-warning")?.remove();
      }
      output.replaceWith(copy);
    } catch (_error) { /* Keep Little Helper's warning for a broken formula. */ }
  }
}

export function registerFormulaDisplay() {
  // Little Helper fills these fields from the same hook. Run after every listener.
  Hooks.on("renderActionSheet", (sheet, element) => {
    queueMicrotask(() => showResolvedPercentages(sheet.action, element));
  });
}
