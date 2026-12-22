import {
  buildSuiteEmptyTrigger,
  buildSuiteHeader,
  beginItemSheetUiSelectionCommit,
  localize,
  makeElement,
  showItemSheetFeaturePicker,
} from "./item-sheet-ui.js";

const SECTION_SELECTOR = "[data-pf1-damage-suite-config]";
const PICKER_DATASET = "pf1DamageSuitePicker";
const providers = [];
let hooksRegistered = false;

function pickerSelector() {
  return `[data-${PICKER_DATASET.replaceAll(/[A-Z]/g, (match) => `-${match.toLowerCase()}`)}]`;
}

function prefixedKey(providerId, key) {
  return `${providerId}:${key}`;
}

function splitPrefixedKey(value) {
  const text = String(value ?? "");
  const index = text.indexOf(":");
  if (index < 1) return null;
  return {
    providerId: text.slice(0, index),
    key: text.slice(index + 1),
  };
}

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
  const selectors = [
    `.tab.${tabName}[data-group="primary"]`,
    `.tab[data-tab="${tabName}"]`,
  ];

  for (const selector of selectors) {
    if (root?.matches?.(selector)) return root;
    const found = root?.querySelector?.(selector);
    if (found) return found;
  }
  return null;
}

export function findDamageSuiteTab(root) {
  return findTab(root, "advanced") ?? findTab(root, "details");
}

export function getSheetRoot(sheet, html) {
  return (
    elementFromHtmlLike(html) ??
    elementFromHtmlLike(sheet?.element) ??
    elementFromHtmlLike(sheet?.window?.content) ??
    elementFromHtmlLike(sheet?.form)
  );
}

function isItemDocument(item, sheet) {
  if (!item) return false;
  return (
    sheet?.item === item ||
    item.documentName === "Item" ||
    item.constructor?.documentName === "Item"
  );
}

function isEditable(sheet, item) {
  return sheet?.isEditable ?? sheet?.editable ?? item?.isOwner ?? false;
}

function applicableProviders(item, sheet) {
  return providers.filter((provider) => provider?.isApplicable?.(item, sheet) !== false);
}

function buildPickerGroups(item, sheet) {
  return applicableProviders(item, sheet)
    .flatMap((provider) => (provider.getPickerGroups?.(item, sheet) ?? [])
      .map((group) => ({
        ...group,
        options: (group.options ?? []).map((option) => ({
          ...option,
          key: prefixedKey(provider.id, option.key),
        })),
      })))
    .filter((group) => group.options.length > 0);
}

function selectedKeysByProvider(selectedKeys) {
  const selected = new Map();
  for (const value of selectedKeys) {
    const split = splitPrefixedKey(value);
    if (!split) continue;
    if (!selected.has(split.providerId)) selected.set(split.providerId, []);
    selected.get(split.providerId).push(split.key);
  }
  return selected;
}

function buildFeatureList(item, sheet) {
  const list = makeElement("div", "pf1-ds-feature-list");

  for (const provider of applicableProviders(item, sheet)) {
    const feature = provider.buildContent?.(item, sheet);
    if (!feature) continue;
    provider.activateContent?.(feature, sheet, item);
    list.append(feature);
  }

  return list;
}

export function buildDamageSuiteSection(item, sheet) {
  const section = makeElement("div", "pf1-damage-suite-config");
  section.dataset.pf1DamageSuiteConfig = "";

  section.append(buildSuiteHeader({
    title: localize("PF1DamageSuite.Section.Title"),
    iconClass: "fas fa-dice-d20",
    pickerDataset: PICKER_DATASET,
    tooltip: localize("PF1DamageSuite.Actions.Configure"),
  }));

  const featureList = buildFeatureList(item, sheet);
  if (featureList.childElementCount > 0) {
    section.append(featureList);
  } else {
    section.append(buildSuiteEmptyTrigger({
      text: localize("PF1DamageSuite.Section.Empty"),
      pickerDataset: PICKER_DATASET,
    }));
  }

  return section;
}

