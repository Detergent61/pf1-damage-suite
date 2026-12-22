import { SUITE_MODULE_TITLE } from "./module-ids.js";

const ITEM_HINTS_MODULE_ID = "mkah-pf1-item-hints";
const providers = [];

let itemHintsAPI = null;
let hooksRegistered = false;

function truthy(value) {
  return !!value;
}

function normalizeHints(value) {
  if (!value) return [];
  return Array.isArray(value) ? value.filter(truthy) : [value];
}

function createProviderHints(provider, hintClass, actor, item, data) {
  try {
    return normalizeHints(provider.createHints?.({
      actor,
      data,
      hintClass,
      item,
    }));
  } catch (error) {
    console.error(`${SUITE_MODULE_TITLE} | ${provider.id} item hints failed.`, error);
    return [];
  }
}

export function itemHintsHandler(actor, item, data) {
  const hintClass = itemHintsAPI?.HintClass;
  if (!hintClass) return [];

  return providers
    .flatMap((provider) => createProviderHints(provider, hintClass, actor, item, data))
    .filter(truthy);
}

export function registerDamageSuiteItemHintProvider(provider) {
  if (!provider?.id || typeof provider.createHints !== "function") return false;

  const existing = providers.findIndex((registered) => registered.id === provider.id);
  if (existing >= 0) providers.splice(existing, 1, provider);
  else providers.push(provider);
  return true;
}

export function registerDamageSuiteItemHintHooks() {
  if (hooksRegistered) return false;

  globalThis.Hooks?.once?.("ready", () => {
    const itemHintsModule = globalThis.game?.modules?.get?.(ITEM_HINTS_MODULE_ID);
    if (itemHintsModule?.active !== true) return;
    if (typeof itemHintsModule.api?.addHandler !== "function") return;
    if (!itemHintsModule.api?.HintClass) return;

    itemHintsAPI = itemHintsModule.api;
    itemHintsAPI.addHandler(itemHintsHandler);
  });

  hooksRegistered = true;
  return true;
}
