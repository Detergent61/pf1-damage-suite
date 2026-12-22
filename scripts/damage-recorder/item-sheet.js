import {
  CONFIG_FLAG,
  MODULE_ID,
  MODULE_TITLE,
  RECORD_INCOMING,
  RECORD_OUTGOING,
  RECORDING_TARGET_SELF,
  RESET_AFTER_DOT,
  RESET_ACTION,
  RESET_CONDITIONS,
  RESET_NEVER,
  RESET_REST,
  RESET_TURN_END,
  RESET_TURN_START,
} from "./constants.js";
import {
  actionConfigFromInput,
  getDirectionRecorderConfig,
  getActionChoices,
  getRecordingTargetChoiceLabel,
  getRecordingTargetChoices,
  getRecorderConfig,
  normalizeRecorderConfig,
  normalizeUuidList,
  serializeRecorderConfig,
} from "./config.js";
import {
  getActorUuid,
  getItemRecordedDamage,
  invalidateActorRollData,
  resetItemRecordedDamage,
} from "./state.js";
import { getFlagData, setFlagData, unsetFlagData } from "../shared/flags.js";
import {
  getItemSheetUiSelection,
  isItemSheetUiSelectionAuthoritative,
  setItemSheetUiSelection,
} from "../shared/item-sheet-ui.js";
import { registerDamageSuiteItemSheetProvider } from "../shared/damage-suite-item-sheet.js";

const UI_FEATURE_KEY = "damageRecorder";
const SOURCE_LINK_ID = "pf1-source-link";
const SOURCE_LINK_FLAG = "sourceActor";
const RECORDING_TARGET_FIELD = "allowedRecordingTargetUuids";
const DIRECTION_DETAILS = Object.freeze({
  [RECORD_INCOMING]: {
    sectionKey: "PF1DamageRecorder.Section.Incoming",
    enabledKey: "PF1DamageRecorder.Fields.EnabledIncoming",
    currentKey: "PF1DamageRecorder.Fields.CurrentIncoming",
    resetKey: "PF1DamageRecorder.Fields.ResetIncoming",
    actionKey: "PF1DamageRecorder.Fields.ActionIncoming",
    allowedKey: "allowedSourceUuids",
    allowedLabelKey: "PF1DamageRecorder.Fields.AllowedSources",
    allowedTooltipKey: "PF1DamageRecorder.Tooltips.AllowedSources",
    allowedPlaceholderKey: "PF1DamageRecorder.Placeholders.AllowedSources",
    anyAllowedKey: "PF1DamageRecorder.Placeholders.AnySource",
    currentTooltipKey: "PF1DamageRecorder.Tooltips.CurrentIncoming",
  },
  [RECORD_OUTGOING]: {
    sectionKey: "PF1DamageRecorder.Section.Outgoing",
    enabledKey: "PF1DamageRecorder.Fields.EnabledOutgoing",
    currentKey: "PF1DamageRecorder.Fields.CurrentOutgoing",
    resetKey: "PF1DamageRecorder.Fields.ResetOutgoing",
    actionKey: "PF1DamageRecorder.Fields.ActionOutgoing",
    allowedKey: "allowedTargetUuids",
    allowedLabelKey: "PF1DamageRecorder.Fields.AllowedTargets",
    allowedTooltipKey: "PF1DamageRecorder.Tooltips.AllowedTargets",
    allowedPlaceholderKey: "PF1DamageRecorder.Placeholders.AllowedTargets",
    anyAllowedKey: "PF1DamageRecorder.Placeholders.AnyTarget",
    recordingTargetLabelKey: "PF1DamageRecorder.Fields.AllowedRecordingTargets",
    recordingTargetTooltipKey: "PF1DamageRecorder.Tooltips.AllowedRecordingTargets",
    recordingTargetPlaceholderKey: "PF1DamageRecorder.Placeholders.AllowedRecordingTargets",
    anyRecordingTargetKey: "PF1DamageRecorder.Placeholders.AnyRecordingTarget",
    currentTooltipKey: "PF1DamageRecorder.Tooltips.CurrentOutgoing",
  },
});

export function elementFromHtmlLike(html) {
  const HTMLElementCtor = globalThis.HTMLElement;
  if (HTMLElementCtor && html instanceof HTMLElementCtor) return html;
  if (Array.isArray(html)) return elementFromHtmlLike(html[0]);
  if (html?.jquery) return elementFromHtmlLike(html[0]);
  if (HTMLElementCtor && html?.[0] instanceof HTMLElementCtor) return html[0];
  if (typeof html?.querySelector === "function") return html;
  return null;
}

