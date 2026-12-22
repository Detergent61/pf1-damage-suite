/** Resolve the same source actor as PF1 Source Link, including legacy flags. */
export function resolveSourceLinkActor(value) {
  const link = typeof value === "string" ? { uuid: value.trim() } : value;
  if (!link || typeof link !== "object") return null;

  const uuid = typeof link.uuid === "string" ? link.uuid.trim() : "";
  if (uuid) {
    try {
      const resolve = globalThis.foundry?.utils?.fromUuidSync ?? globalThis.fromUuidSync;
      const doc = resolve?.call(globalThis.foundry?.utils, uuid);
      if (doc?.documentName === "Actor") return doc;
      if (doc?.documentName === "Token" && doc.actor?.documentName === "Actor") return doc.actor;
    } catch { /* The source may have been deleted or its scene unavailable. */ }
    // A synthetic actor is not interchangeable with the token's base actor.
    if (uuid.startsWith("Scene.")) return null;
  }

  const actor = link.id && globalThis.game?.actors?.get?.(link.id);
  return actor?.documentName === "Actor" ? actor : null;
}