function replaceDamageSuiteSection(section, sheet, item) {
  const root = getSheetRoot(sheet);
  const currentSection = root?.querySelector?.(SECTION_SELECTOR) ?? section;
  const nextSection = buildDamageSuiteSection(item, sheet);
  activateDamageSuiteSection(nextSection, sheet, item);

  if (currentSection?.replaceWith) {
    currentSection.replaceWith(nextSection);
  } else {
    const target = findDamageSuiteTab(root);
    if (target) insertDamageSuiteSection(target, nextSection);
  }

  return nextSection;
}

function openDamageSuitePicker(section, sheet, item) {
  const groups = buildPickerGroups(item, sheet);
  showItemSheetFeaturePicker({
    title: `${localize("PF1DamageSuite.Section.Title")} - ${item?.name ?? ""}`,
    groups,
    width: 780,
    onConfirm: async (selectedKeys) => {
      const selected = selectedKeysByProvider(selectedKeys);
      const providerList = applicableProviders(item, sheet);
      const releaseSelectionCommit = beginItemSheetUiSelectionCommit(
        item,
        new Map(providerList.map((provider) => [
          provider.id,
          selected.get(provider.id) ?? [],
        ])),
      );

      try {
        for (const provider of providerList) {
          try {
            await provider.saveSelection?.(
              item,
              selected.get(provider.id) ?? [],
              sheet,
              { updateOptions: { render: false } },
            );
          } catch (error) {
            console.error(`PF1 Damage Suite | Failed to update ${provider.label ?? provider.id} item sheet selection.`, error);
            globalThis.ui?.notifications?.error?.("PF1DamageSuite.Errors.UpdateFailed", { localize: true });
          }
        }
        replaceDamageSuiteSection(section, sheet, item);
      } finally {
        releaseSelectionCommit();
      }
    },
  });
}

export function activateDamageSuiteSection(section, sheet, item) {
  const editable = isEditable(sheet, item);
  for (const button of section.querySelectorAll(pickerSelector())) {
    button.hidden = !editable;
    if (!editable) continue;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      openDamageSuitePicker(section, sheet, item);
    });
  }
}

export function insertDamageSuiteSection(target, section) {
  if (target.matches?.('.tab.advanced[data-group="primary"]') || target.matches?.('.tab[data-tab="advanced"]')) {
    const rollBonuses = target.querySelector?.("#ckl-roll-bonus-container");
    if (rollBonuses) {
      rollBonuses.after(section);
      return;
    }

    const flags = target.querySelector?.(".tags") ?? target.querySelector?.(".flags");
    if (flags) {
      flags.before(section);
      return;
    }

    target.append(section);
    return;
  }

  if (target.matches?.('.tab.details[data-group="primary"]') || target.matches?.('.tab[data-tab="details"]')) {
    const nativeAdvancedHeader = [...target.querySelectorAll(":scope > h3.form-header")]
      .find((header) => header.textContent?.trim() === localize("PF1.Advanced"));

    if (nativeAdvancedHeader) nativeAdvancedHeader.before(section);
    else target.append(section);
  }
}

export function injectDamageSuiteConfig(sheet, html) {
  const item = sheet?.item ?? sheet?.document ?? sheet?.object;
  if (!isItemDocument(item, sheet)) return;

  const root = getSheetRoot(sheet, html);
  const target = findDamageSuiteTab(root);
  if (!target || target.querySelector(SECTION_SELECTOR)) return;

  const section = buildDamageSuiteSection(item, sheet);
  activateDamageSuiteSection(section, sheet, item);
  insertDamageSuiteSection(target, section);
}

export function registerDamageSuiteItemSheetProvider(provider) {
  if (!provider?.id) return false;
  const existing = providers.findIndex((registered) => registered.id === provider.id);
  if (existing >= 0) providers.splice(existing, 1, provider);
  else providers.push(provider);
  return true;
}

export function registerDamageSuiteItemSheetHooks() {
  if (hooksRegistered) return false;
  globalThis.Hooks?.on("renderItemSheet", injectDamageSuiteConfig);
  globalThis.Hooks?.on("renderItemSheetPF", injectDamageSuiteConfig);
  globalThis.Hooks?.on("renderItemSheetV2", injectDamageSuiteConfig);
  globalThis.Hooks?.on("renderApplicationV1", injectDamageSuiteConfig);
  hooksRegistered = true;
  return true;
}
