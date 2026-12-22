import assert from 'node:assert/strict';

const nasFixture = `export async function applyNasHeadlessDamage(value, options) {
  return { handled: true, result: options.targets[0].applyDamage(value, options) };
}`;
let formattedLogs = 0;
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.CONFIG = {};
globalThis.game = {
  user: { id: 'owner' },
  i18n: {
    localize: key => key,
    format: key => { formattedLogs++; return key; },
  },
  modules: new Map([['nevelas-automation-suite', { active: true }]]),
  settings: {
    get(module, key) {
      if (key === 'config') return { ignore: [] };
      if (key === 'healthConfig') return { getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }) };
      return module === 'nevelas-automation-suite' && key === 'enableDamageAutomation';
    },
  },
};
globalThis.foundry = { utils: { getRoute: () => `data:text/javascript,${encodeURIComponent(nasFixture)}` } };
globalThis.pf1 = {
  registry: { damageTypes: { get: id => ({ id, name: id }) } },
  models: { action: { DamagePartModel: class { constructor(data) { Object.assign(this, data); } } } },
};

const { healTick } = await import('../../src/health-over-time/heal.mjs');
const { HealthOverTimeState } = await import('../../src/health-over-time/data/state-data.mjs');
const { HealthChangeInstance, HealthState } = await import('../../src/health-over-time/data/regen-data.mjs');
const { applyDirectHealthDamage } = await import('../../src/health-over-time/damage-fast-path.mjs');
const { printRegenLog } = await import('../../src/health-over-time/debug.mjs');

async function runTick(types, { temp = 0 } = {}) {
  const updates = [];
  const actor = {
    uuid: 'Actor.mixed-tick',
    name: 'Mixed Tick',
    statuses: new Set(),
    items: [],
    itemFlags: { boolean: {} },
    system: {
      attributes: { hp: { value: 100, max: 100, temp, nonlethal: 0 } },
      traits: {},
      abilities: { con: { total: 10 } },
    },
    getDefenses: () => ({}),
    async update(changes) {
      updates.push(changes);
      for (const [key, value] of Object.entries(changes)) this.system.attributes.hp[key.split('.').at(-1)] = value;
    },
    async applyDamage(value, options) {
      const next = new HealthState(this.system.attributes.hp);
      applyDirectHealthDamage(this, next, value, options);
      await this.update({
        'system.attributes.hp.value': next.value,
        'system.attributes.hp.temp': next.temp,
        'system.attributes.hp.nonlethal': next.nonlethal,
      });
      return true;
    },
  };
  const state = new HealthOverTimeState(actor);
  state.itemFlags.bleeding = true;
  state.bleed.sources = types.map((type, index) => {
    const source = new HealthChangeInstance(index === 0 ? 5 : 7, 'tick');
    source.types = [type];
    return source;
  });
  const originalLog = console.log;
  console.log = () => {};
  try {
    await healTick(state);
  } finally {
    console.log = originalLog;
  }
  return { actor, state, updates };
}

for (const types of [['fire', 'precision'], ['precision', 'fire']]) {
  const { actor, state } = await runTick(types);
  assert.equal(actor.system.attributes.hp.value, 88, `Both damage sources must survive: ${types}`);
  assert.equal(state.status.bleed.total, 12);
}
const withTemp = await runTick(['fire', 'precision'], { temp: 8 });
assert.equal(withTemp.actor.system.attributes.hp.value, 96);
assert.equal(withTemp.actor.system.attributes.hp.temp, 0);
assert.equal(withTemp.state.status.bleed.total, 12);

const directOnly = await runTick(['fire', 'cold']);
assert.equal(directOnly.actor.system.attributes.hp.value, 88);
assert.equal(directOnly.updates.length, 1, 'Direct-only ticks retain their single batched HP update');
assert.equal(formattedLogs, 0, 'Disabled debug logging should not build per-tick log output');

const originalLog = console.log;
let logCalls = 0;
console.log = () => { logCalls++; };
try {
  printRegenLog(directOnly.actor, directOnly.state, { debug: true });
} finally {
  console.log = originalLog;
}
assert.equal(logCalls, 1, 'Detailed logging remains available when enabled');
assert.equal(formattedLogs, 3);

console.log('All mixed damage tick tests passed.');
