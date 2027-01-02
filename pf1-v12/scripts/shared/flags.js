export function getFlagData(document, scope, key) {
  // Foundry validates the scope before looking at the flags. Standalone
  // predecessor modules are disabled, so a missing flag would throw for
  // every ordinary item on each roll-data preparation.
  const flags = document?.flags;
  if (flags != null) return flags[scope]?.[key];
  // Some integrations supply a flag accessor without a flags object.
  try {
    return document?.getFlag?.(scope, key);
  } catch (_error) {
    return undefined;
  }
}

export function hasFlagData(document, scope, key) {
  return Object.prototype.hasOwnProperty.call(document?.flags?.[scope] ?? {}, key);
}

/** Foundry merges plain objects into stored flags, so omitted keys would survive. */
export function replaceValue(value) {
  const Replacement = globalThis.foundry?.data?.operators?.ForcedReplacement;
  return Replacement && value && typeof value === "object" ? Replacement.create(value) : value;
}

/** Store the complete value of a flag, dropping any keys it no longer contains. */
export async function setFlagData(document, scope, key, value, options = {}) {
  value = replaceValue(value);
  if (document?.update) return document.update({ [`flags.${scope}.${key}`]: value }, options);
  return document?.setFlag?.(scope, key, value) ?? null;
}

export async function unsetFlagData(document, scope, key, options = {}) {
  if (document?.update) return document.update({ [`flags.${scope}.-=${key}`]: null }, options);
  return document?.unsetFlag?.(scope, key) ?? null;
}
