function asItem(document) {
  if (document?.documentName === "Item") return document;
  return null;
}

function resolveItemUuid(uuid) {
  if (typeof uuid !== "string" || !uuid) return null;

  try {
    return asItem(
      globalThis.foundry?.utils?.fromUuidSync?.(uuid) ??
        globalThis.fromUuidSync?.(uuid),
    );
  } catch (_error) {
    return null;
  }
}

export function resolveSourceItemFromOptions(options = {}) {
  return asItem(options?._pf1PhmSourceItem) ??
    resolveItemUuid(options?._pf1PhmFinalSourceItemUuid) ??
    asItem(options?.action?.item) ??
    asItem(options?.item) ??
    asItem(options?.message?.itemSource) ??
    null;
}
