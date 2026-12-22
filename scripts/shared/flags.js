export function getFlagData(document, scope, key) {
  const direct = document?.flags?.[scope]?.[key];
  if (direct !== undefined) return direct;
  try {
    return document?.getFlag?.(scope, key);
  } catch (_error) {
    return undefined;
  }
}

export function hasFlagData(document, scope, key) {
  return Object.prototype.hasOwnProperty.call(document?.flags?.[scope] ?? {}, key);
}

export async function setFlagData(document, scope, key, value, options = {}) {
  if (document?.update) return document.update({ [`flags.${scope}.${key}`]: value }, options);
  return document?.setFlag?.(scope, key, value) ?? null;
}

export async function unsetFlagData(document, scope, key, options = {}) {
  if (document?.update) return document.update({ [`flags.${scope}.-=${key}`]: null }, options);
  return document?.unsetFlag?.(scope, key) ?? null;
}
