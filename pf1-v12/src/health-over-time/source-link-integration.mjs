import { resolveSourceLinkActor } from "../../scripts/shared/source-link.js";

const SOURCE_LINK_ID = "pf1-source-link";
const SOURCE_LINK_FLAG = "sourceActor";

/** Resolve an explicitly linked source for periodic damage or healing. */
export function resolveLinkedSourceActor(source) {
  if (game.modules.get(SOURCE_LINK_ID)?.active !== true) return null;
  const item = source?.document;
  if (item?.documentName !== "Item") return null;
  // Resolve at each tick: a token's synthetic actor can be replaced or a
  // previously missing source can become available without an item update.
  return resolveSourceLinkActor(item.getFlag?.(SOURCE_LINK_ID, SOURCE_LINK_FLAG));
}
