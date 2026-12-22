// Choices belong to one dialog target, even when the same actor is involved
// in another open dialog. Never store them on an actor, item or chat message.
const choices = new WeakMap();
const groups = ["AttackerIncrease", "AttackerDecrease", "DefenderIncrease", "DefenderDecrease"];

// Collect each sign before netting. Using the modifier evaluation itself
// keeps dynamic formulas consistent with the displayed percentages.
export function damageFiltersFor(target) {
  const disabled = choices.get(target)?.disabled ?? new Set();
  const amounts = new Map();
  choices.set(target, { amounts, disabled });

  function include(side, value) {
    if (!value) return true;
    const key = side + (value > 0 ? "Increase" : "Decrease");
    amounts.set(key, (amounts.get(key) ?? 0) + Math.abs(value));
    return !disabled.has(key);
  }

  return {
    attacker: modifiers => include("Attacker", modifiers.outgoingDamage),
    defender: modifiers => include("Defender", modifiers.damage),
  };
}

// Match the system's reduction-category and reduction-choice markup so the
// current PF1 theme controls the checkmark, outline, spacing and hover state.
export function renderDamageChoices(app, element) {
  if (app.isHealing) return;
  for (const row of element.querySelectorAll(".targets .target[data-uuid]")) {
    const target = app.targets.get(row.dataset.uuid);
    const state = choices.get(target);
    const container = row.querySelector(".resistances");
    if (!state || !container) continue;
    for (const old of container.querySelectorAll("[data-pf1-ds-modifier]")) old.remove();
    for (const key of groups) {
      const amount = state.amounts.get(key);
      if (!amount) continue;
      const category = document.createElement("div");
      category.className = "reduction-category";
      category.dataset.pf1DsModifier = key;
      const heading = document.createElement("h6");
      heading.textContent = game.i18n.localize("PF1PHM.ApplyDamage." + key);
      const list = document.createElement("ul");
      const choice = document.createElement("li");
      choice.className = "reduction-choice";
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !state.disabled.has(key);
      const percent = Number(amount.toFixed(8)) + "%";
      input.setAttribute("aria-label", heading.textContent + " " + percent);
      input.addEventListener("change", event => {
        // PF1 submits on change. Recalculate just this target instead of
        // submitting an unknown field and refreshing every defender twice.
        event.stopPropagation();
        if (input.checked) state.disabled.delete(key);
        else state.disabled.add(key);
        app._refreshTarget(target.uuid);
        app.render({ parts: ["form"] });
      });
      label.append(input, percent);
      choice.append(label);
      list.append(choice);
      category.append(heading, list);
      container.append(category);
    }
  }
}
