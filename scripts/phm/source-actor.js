function resolveNasReactiveActor(options) {
  // On-Struck retains the original attacker UUID for the retaliation recipient.
  // NAS does not provide the defender's UUID in these reactive options.
  if (options?._nasReactiveSource === "onStruck") return null;
  const uuid = options?._nasReactiveAttackerUuid;
  if (typeof uuid !== "string" || !uuid) return null;

  try {
    const actor = globalThis.foundry?.utils?.fromUuidSync?.(uuid) ??
      globalThis.fromUuidSync?.(uuid);
    return actor?.documentName === "Actor" ? actor : null;
  } catch (_error) {
    return null;
  }
}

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
  const nasReactiveActor = resolveNasReactiveActor(options);
  if (nasReactiveActor) return nasReactiveActor;

  const finalActor = resolveActorUuid(options?._pf1PhmFinalSourceActorUuid);
  if (finalActor) return finalActor;

  const direct =
    options?.action?.actor ??
    options?.action?.item?.actor ??
    options?.item?.actor ??
    options?.message?.actor ??
    null;
  if (direct?.documentName === "Actor") return direct;

  const message = options?.message;
  const speaker = message?.speaker;
  try {
    const getSpeakerActor =
      message?.constructor?.getSpeakerActor ??
      globalThis.ChatMessage?.getSpeakerActor;
    const speakerActor = getSpeakerActor?.call(message?.constructor, speaker);
    if (speakerActor?.documentName === "Actor") return speakerActor;
  } catch (_error) {
    // Fall through to the actor and token collections.
  }

  const actor = globalThis.game?.actors?.get?.(speaker?.actor);
  if (actor?.documentName === "Actor") return actor;

  const tokens = globalThis.canvas?.tokens;
  const tokenActor =
    tokens?.get?.(speaker?.token)?.actor ??
    tokens?.placeables?.find?.(({ id }) => id === speaker?.token)?.actor;
  return tokenActor?.documentName === "Actor" ? tokenActor : null;
}
