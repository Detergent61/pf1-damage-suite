import { getFlagData, setFlagData, unsetFlagData } from "./flags.js";
import { SUITE_MODULE_ID } from "./module-ids.js";

export const ITEM_SHEET_UI_FLAG = "itemSheetUi";

const localSelections = new WeakMap();
const authoritativeSelections = new WeakMap();

function uniqueStrings(values) {
  const keys = [];
  for (const value of Array.isArray(values) ? values : []) {
    const key = String(value ?? "").trim();
    if (!key || keys.includes(key)) continue;
    keys.push(key);
  }
  return keys;
}

function getLocalFeatureSelections(item) {
  if (!item || (typeof item !== "object" && typeof item !== "function")) return null;
  return localSelections.get(item) ?? null;
}

function setLocalFeatureSelection(item, featureKey, selectedKeys) {
  if (!item || (typeof item !== "object" && typeof item !== "function")) return;
  const current = { ...(localSelections.get(item) ?? {}) };
  current[featureKey] = uniqueStrings(selectedKeys);
  localSelections.set(item, current);
}

function normalizeFeatureSelectionMap(selectionsByFeature) {
  const entries = selectionsByFeature instanceof Map
    ? selectionsByFeature.entries()
    : Object.entries(selectionsByFeature ?? {});

  return Object.fromEntries(
    [...entries].map(([featureKey, selectedKeys]) => [
      featureKey,
      uniqueStrings(selectedKeys),
    ]),
  );
}

export function beginItemSheetUiSelectionCommit(item, selectionsByFeature) {
  if (!item || (typeof item !== "object" && typeof item !== "function")) {
    return () => {};
  }

  const normalized = normalizeFeatureSelectionMap(selectionsByFeature);
  authoritativeSelections.set(item, normalized);
  for (const [featureKey, selectedKeys] of Object.entries(normalized)) {
    setLocalFeatureSelection(item, featureKey, selectedKeys);
  }

  return () => {
    if (authoritativeSelections.get(item) === normalized) {
      authoritativeSelections.delete(item);
    }
  };
}

export function isItemSheetUiSelectionAuthoritative(item, featureKey) {
  return Object.prototype.hasOwnProperty.call(
    authoritativeSelections.get(item) ?? {},
    featureKey,
  );
}

export function getItemSheetUiSelection(item, featureKey) {
  const local = getLocalFeatureSelections(item);
  if (Object.prototype.hasOwnProperty.call(local ?? {}, featureKey)) {
    return uniqueStrings(local[featureKey]);
  }

  const stored = getFlagData(item, SUITE_MODULE_ID, ITEM_SHEET_UI_FLAG);
  return uniqueStrings(stored?.[featureKey]);
}

export async function setItemSheetUiSelection(item, featureKey, selectedKeys, options = {}) {
  const normalized = uniqueStrings(selectedKeys);
  setLocalFeatureSelection(item, featureKey, normalized);

  const stored = getFlagData(item, SUITE_MODULE_ID, ITEM_SHEET_UI_FLAG);
  const next = stored && typeof stored === "object" && !Array.isArray(stored)
    ? { ...stored }
    : {};

  if (normalized.length > 0) next[featureKey] = normalized;
  else delete next[featureKey];

  if (Object.keys(next).length > 0) {
    await setFlagData(item, SUITE_MODULE_ID, ITEM_SHEET_UI_FLAG, next, options);
  } else {
    await unsetFlagData(item, SUITE_MODULE_ID, ITEM_SHEET_UI_FLAG, options);
  }
}

export function localize(key) {
  return globalThis.game?.i18n?.localize?.(key) ?? key;
}