export function findAdvancedTab(root) {
  const selectors = [
    '.tab.advanced[data-group="primary"]',
    '.tab[data-tab="advanced"]',
  ];

  for (const selector of selectors) {
    if (root?.matches?.(selector)) return root;
    const found = root?.querySelector?.(selector);
    if (found) return found;
  }
  return null;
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

function localize(key) {
  return globalThis.game?.i18n?.localize?.(key) ?? key;
}

function makeElement(tagName, className = "") {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  return element;
}

function buildFormGroup(labelKey, field) {
  const group = makeElement("div", "form-group");

  const label = document.createElement("label");
  label.textContent = localize(labelKey);

  const fields = makeElement("div", "form-fields");
  fields.append(field);

  group.append(label, fields);
  return group;
}

function directionDetails(direction) {
  return DIRECTION_DETAILS[direction] ?? DIRECTION_DETAILS[RECORD_INCOMING];
}

function directionFieldName(direction, field) {
  return direction === RECORD_OUTGOING
    ? `flags.${MODULE_ID}.${CONFIG_FLAG}.outgoing.${field}`
    : `flags.${MODULE_ID}.${CONFIG_FLAG}.${field}`;
}

function directionFieldSelector(field, direction) {
  return `[data-pf1-dr-field="${field}"][data-pf1-dr-direction="${direction}"]`;
}

function buildEnabledField(config, direction) {
  const details = directionDetails(direction);
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.name = directionFieldName(direction, "enabled");
  checkbox.checked = config.enabled;
  checkbox.dataset.pf1DrField = "enabled";
  checkbox.dataset.pf1DrDirection = direction;
  return buildFormGroup(details.enabledKey, checkbox);
}

function buildCurrentField(item, direction) {
  const details = directionDetails(direction);
  const fragment = document.createDocumentFragment();

  const output = makeElement("output", "pf1-dr-current");
  output.dataset.pf1DrCurrent = "";
  output.dataset.pf1DrDirection = direction;
  output.dataset.actorUuid = getActorUuid(item.actor);
  output.dataset.itemId = item.id ?? "";
  output.dataset.tooltip = localize(details.currentTooltipKey);
  output.textContent = String(getItemRecordedDamage(item, { direction }));

  const resetButton = makeElement("button", "pf1-dr-reset");
  resetButton.type = "button";
  resetButton.dataset.pf1DrResetNow = "";
  resetButton.dataset.pf1DrDirection = direction;
  resetButton.dataset.tooltip = localize("PF1DamageRecorder.Actions.ResetNow");

  const icon = makeElement("i", "fa-solid fa-rotate-left");
  icon.setAttribute("inert", "");
  resetButton.append(icon);

  fragment.append(output, resetButton);
  return buildFormGroup(details.currentKey, fragment);
}

function buildResetCheckbox(value, labelKey, checked, direction) {
  const label = makeElement("label", "checkbox");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.value = value;
  checkbox.checked = checked;
  checkbox.dataset.pf1DrField = "reset";
  checkbox.dataset.pf1DrDirection = direction;
  checkbox.dataset.pf1DrResetCondition = value;

  label.append(checkbox, document.createTextNode(` ${localize(labelKey)}`));
  return label;
}

function buildResetField(config, direction) {
  const details = directionDetails(direction);
  const wrapper = makeElement("div", "pf1-dr-reset-options");
  wrapper.dataset.pf1DrDirection = direction;
  const resets = new Set(config.resets);

  wrapper.append(
    buildResetCheckbox(
      RESET_NEVER,
      "PF1DamageRecorder.ResetModes.Never",
      resets.size === 0,
      direction,
    ),
    buildResetCheckbox(
      RESET_TURN_START,
      "PF1DamageRecorder.ResetModes.TurnStart",
      resets.has(RESET_TURN_START),
      direction,
    ),
    buildResetCheckbox(
      RESET_TURN_END,
      "PF1DamageRecorder.ResetModes.TurnEnd",
      resets.has(RESET_TURN_END),
      direction,
    ),
    buildResetCheckbox(
      RESET_AFTER_DOT,
      "PF1DamageRecorder.ResetModes.AfterDot",
      resets.has(RESET_AFTER_DOT),
      direction,
    ),
    buildResetCheckbox(
      RESET_REST,
      "PF1DamageRecorder.ResetModes.Rest",
      resets.has(RESET_REST),
      direction,
    ),
    buildResetCheckbox(
      RESET_ACTION,
      "PF1DamageRecorder.ResetModes.Action",
      resets.has(RESET_ACTION),
      direction,
    ),
  );

  return buildFormGroup(details.resetKey, wrapper);
}

function buildActionField(item, config, direction) {
  const details = directionDetails(direction);
  const input = document.createElement("input");
  const listId = `pf1-dr-actions-${direction}-${item.id ?? globalThis.foundry?.utils?.randomID?.() ?? "item"}`;
  input.type = "text";
  input.name = directionFieldName(direction, "action");
  input.value = config.actionUuid || config.actionTag;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = localize("PF1DamageRecorder.Placeholders.Action");
  input.dataset.pf1DrField = "action";
  input.dataset.pf1DrDirection = direction;
  input.dataset.tooltip = localize("PF1DamageRecorder.Tooltips.Action");
  input.setAttribute("list", listId);

  const dataList = document.createElement("datalist");
  dataList.id = listId;
  const listedTags = new Set();
  for (const choice of getActionChoices(item)) {
    if (choice.tag && !listedTags.has(choice.tag)) {
      listedTags.add(choice.tag);
      const tagOption = document.createElement("option");
      tagOption.value = choice.tag;
      tagOption.label = `${choice.label} (tag)`;
      dataList.append(tagOption);
    } else if (!choice.tag) {
      const uuidOption = document.createElement("option");
      uuidOption.value = choice.uuid;
      uuidOption.label = `${choice.label} (UUID)`;
      dataList.append(uuidOption);
    }
  }

  const fragment = document.createDocumentFragment();
  fragment.append(input, dataList);

  const group = buildFormGroup(details.actionKey, fragment);
  group.dataset.pf1DrActionRow = "";
  group.dataset.pf1DrDirection = direction;
  group.classList.toggle("pf1-dr-hidden", !config.resets.includes(RESET_ACTION));
  return group;
}

function buildAllowedActorsField(config, direction) {
  const details = directionDetails(direction);
  const wrapper = makeElement("div", "pf1-dr-source-picker");
  wrapper.dataset.pf1DrSourcePicker = "";
  wrapper.dataset.pf1DrDirection = direction;
  wrapper.dataset.pf1DrSourceType = "actor";
  wrapper.dataset.pf1DrSourceField = details.allowedKey;
  wrapper.dataset.pf1DrSourceEmptyKey = details.anyAllowedKey;
  wrapper.dataset.tooltip = localize(details.allowedTooltipKey);

  const hidden = document.createElement("input");
  hidden.type = "hidden";
  hidden.name = directionFieldName(direction, details.allowedKey);
  hidden.value = config[details.allowedKey].join("\n");
  hidden.dataset.pf1DrField = details.allowedKey;
  hidden.dataset.pf1DrDirection = direction;

  const list = makeElement("div", "pf1-dr-source-list");
  list.dataset.pf1DrSourceList = "";

  const addRow = makeElement("div", "pf1-dr-source-add");
  const input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = localize(details.allowedPlaceholderKey);
  input.dataset.pf1DrSourceInput = "";

  const addButton = makeElement("button", "pf1-dr-source-add-button");
  addButton.type = "button";
  addButton.dataset.pf1DrAddSource = "";
  addButton.dataset.tooltip = localize("PF1DamageRecorder.Actions.AddSource");
  const icon = makeElement("i", "fa-solid fa-plus");
  icon.setAttribute("inert", "");
  addButton.append(icon);

  addRow.append(input, addButton);
  wrapper.append(hidden, list, addRow);

  setAllowedSourceValues(wrapper, config[details.allowedKey]);
  return buildFormGroup(details.allowedLabelKey, wrapper);
}

function buildAllowedRecordingTargetsField(item, config) {
  const details = directionDetails(RECORD_OUTGOING);
  const wrapper = makeElement("div", "pf1-dr-source-picker");
  const listId = `pf1-dr-recording-targets-${item.id ?? globalThis.foundry?.utils?.randomID?.() ?? "item"}`;
  wrapper.dataset.pf1DrSourcePicker = "";
  wrapper.dataset.pf1DrDirection = RECORD_OUTGOING;
  wrapper.dataset.pf1DrSourceType = "recordingTarget";
  wrapper.dataset.pf1DrSourceField = RECORDING_TARGET_FIELD;
  wrapper.dataset.pf1DrSourceEmptyKey = details.anyRecordingTargetKey;
  wrapper.dataset.tooltip = localize(details.recordingTargetTooltipKey);
  wrapper._pf1DrItem = item;

  const hidden = document.createElement("input");
  hidden.type = "hidden";
  hidden.name = directionFieldName(RECORD_OUTGOING, RECORDING_TARGET_FIELD);
  hidden.value = config.allowedRecordingTargetUuids.join("\n");
  hidden.dataset.pf1DrField = RECORDING_TARGET_FIELD;
  hidden.dataset.pf1DrDirection = RECORD_OUTGOING;

  const list = makeElement("div", "pf1-dr-source-list");
  list.dataset.pf1DrSourceList = "";

  const addRow = makeElement("div", "pf1-dr-source-add");
  const input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = localize(details.recordingTargetPlaceholderKey);
  input.dataset.pf1DrSourceInput = "";
  input.setAttribute("list", listId);

  const addButton = makeElement("button", "pf1-dr-source-add-button");
  addButton.type = "button";
  addButton.dataset.pf1DrAddSource = "";
  addButton.dataset.tooltip = localize("PF1DamageRecorder.Actions.AddRecordingTarget");
  const icon = makeElement("i", "fa-solid fa-plus");
  icon.setAttribute("inert", "");
  addButton.append(icon);

  const dataList = document.createElement("datalist");
  dataList.id = listId;
  const selfOption = document.createElement("option");
  selfOption.value = RECORDING_TARGET_SELF;
  selfOption.label = localize("PF1DamageRecorder.Placeholders.SelfRecordingTarget");
  dataList.append(selfOption);
  for (const choice of getRecordingTargetChoices(item)) {
    const option = document.createElement("option");
    option.value = choice.uuid;
    option.label = choice.type === "action" ? `${choice.label} (action)` : `${choice.label} (item)`;
    dataList.append(option);
  }

  addRow.append(input, addButton);
  wrapper.append(hidden, list, addRow, dataList);

  setAllowedSourceValues(wrapper, config.allowedRecordingTargetUuids);
  return buildFormGroup(details.recordingTargetLabelKey, wrapper);
}

function buildDirectionSection(item, fullConfig, direction) {
  const config = getDirectionRecorderConfig(fullConfig, direction);
  const section = makeElement("div", "pf1-dr-direction-section");
  section.dataset.pf1DrDirectionSection = direction;

  const fields = [
    buildEnabledField(config, direction),
    buildCurrentField(item, direction),
    buildResetField(config, direction),
    buildActionField(item, config, direction),
    buildAllowedActorsField(config, direction),
  ];
  if (direction === RECORD_OUTGOING) {
    fields.push(buildAllowedRecordingTargetsField(item, config));
  }

  section.append(...fields);

  return section;
}

function directionIsConfigured(config, direction) {
  const directionConfig = getDirectionRecorderConfig(config, direction);
  const details = directionDetails(direction);
  return (
    directionConfig.enabled ||
    directionConfig.resets.length > 0 ||
    !!directionConfig.actionUuid ||
    !!directionConfig.actionTag ||
    directionConfig[details.allowedKey].length > 0 ||
    (
      direction === RECORD_OUTGOING &&
      directionConfig.allowedRecordingTargetUuids.length > 0
    )
  );
}

function getVisibleDirections(item, config = getRecorderConfig(item)) {
  const selected = new Set(getItemSheetUiSelection(item, UI_FEATURE_KEY));
  const selectionAuthoritative = isItemSheetUiSelectionAuthoritative(item, UI_FEATURE_KEY);
  const directions = [];
  for (const direction of [RECORD_INCOMING, RECORD_OUTGOING]) {
    if (
      selected.has(direction) ||
      (!selectionAuthoritative && directionIsConfigured(config, direction))
    ) {
      directions.push(direction);
    }
  }
  return directions;
}

export function buildConfigSection(item) {
  const config = getRecorderConfig(item);
  const visibleDirections = getVisibleDirections(item, config);
  if (visibleDirections.length === 0) return null;

  const section = makeElement("div", "pf1-damage-recorder-config");
  section.dataset.pf1DrConfig = "";

  const header = makeElement("h2", "pf1-ds-feature-header bonus-header");
  header.textContent = localize("PF1DamageRecorder.Section.Title");
  section.append(header);

  for (const direction of visibleDirections) {
    section.append(buildDirectionSection(item, config, direction));
  }

  return section;
}

function readDirectionConfigFromSection(section, direction) {
  const details = directionDetails(direction);
  const actionInput = section.querySelector(directionFieldSelector("action", direction));
  const actionValue = actionInput?.value ?? "";
  const actionConfig = actionConfigFromInput(actionValue);

  const resets = [...section.querySelectorAll(`[data-pf1-dr-reset-condition][data-pf1-dr-direction="${direction}"]`)]
    .filter((checkbox) => checkbox.checked && checkbox.value !== RESET_NEVER)
    .map((checkbox) => checkbox.value)
    .filter((value) => RESET_CONDITIONS.includes(value));

  const config = {
    enabled: section.querySelector(directionFieldSelector("enabled", direction))?.checked === true,
    resets,
    ...actionConfig,
    [details.allowedKey]: section.querySelector(directionFieldSelector(details.allowedKey, direction))?.value,
  };
  if (direction === RECORD_OUTGOING) {
    config.allowedRecordingTargetUuids =
      section.querySelector(directionFieldSelector(RECORDING_TARGET_FIELD, direction))?.value;
  }
  return config;
}

function readConfigFromSection(section) {
  return {
    ...readDirectionConfigFromSection(section, RECORD_INCOMING),
    outgoing: readDirectionConfigFromSection(section, RECORD_OUTGOING),
  };
}

function syncActionVisibility(section, direction) {
  const actionReset = section
    .querySelector(`[data-pf1-dr-reset-condition="${RESET_ACTION}"][data-pf1-dr-direction="${direction}"]`)
    ?.checked === true;
  section
    .querySelector(`[data-pf1-dr-action-row][data-pf1-dr-direction="${direction}"]`)
    ?.classList.toggle("pf1-dr-hidden", !actionReset);
}

function syncNeverReset(section, changedCheckbox) {
  if (!changedCheckbox?.matches?.("[data-pf1-dr-reset-condition]")) return;
  const direction = changedCheckbox.dataset.pf1DrDirection || RECORD_INCOMING;

  const never = section
    .querySelector(`[data-pf1-dr-reset-condition="${RESET_NEVER}"][data-pf1-dr-direction="${direction}"]`);
  const resetChecks = [...section.querySelectorAll(`[data-pf1-dr-reset-condition][data-pf1-dr-direction="${direction}"]`)]
    .filter((checkbox) => checkbox.value !== RESET_NEVER);

  if (changedCheckbox.value === RESET_NEVER && changedCheckbox.checked) {
    for (const checkbox of resetChecks) checkbox.checked = false;
    return;
  }

  if (changedCheckbox.value !== RESET_NEVER && changedCheckbox.checked) {
    never.checked = false;
    return;
  }

  never.checked = resetChecks.every((checkbox) => !checkbox.checked);
}

async function saveRecorderConfig(item, nextConfig, { updateOptions = {} } = {}) {
  nextConfig = normalizeRecorderConfig(nextConfig);
  const serialized = serializeRecorderConfig(nextConfig);

  if (serialized) {
    await setFlagData(item, MODULE_ID, CONFIG_FLAG, serialized, updateOptions);
  } else {
    await unsetFlagData(item, MODULE_ID, CONFIG_FLAG, updateOptions);
  }

  if (!nextConfig.incoming.enabled) resetItemRecordedDamage(item, { direction: RECORD_INCOMING });
  if (!nextConfig.outgoing.enabled) resetItemRecordedDamage(item, { direction: RECORD_OUTGOING });

  invalidateActorRollData(item.actor);
}

export async function updateRecorderConfig(item, section, { updateOptions = {} } = {}) {
  await saveRecorderConfig(item, readConfigFromSection(section), { updateOptions });
}

function fromUuidSyncSafe(uuid) {
  if (!uuid || typeof uuid !== "string") return null;

  try {
    return (
      globalThis.foundry?.utils?.fromUuidSync?.(uuid) ??
      globalThis.fromUuidSync?.(uuid) ??
      null
    );
  } catch (_error) {
    return null;
  }
}

function getDragEventData(event) {
  try {
    return (
      globalThis.TextEditor?.getDragEventData?.(event) ??
      globalThis.TextEditor?.implementation?.getDragEventData?.(event) ??
      JSON.parse(event.dataTransfer?.getData?.("text/plain") || "null")
    );
  } catch (_error) {
    return null;
  }
}

function getDocumentActor(document) {
  if (document?.documentName === "Actor" || document?.constructor?.documentName === "Actor") return document;
  if (document?.actor?.documentName === "Actor" || document?.actor?.constructor?.documentName === "Actor") return document.actor;
  if (document?.item?.actor) return document.item.actor;
  return null;
}

function resolveActorFromUuid(uuid) {
  const document = fromUuidSyncSafe(uuid);
  const actor = getDocumentActor(document);
  if (actor) return actor;

  const actorId = String(uuid ?? "").startsWith("Actor.") ? String(uuid).slice(6) : uuid;
  const worldActor = globalThis.game?.actors?.get?.(actorId);
  return getDocumentActor(worldActor);
}

function getAllowedSourceLabel(uuid) {
  return resolveActorFromUuid(uuid)?.name || uuid;
}

function getDocumentAction(document) {
  if (document?.documentName === "Action" || document?.constructor?.documentName === "Action") return document;
  if (document?.action?.documentName === "Action" || document?.action?.constructor?.documentName === "Action") {
    return document.action;
  }
  if (
    document?.actionSource?.documentName === "Action" ||
    document?.actionSource?.constructor?.documentName === "Action"
  ) {
    return document.actionSource;
  }
  return null;
}

function getDocumentItem(document) {
  if (document?.documentName === "Item" || document?.constructor?.documentName === "Item") return document;
  if (document?.item?.documentName === "Item" || document?.item?.constructor?.documentName === "Item") return document.item;
  if (
    document?.itemSource?.documentName === "Item" ||
    document?.itemSource?.constructor?.documentName === "Item"
  ) {
    return document.itemSource;
  }
  return null;
}

function getAllowedRecordingTargetLabel(uuid, item) {
  if (uuid === RECORDING_TARGET_SELF) {
    return localize("PF1DamageRecorder.Placeholders.SelfRecordingTarget");
  }

  const choiceLabel = getRecordingTargetChoiceLabel(item, uuid);
  if (choiceLabel) return choiceLabel;

  const document = fromUuidSyncSafe(uuid);
  const action = getDocumentAction(document);
  if (action) {
    const actionItem = action.item ?? getDocumentItem(document);
    return `${actionItem?.name ?? "Item"} - ${action.name ?? action.tag ?? uuid}`;
  }

  return getDocumentItem(document)?.name || uuid;
}

function getPickerSourceType(picker) {
  return picker?.dataset?.pf1DrSourceType || "actor";
}

function buildAllowedSourceRow(uuid, picker = null) {
  const sourceType = getPickerSourceType(picker);
  const row = makeElement("div", "pf1-dr-source-row");
  row.dataset.pf1DrSourceUuid = uuid;

  const text = makeElement("div", "pf1-dr-source-text");
  const name = makeElement("span", "pf1-dr-source-name");
  name.textContent = sourceType === "recordingTarget"
    ? getAllowedRecordingTargetLabel(uuid, picker?._pf1DrItem)
    : getAllowedSourceLabel(uuid);

  const uuidLabel = makeElement("span", "pf1-dr-source-uuid");
  uuidLabel.textContent = uuid;
  uuidLabel.title = uuid;

  const removeButton = makeElement("button", "pf1-dr-source-remove");
  removeButton.type = "button";
  removeButton.dataset.pf1DrRemoveSource = "";
  removeButton.dataset.tooltip = localize(
    sourceType === "recordingTarget"
      ? "PF1DamageRecorder.Actions.RemoveRecordingTarget"
      : "PF1DamageRecorder.Actions.RemoveSource",
  );
  const icon = makeElement("i", "fa-solid fa-xmark");
  icon.setAttribute("inert", "");
  removeButton.append(icon);

  text.append(name, uuidLabel);
  row.append(text, removeButton);
  return row;
}

function getSourcePicker(root) {
  if (root?.matches?.("[data-pf1-dr-source-picker]")) return root;
  return root?.querySelector?.("[data-pf1-dr-source-picker]") ?? null;
}

function getSourcePickerField(picker) {
  const direction = picker?.dataset?.pf1DrDirection || RECORD_INCOMING;
  const details = directionDetails(direction);
  const field = picker?.dataset?.pf1DrSourceField || details.allowedKey;
  return picker?.querySelector?.(directionFieldSelector(field, direction));
}

function setAllowedSourceValues(root, values) {
  const picker = getSourcePicker(root);
  const field = getSourcePickerField(picker);
  const list = picker?.querySelector?.("[data-pf1-dr-source-list]");
  if (!field || !list) return [];

  const uuids = normalizeUuidList(values);
  field.value = uuids.join("\n");
  list.replaceChildren();

  if (uuids.length === 0) {
    const direction = picker?.dataset?.pf1DrDirection || RECORD_INCOMING;
    const emptyKey = picker?.dataset?.pf1DrSourceEmptyKey || directionDetails(direction).anyAllowedKey;
    const empty = makeElement("div", "pf1-dr-source-empty");
    empty.textContent = localize(emptyKey);
    list.append(empty);
    return uuids;
  }

  for (const uuid of uuids) list.append(buildAllowedSourceRow(uuid, picker));
  return uuids;
}

function appendAllowedSource(root, uuid) {
  const picker = getSourcePicker(root);
  const field = getSourcePickerField(picker);
  if (!field) return false;

  const values = normalizeUuidList(field.value);
  if (!uuid || values.includes(uuid)) return false;
  setAllowedSourceValues(picker, [...values, uuid]);
  return true;
}

function removeAllowedSource(root, uuid) {
  const picker = getSourcePicker(root);
  const field = getSourcePickerField(picker);
  if (!field || !uuid) return false;

  const values = normalizeUuidList(field.value);
  const nextValues = values.filter((value) => value !== uuid);
  if (nextValues.length === values.length) return false;
  setAllowedSourceValues(picker, nextValues);
  return true;
}

function getLinkedSourceActorUuid(document) {
  const item = document?.documentName === "Item" ? document : document?.item;
  const link = getFlagData(item, SOURCE_LINK_ID, SOURCE_LINK_FLAG);
  const linkUuid = typeof link === "string" ? link : link?.uuid;
  return linkUuid || "";
}

function getDroppedActorUuid(event, { preferLinkedSource = true } = {}) {
  const data = getDragEventData(event);
  const uuid = data?.uuid ?? data?.documentUuid ?? data?.actorUuid ?? "";
  const document = fromUuidSyncSafe(uuid);
  if (!document && uuid.startsWith("Actor.")) return uuid;

  const linkedActorUuid = preferLinkedSource ? getLinkedSourceActorUuid(document) : "";
  if (linkedActorUuid) return linkedActorUuid;

  const actor = getDocumentActor(document);
  return getActorUuid(actor);
}

function recordingTargetUuid(document) {
  const action = getDocumentAction(document);
  if (action?.uuid) return action.uuid;

  const item = getDocumentItem(document);
  if (item?.uuid) return item.uuid;

  return "";
}

function getDroppedRecordingTargetUuid(event, item) {
  const data = getDragEventData(event);
  const uuid = data?.uuid ?? data?.documentUuid ?? data?.actionUuid ?? data?.itemUuid ?? "";
  const document = fromUuidSyncSafe(uuid);
  return recordingTargetUuid(document) || normalizeEnteredRecordingTargetUuid(uuid, item);
}

function normalizeEnteredActorUuid(value) {
  const uuid = String(value ?? "").trim();
  return getActorUuid(resolveActorFromUuid(uuid)) || uuid;
}

function choiceId(choice) {
  return choice.uuid.split(".").at(-1) ?? choice.uuid;
}

function normalizeEnteredRecordingTargetUuid(value, item) {
  const uuid = String(value ?? "").trim();
  if (!uuid) return "";
  const lower = uuid.toLocaleLowerCase();
  if (
    lower === RECORDING_TARGET_SELF ||
    lower === localize("PF1DamageRecorder.Placeholders.SelfRecordingTarget").toLocaleLowerCase()
  ) {
    return RECORDING_TARGET_SELF;
  }

  const document = fromUuidSyncSafe(uuid);
  const resolvedUuid = recordingTargetUuid(document);
  if (resolvedUuid) return resolvedUuid;

  const choices = getRecordingTargetChoices(item);
  const direct = choices.find((choice) => choice.uuid === uuid);
  if (direct) return direct.uuid;

  const named = choices.find((choice) => (
    choiceId(choice) === uuid ||
    choice.label.toLocaleLowerCase() === lower ||
    choice.itemName.toLocaleLowerCase() === lower ||
    choice.actionName?.toLocaleLowerCase?.() === lower ||
    choice.tag?.toLocaleLowerCase?.() === lower
  ));
  return named?.uuid ?? uuid;
}

function setAllowedSourceControlsDisabled(section, disabled) {
  for (const picker of section.querySelectorAll("[data-pf1-dr-source-picker]")) {
    for (const control of picker.querySelectorAll("button, input[data-pf1-dr-source-input]")) {
      control.disabled = disabled;
      control.readOnly = disabled;
    }
  }
}

async function saveAllowedSourceChanges(section, item) {
  try {
    await updateRecorderConfig(item, section, { updateOptions: { render: false } });
  } catch (error) {
    console.error(`${MODULE_TITLE} | Failed to update item recorder allowed sources.`, error);
    globalThis.ui?.notifications?.error?.("PF1DamageRecorder.Errors.UpdateFailed", { localize: true });
  }
}

function activateAllowedSourcePicker(picker, section, item) {
  picker = getSourcePicker(picker);
  if (!picker) return;

  const input = picker.querySelector("[data-pf1-dr-source-input]");
  const direction = picker.dataset.pf1DrDirection || RECORD_INCOMING;
  const sourceType = getPickerSourceType(picker);
  picker._pf1DrItem ??= item;

  const keepPickerInputLocal = (event) => {
    event.stopImmediatePropagation();
  };

  const addSource = async (rawUuid) => {
    const uuid = sourceType === "recordingTarget"
      ? normalizeEnteredRecordingTargetUuid(rawUuid, item)
      : normalizeEnteredActorUuid(rawUuid);
    if (!appendAllowedSource(picker, uuid)) return;
    if (input) input.value = "";
    await saveAllowedSourceChanges(section, item);
  };

  picker.addEventListener("dragover", (event) => {
    event.preventDefault();
  });

  picker.addEventListener("drop", async (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();

    const uuid = sourceType === "recordingTarget"
      ? getDroppedRecordingTargetUuid(event, item)
      : getDroppedActorUuid(event, {
        preferLinkedSource: direction === RECORD_INCOMING,
      });
    await addSource(uuid);
  });

  picker.querySelector("[data-pf1-dr-add-source]")?.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    await addSource(input?.value);
  });

  picker.querySelector("[data-pf1-dr-add-source]")?.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  });

  input?.addEventListener("change", keepPickerInputLocal);
  input?.addEventListener("input", keepPickerInputLocal);
  input?.addEventListener("keydown", async (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    await addSource(input.value);
  });

  picker.querySelector("[data-pf1-dr-source-list]")?.addEventListener("click", async (event) => {
    const button = event.target?.closest?.("[data-pf1-dr-remove-source]");
    if (!button) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    const uuid = button.closest("[data-pf1-dr-source-uuid]")?.dataset.pf1DrSourceUuid;
    if (!removeAllowedSource(picker, uuid)) return;
    await saveAllowedSourceChanges(section, item);
  });
}

