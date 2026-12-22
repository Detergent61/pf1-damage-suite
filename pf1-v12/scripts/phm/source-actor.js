import { speakerActor } from "../shared/speaker.js";

function resolveActorUuid(uuid) {
  if (typeof uuid !== "string" || !uuid) return null;

  try {
    const actor = globalThis.foundry?.utils?.fromUuidSync?.(uuid) ??
      globalThis.fromUuidSync?.(uuid);
    return actor?.documentName === "Actor" ? actor : null;
  } catch (_error) {
    return null;
  }
}

export function resolveSourceActorFromOptions(options = {}) {
  if (options.sourceActor?.documentName === "Actor") return options.sourceActor;
  const finalActor = resolveActorUuid(options?._pf1PhmFinalSourceActorUuid);
  if (finalActor) return finalActor;

  const direct =
    options?.action?.actor ??
    options?.action?.item?.actor ??
    options?.item?.actor ??
    speakerActor(options.message);
  return direct?.documentName === "Actor" ? direct : null;
}
