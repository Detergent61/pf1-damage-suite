const SOURCE_LINK_ID = 'pf1-source-link';
const SOURCE_LINK_FLAG = 'sourceActor';

let sourceActorCache = new WeakMap();

function fromUuidSyncSafe(uuid) {
	if (!uuid || typeof uuid !== 'string') return null;

	try {
		return foundry.utils.fromUuidSync?.(uuid) ?? globalThis.fromUuidSync?.(uuid) ?? null;
	}
	catch (_err) {
		return null;
	}
}

function asActor(document) {
	if (document?.documentName === 'Actor') return document;
	if (document?.actor?.documentName === 'Actor') return document.actor;
	return null;
}

function clearSourceItemCache(item) {
	if (item && typeof item === 'object') sourceActorCache.delete(item);
}

function clearSourceActorCache() {
	sourceActorCache = new WeakMap();
}

function clearChangedTokenActorCache(_token, changed = {}) {
	if ('actorId' in changed || 'actorLink' in changed) clearSourceActorCache();
}

function registerCacheInvalidation() {
	if (!globalThis.Hooks?.on) return;

	Hooks.on('updateItem', clearSourceItemCache);
	Hooks.on('deleteItem', clearSourceItemCache);
	Hooks.on('deleteActor', clearSourceActorCache);
	Hooks.on('deleteToken', clearSourceActorCache);
	Hooks.on('updateToken', clearChangedTokenActorCache);
}

/**
 * Resolve the actor explicitly linked to a health-over-time source item.
 *
 * Actor trait regeneration and unlinked items intentionally return null so
 * PHM outgoing modifiers are not inferred from the affected actor.
 *
 * @param {import("./data/regen-data.mjs").HealthChangeInstance} source
 * @returns {Actor|null}
 */
export function resolveLinkedSourceActor(source) {
	if (game.modules.get(SOURCE_LINK_ID)?.active !== true) return null;

	const item = source?.document;
	if (item?.documentName !== 'Item') return null;
	if (sourceActorCache.has(item)) return sourceActorCache.get(item);

	const link = item.getFlag?.(SOURCE_LINK_ID, SOURCE_LINK_FLAG);
	if (!link?.uuid && !link?.id) {
		sourceActorCache.set(item, null);
		return null;
	}

	const uuidActor = asActor(fromUuidSyncSafe(link.uuid));
	if (uuidActor) {
		sourceActorCache.set(item, uuidActor);
		return uuidActor;
	}

	const idActor = game.actors?.get?.(link.id);
	const actor = idActor?.documentName === 'Actor' ? idActor : null;
	sourceActorCache.set(item, actor);
	return actor;
}

registerCacheInvalidation();
