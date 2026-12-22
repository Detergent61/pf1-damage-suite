import {
  MODULE_ID,
  MODULE_TITLE,
  MODIFIER_FLAG,
  MODIFIER_KEYS,
} from "./constants.js";
import {
  evaluateModifierFormulaPreviews,
  getItemModifierFormulas,
  isZeroModifierFormula,
  normalizeModifierFormula,
} from "./modifiers.js";
import { setFlagData, unsetFlagData } from "../shared/flags.js";
import {
  getItemSheetUiSelection,
  isItemSheetUiSelectionAuthoritative,
  setItemSheetUiSelection,
} from "../shared/item-sheet-ui.js";
import { registerDamageSuiteItemSheetProvider } from "../shared/damage-suite-item-sheet.js";

const UI_FEATURE_KEY = "phm";
const ACTOR_FIELD_CONFIG = Object.freeze([
  {
    key: "damage",
    label: "PF1PHM.Fields.Damage.Label",
  },
  {
    key: "healing",
    label: "PF1PHM.Fields.Healing.Label",
  },
  {
    key: "temporaryHp",
    label: "PF1PHM.Fields.TemporaryHp.Label",
  },
  {
    key: "outgoingDamage",
    label: "PF1PHM.Fields.OutgoingDamage.Label",
  },
  {
    key: "outgoingHealing",
    label: "PF1PHM.Fields.OutgoingHealing.Label",
  },
  {
    key: "outgoingTemporaryHp",
    label: "PF1PHM.Fields.OutgoingTemporaryHp.Label",
  },
]);
const ITEM_FIELD_CONFIG = Object.freeze([
  {
    key: "itemDamage",
    label: "PF1PHM.Fields.ItemDamage.Label",
  },
  {
    key: "itemHealing",
    label: "PF1PHM.Fields.ItemHealing.Label",
  },
  {
    key: "itemTemporaryHp",
    label: "PF1PHM.Fields.ItemTemporaryHp.Label",
    buffOnly: true,
  },
]);

export function elementFromHtmlLike(html) {
  const HTMLElementCtor = globalThis.HTMLElement;
  if (HTMLElementCtor && html instanceof HTMLElementCtor) return html;
  if (Array.isArray(html)) return elementFromHtmlLike(html[0]);
  if (html?.jquery) return elementFromHtmlLike(html[0]);
  if (HTMLElementCtor && html?.[0] instanceof HTMLElementCtor) return html[0];
  if (typeof html?.querySelector === "function") return html;
  return null;
}

function findTab(root, tabName) {
  const selector = `.tab.${tabName}[data-group="primary"]`;
  if (root?.matches?.(selector)) return root;
  return root?.querySelector?.(selector) ?? null;
}

export function findConfigTab(root) {
  return findTab(root, "advanced") ?? findTab(root, "details");
}

export function getSheetRoot(sheet, html) {
  return elementFromHtmlLike(html) ?? elementFromHtmlLike(sheet?.element);
}

function isEditable(sheet, item) {
  return sheet?.isSafeEditable ?? sheet?.isEditable ?? sheet?.editable ?? item?.isOwner ?? false;
}

function inputValues(item) {
  return getItemModifierFormulas(item);
}

function localize(key) {
  return game.i18n.localize(key);
}

export async function updateModifier(item, key, rawValue) {
  if (!MODIFIER_KEYS.includes(key)) return;

  const formula = normalizeModifierFormula(rawValue);
  const modifiers = getItemModifierFormulas(item);

  if (!isZeroModifierFormula(formula)) {
    modifiers[key] = formula;
  } else {
    delete modifiers[key];
  }

  const configured = Object.fromEntries(
    Object.entries(modifiers).filter(([, value]) => !isZeroModifierFormula(value)),
  );

  // Clear the object first so removed values and legacy keys cannot survive
  // Foundry's recursive flag-object merge behavior.
  await unsetFlagData(item, MODULE_ID, MODIFIER_FLAG);

  if (Object.keys(configured).length > 0) {
    await setFlagData(item, MODULE_ID, MODIFIER_FLAG, configured);
  }
}