async function saveDirectionSelection(
  item,
  selectedDirections,
  _sheet = null,
  { updateOptions = {} } = {},
) {
  const selected = new Set(
    selectedDirections.filter((direction) => [RECORD_INCOMING, RECORD_OUTGOING].includes(direction)),
  );
  const current = getRecorderConfig(item);
  const nextConfig = {
    incoming: selected.has(RECORD_INCOMING)
      ? getDirectionRecorderConfig(current, RECORD_INCOMING)
      : {},
    outgoing: selected.has(RECORD_OUTGOING)
      ? getDirectionRecorderConfig(current, RECORD_OUTGOING)
      : {},
  };

  await setItemSheetUiSelection(item, UI_FEATURE_KEY, [...selected], updateOptions);
  await saveRecorderConfig(item, nextConfig, { updateOptions });
}

function getPickerGroups(item) {
  const config = getRecorderConfig(item);
  const selected = new Set(getVisibleDirections(item, config));
  return [
    {
      label: localize("PF1DamageRecorder.Section.Title"),
      options: [
        {
          key: RECORD_INCOMING,
          label: localize("PF1DamageRecorder.Section.Incoming"),
          checked: selected.has(RECORD_INCOMING),
        },
        {
          key: RECORD_OUTGOING,
          label: localize("PF1DamageRecorder.Section.Outgoing"),
          checked: selected.has(RECORD_OUTGOING),
        },
      ],
    },
  ];
}

