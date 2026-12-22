// Follow Foundry's token-first speaker resolution. An unlinked token owns
// its own items and counters, even when a world actor shares its id.
export function speakerActor(message) {
  const speaker = message?.speaker;
  if (!speaker) return message?.actor ?? null;
  const cls = typeof message.constructor?.getSpeakerActor === "function"
    ? message.constructor
    : globalThis.CONFIG?.ChatMessage?.documentClass;
  if (cls?.getSpeakerActor && speaker.scene && speaker.token) {
    const actor = cls.getSpeakerActor(speaker);
    if (actor) return actor;
  }

  // Plain messages from integrations may only supply speaker ids.
  const token = speaker.token && (speaker.scene
    ? globalThis.game?.scenes?.get?.(speaker.scene)?.tokens?.get?.(speaker.token)
    : globalThis.canvas?.tokens?.get?.(speaker.token));
  return token?.actor ?? message.actor ?? globalThis.game?.actors?.get?.(speaker.actor) ?? null;
}