export function makeElement(tagName, className = "") {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  return element;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function elementFromHtmlLike(html) {
  const HTMLElementCtor = globalThis.HTMLElement;
  if (HTMLElementCtor && html instanceof HTMLElementCtor) return html;
  if (Array.isArray(html)) return elementFromHtmlLike(html[0]);
  if (html?.jquery) return elementFromHtmlLike(html[0]);
  if (HTMLElementCtor && html?.[0] instanceof HTMLElementCtor) return html[0];
  if (typeof html?.querySelector === "function") return html;
  return null;
}

function renderPickerOption(option) {
  const checked = option.checked ? " checked" : "";
  const disabled = option.disabled ? " disabled" : "";
  const tooltip = option.tooltip
    ? ` data-tooltip="${escapeHtml(option.tooltip)}"`
    : "";
  return `
    <label class="pf1-ds-picker-option"${tooltip} data-pf1-suite-search-text="${escapeHtml(`${option.label} ${option.tooltip ?? ""}`)}">
      <input type="checkbox" data-pf1-suite-picker-key="${escapeHtml(option.key)}"${checked}${disabled}>
      <span>${escapeHtml(option.label)}</span>
    </label>
  `;
}

function renderPickerGroup(group) {
  const options = group.options?.map(renderPickerOption).join("") ?? "";
  return `
    <section class="pf1-ds-picker-group">
      <h2>${escapeHtml(group.label)}</h2>
      <div class="pf1-ds-picker-options">${options}</div>
    </section>
  `;
}

function activatePickerSearch(root) {
  const input = root?.querySelector?.("[data-pf1-suite-picker-filter]");
  if (!input) return;

  input.addEventListener("input", () => {
    const query = String(input.value ?? "").trim().toLocaleLowerCase();
    for (const option of root.querySelectorAll("[data-pf1-suite-search-text]")) {
      const text = String(option.dataset.pf1SuiteSearchText ?? "").toLocaleLowerCase();
      option.classList.toggle("un-searched", !!query && !text.includes(query));
      option.classList.toggle("searched", !!query && text.includes(query));
    }
  });
}

function selectedKeysFromRoot(root) {
  return [...root.querySelectorAll("[data-pf1-suite-picker-key]:checked")]
    .map((input) => input.dataset.pf1SuitePickerKey)
    .filter(Boolean);
}

export function showItemSheetFeaturePicker({
  title,
  groups,
  onConfirm,
  width = 640,
  classes = [],
} = {}) {
  const content = `
    <form class="pf1 pf1-damage-suite-picker">
      <div class="pf1-ds-picker-search">
        <i class="fas fa-magnifying-glass"></i>
        <input type="search" data-pf1-suite-picker-filter autocomplete="off">
      </div>
      <div class="pf1-ds-picker-body">
        ${(groups ?? []).map(renderPickerGroup).join("")}
      </div>
    </form>
  `;

  if (typeof globalThis.Dialog !== "function") {
    console.error("PF1 Damage Suite | Foundry Dialog is not available for the item sheet picker.");
    return null;
  }

  return new Dialog(
    {
      title,
      content,
      buttons: {
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: localize("PF1DamageSuite.Actions.Cancel"),
        },
        ok: {
          icon: '<i class="fas fa-save"></i>',
          label: localize("PF1DamageSuite.Actions.Confirm"),
          callback: async (html) => {
            const root = elementFromHtmlLike(html);
            if (!root) return;
            await onConfirm?.(selectedKeysFromRoot(root));
          },
        },
      },
      default: "ok",
      render: (html) => activatePickerSearch(elementFromHtmlLike(html)),
    },
    {
      width,
      classes: ["pf1-damage-suite-picker-app", ...classes],
    },
  ).render(true);
}

export function buildSuiteHeader({
  title,
  iconClass,
  pickerDataset,
  tooltip = localize("PF1DamageSuite.Actions.Configure"),
} = {}) {
  const header = makeElement("h3", "form-header pf1-ds-sheet-header");

  const iconLink = makeElement("a", "header-icon");
  const icon = makeElement("i", iconClass);
  iconLink.append(icon);
  const titleNode = document.createTextNode(` ${title}`);

  const button = makeElement("a", "settings settings-button pf1-ds-settings-button");
  button.dataset[pickerDataset] = "";
  button.dataset.tooltip = tooltip;
  button.title = tooltip;

  const buttonIcon = makeElement("i", "fas fa-sliders");
  button.append(buttonIcon);

  header.append(iconLink, titleNode, button);
  return header;
}

export function buildSuiteEmptyTrigger({ text, pickerDataset } = {}) {
  const group = makeElement("div", "settings form-group pf1-ds-config-trigger");
  group.dataset[pickerDataset] = "";

  const label = document.createElement("label");
  const link = document.createElement("a");
  link.textContent = `${text} `;
  const icon = makeElement("i", "fas fa-sliders");
  link.append(icon);
  label.append(link);
  group.append(label);
  return group;
}