async function saveVisibleModifierSelection(
  item,
  selectedKeys,
  _sheet = null,
  { updateOptions = {} } = {},
) {
  const selected = new Set(selectedKeys.filter((key) => MODIFIER_KEYS.includes(key)));
  const modifiers = getItemModifierFormulas(item);
  const configured = Object.fromEntries(
    Object.entries(modifiers)
      .filter(([key, value]) => selected.has(key) && !isZeroModifierFormula(value)),
  );

  await setItemSheetUiSelection(item, UI_FEATURE_KEY, [...selected], updateOptions);

  // Clear unselected modifier values so hidden controls cannot keep applying
  // a mechanical effect that the picker no longer shows.
  await unsetFlagData(item, MODULE_ID, MODIFIER_FLAG, updateOptions);

  if (Object.keys(configured).length > 0) {
    await setFlagData(item, MODULE_ID, MODIFIER_FLAG, configured, updateOptions);
  }
}

function buildField(config, value) {
  const group = document.createElement("div");
  group.className = "form-group";

  const label = document.createElement("label");
  label.textContent = localize(config.label);

  const fields = document.createElement("div");
  fields.className = "form-fields";

  const input = document.createElement("input");
  input.className = "formula";
  input.type = "text";
  input.inputMode = "text";
  input.autocomplete = "off";
  input.name = `flags.${MODULE_ID}.${MODIFIER_FLAG}.${config.key}`;
  input.spellcheck = false;
  input.placeholder = "0";
  input.value = value;
  input.dataset.pf1PhmKey = config.key;

  const units = document.createElement("span");
  units.className = "units";
  units.textContent = "%";

  fields.append(input, units);
  group.append(label, fields);
  return group;
}

function previewOutput(input) {
  return input?.parentElement?.querySelector?.(
    ".lil-resolved-formula, .pf1-phm-resolved-formula",
  ) ?? null;
}

function setFormulaPreview(input, preview, { replaceExternal = false } = {}) {
  const existing = previewOutput(input);
  const isLittleHelperOutput =
    existing?.classList?.contains?.("lil-resolved-formula") ||
    String(existing?.className ?? "")
      .split(/\s+/)
      .includes("lil-resolved-formula");
  if (isLittleHelperOutput) {
    if (!replaceExternal) return;
    existing.remove();
  } else {
    existing?.remove?.();
  }

  if (!preview?.formula || !preview.dynamic) return;

  const output = document.createElement("output");
  output.className = "pf1-phm-resolved-formula";
  if (preview.error) {
    output.classList.add("invalid");
    output.dataset.tooltip = preview.error.message ?? String(preview.error);
    output.textContent = "= ?";
  } else {
    output.textContent = `= ${preview.total}`;
  }
  input.after(output);
}

export function refreshFormulaPreviews(
  section,
  item,
  { replaceExternal = false } = {},
) {
  const inputs = [
    ...section.querySelectorAll("input[data-pf1-phm-key]"),
  ].filter((input) => replaceExternal || !previewOutput(input));
  if (inputs.length === 0) return;

  const formulas = Object.fromEntries(
    inputs.map((input) => [
      input.dataset.pf1PhmKey,
      input.value,
    ]),
  );
  const keys = inputs.map((input) => input.dataset.pf1PhmKey);
  const previews = evaluateModifierFormulaPreviews(
    formulas,
    item,
    item?.actor,
    keys,
  );

  for (const input of inputs) {
    setFormulaPreview(
      input,
      previews[input.dataset.pf1PhmKey],
      { replaceExternal },
    );
  }
}

function getVisibleFields(item) {
  const values = inputValues(item);
  const uiSelection = getItemSheetUiSelection(item, UI_FEATURE_KEY);
  const selectedKeys = new Set(
    isItemSheetUiSelectionAuthoritative(item, UI_FEATURE_KEY)
      ? uiSelection
      : [
        ...uiSelection,
        ...MODIFIER_KEYS.filter((key) => !isZeroModifierFormula(values[key])),
      ],
  );
  const actorFields = ACTOR_FIELD_CONFIG.filter((field) => selectedKeys.has(field.key));
  const itemFields = ITEM_FIELD_CONFIG.filter((field) => {
    if (field.buffOnly && item?.type !== "buff") return false;
    return selectedKeys.has(field.key);
  });

  return { actorFields, itemFields, values };
}

