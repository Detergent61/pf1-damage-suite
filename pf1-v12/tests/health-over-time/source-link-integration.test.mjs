import assert from 'node:assert/strict';

const sourceActor = {
	id: 'source',
	uuid: 'Actor.source',
	documentName: 'Actor',
};
const token = {
	documentName: 'Token',
	actor: sourceActor,
};
let flagReads = 0;
let uuidReads = 0;

globalThis.game = {
	modules: new Map([
		['pf1-source-link', { active: true }],
	]),
	actors: new Map([
		[sourceActor.id, sourceActor],
	]),
};
globalThis.foundry = {
	utils: {
		fromUuidSync(uuid) {
			uuidReads += 1;
			if (uuid === sourceActor.uuid) return sourceActor;
			if (uuid === 'Scene.test.Token.source') return token;
			return null;
		},
	},
};

const { resolveLinkedSourceActor } = await import('../../src/health-over-time/source-link-integration.mjs');

function itemSource(link) {
	return {
		document: {
			documentName: 'Item',
			getFlag: () => {
				flagReads += 1;
				return link;
			},
		},
	};
}

const linkedSource = itemSource({ uuid: sourceActor.uuid });
assert.equal(
	resolveLinkedSourceActor(linkedSource),
	sourceActor,
);
assert.equal(resolveLinkedSourceActor(linkedSource), sourceActor);
// Each tick resolves the link again, so a replaced token actor is never stale.
assert.equal(flagReads, 2);
assert.equal(uuidReads, 2);

assert.equal(
	resolveLinkedSourceActor(itemSource({ uuid: 'Scene.test.Token.source' })),
	sourceActor,
);
assert.equal(
	resolveLinkedSourceActor(itemSource({ uuid: 'Actor.missing', id: sourceActor.id })),
	sourceActor,
);
assert.equal(resolveLinkedSourceActor({ document: sourceActor }), null);
const unlinkedSource = itemSource(null);
assert.equal(resolveLinkedSourceActor(unlinkedSource), null);

// A synthetic token actor is never swapped for the world actor with its id.
assert.equal(
	resolveLinkedSourceActor(itemSource({ uuid: 'Scene.gone.Token.source', id: sourceActor.id })),
	null,
);

game.modules.set('pf1-source-link', { active: false });
assert.equal(
	resolveLinkedSourceActor(itemSource({ uuid: sourceActor.uuid })),
	null,
);

console.log('All PF1 Source Link integration tests passed.');