function activateConfigListeners(section, sheet, item) {
  const editable = isEditable(sheet, item);

  for (const input of section.querySelectorAll("[data-pf1-dr-field]")) {
    input.disabled = !editable;
    input.readOnly = !editable;

    if (!editable) continue;
    input.addEventListener("change", async (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      syncNeverReset(section, event.currentTarget);
      syncActionVisibility(section, event.currentTarget.dataset.pf1DrDirection || RECORD_INCOMING);

      try {
        await updateRecorderConfig(item, section);
      } catch (error) {
        console.error(`${MODULE_TITLE} | Failed to update item recorder config.`, error);
        globalThis.ui?.notifications?.error?.("PF1DamageRecorder.Errors.UpdateFailed", { localize: true });
      }
    });
  }

  setAllowedSourceControlsDisabled(section, !editable);
  if (editable) {
    for (const picker of section.querySelectorAll("[data-pf1-dr-source-picker]")) {
      activateAllowedSourcePicker(picker, section, item);
    }
  }

  for (const resetButton of section.querySelectorAll("[data-pf1-dr-reset-now]")) {
    resetButton.disabled = !editable;
    if (editable) {
      resetButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        resetItemRecordedDamage(item, {
          direction: event.currentTarget.dataset.pf1DrDirection || RECORD_INCOMING,
        });
      });
    }
  }
}

export function injectItemConfig(sheet, html) {
  return undefined;
}

export const damageRecorderItemSheetProvider = {
  id: UI_FEATURE_KEY,
  buildContent: buildConfigSection,
  activateContent: activateConfigListeners,
  getPickerGroups,
  saveSelection: saveDirectionSelection,
};

export function registerItemSheetHooks() {
  return registerDamageSuiteItemSheetProvider(damageRecorderItemSheetProvider);
}

registerDamageSuiteItemSheetProvider(damageRecorderItemSheetProvider);