export function buildConfigSection(item, { includeEmpty = false } = {}) {
  const { actorFields, itemFields, values } = getVisibleFields(item);
  if (!includeEmpty && actorFields.length === 0 && itemFields.length === 0) return null;

  const section = document.createElement("div");
  section.className = "pf1-ds-feature-section pf1-phm-config";
  section.dataset.pf1PhmConfig = "";

  const header = document.createElement("h2");
  header.className = "pf1-ds-feature-header bonus-header";
  header.textContent = localize("PF1PHM.Section.Title");
  section.append(header);

  for (const field of actorFields) {
    section.append(buildField(field, values[field.key]));
  }

  for (const field of itemFields) {
    section.append(buildField(field, values[field.key]));
  }

  return section;
}

export function insertConfigSection(target, section) {
  if (target.matches?.('.tab.advanced[data-group="primary"]')) {
    target.append(section);
    return;
  }

  if (target.matches?.('.tab.details[data-group="primary"]')) {
    const nativeAdvancedHeader = [...target.querySelectorAll(":scope > h3.form-header")]
      .find((header) => header.textContent?.trim() === localize("PF1.Advanced"));

    if (nativeAdvancedHeader) nativeAdvancedHeader.before(section);
    else target.append(section);
  }
}

function getPickerGroups(item) {
  const values = inputValues(item);
  const selected = new Set([
    ...getItemSheetUiSelection(item, UI_FEATURE_KEY),
    ...MODIFIER_KEYS.filter((key) => !isZeroModifierFormula(values[key])),
  ]);
  const isBuff = item?.type === "buff";
  const optionData = (field) => ({
    key: field.key,
    label: localize(field.label),
    checked: selected.has(field.key),
  });

  return [
    {
      label: localize("PF1PHM.Section.Title"),
      options: [
        ...ACTOR_FIELD_CONFIG.map(optionData),
        ...ITEM_FIELD_CONFIG
          .filter((field) => !field.buffOnly || isBuff)
          .map(optionData),
      ],
    },
  ];
}

function activateConfigListeners(section, sheet, item) {
  const editable = isEditable(sheet, item);

  for (const input of section.querySelectorAll("input[data-pf1-phm-key]")) {
    input.disabled = !editable;
    input.readOnly = !editable;

    if (!editable) continue;
    let previewScheduled = false;
    input.addEventListener("input", () => {
      if (previewScheduled) return;
      previewScheduled = true;

      const refresh = () => {
        previewScheduled = false;
        refreshFormulaPreviews(input.parentElement, item, {
          replaceExternal: true,
        });
      };
      if (typeof globalThis.requestAnimationFrame === "function") {
        globalThis.requestAnimationFrame(refresh);
      } else {
        globalThis.queueMicrotask(refresh);
      }
    });

    input.addEventListener("change", async (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();

      const key = event.currentTarget.dataset.pf1PhmKey;
      try {
        await updateModifier(item, key, event.currentTarget.value);
      } catch (error) {
        console.error(`${MODULE_TITLE} | Failed to update item modifier.`, error);
        ui.notifications?.error?.("PF1PHM.Errors.UpdateFailed", { localize: true });
      }
    });
  }

  // Little Helper runs from the same render cycle and gets first choice.
  // Fill only unresolved fields once all synchronous render hooks have run.
  globalThis.queueMicrotask(() => {
    if (section.isConnected === false) return;
    refreshFormulaPreviews(section, item);
  });
}

export const phmItemSheetProvider = {
  id: UI_FEATURE_KEY,
  buildContent: buildConfigSection,
  activateContent: activateConfigListeners,
  getPickerGroups,
  saveSelection: saveVisibleModifierSelection,
};

export function injectBuffConfig(sheet, html) {
  return undefined;
}

export function registerItemSheetHooks() {
  return registerDamageSuiteItemSheetProvider(phmItemSheetProvider);
}

registerDamageSuiteItemSheetProvider(phmItemSheetProvider);
