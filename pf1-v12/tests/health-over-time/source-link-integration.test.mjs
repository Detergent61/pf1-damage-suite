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
const hookCallbacks = new Map();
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
globalThis.Hooks = {
	on(name, callback) {
		hookCallbacks.set(name, callback);
	},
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

const cachedSource = itemSource({ uuid: sourceActor.uuid });
assert.equal(
	resolveLinkedSourceActor(cachedSource),
	sourceActor,
);
assert.equal(resolveLinkedSourceActor(cachedSource), sourceActor);
assert.equal(flagReads, 1);
assert.equal(uuidReads, 1);

hookCallbacks.get('updateItem')(cachedSource.document);
assert.equal(resolveLinkedSourceActor(cachedSource), sourceActor);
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
const unlinkedFlagReads = flagReads;
assert.equal(resolveLinkedSourceActor(unlinkedSource), null);
assert.equal(resolveLinkedSourceActor(unlinkedSource), null);
assert.equal(flagReads, unlinkedFlagReads + 1);

hookCallbacks.get('deleteActor')();
assert.equal(resolveLinkedSourceActor(cachedSource), sourceActor);
assert.equal(flagReads, 6);

hookCallbacks.get('updateToken')(token, { x: 1 });
assert.equal(resolveLinkedSourceActor(cachedSource), sourceActor);
assert.equal(flagReads, 6);

hookCallbacks.get('updateToken')(token, { actorId: 'changed' });
assert.equal(resolveLinkedSourceActor(cachedSource), sourceActor);
assert.equal(flagReads, 7);

game.modules.set('pf1-source-link', { active: false });
assert.equal(
	resolveLinkedSourceActor(itemSource({ uuid: sourceActor.uuid })),
	null,
);

console.log('All PF1 Source Link integration tests passed.');
