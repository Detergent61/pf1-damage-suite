// Integration checks use the PF1 v12 code installed by the developer.
// Only the browser, Foundry services, dice evaluator and document store are stubbed.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const system = process.env.PF1_V12_SYSTEM ?? path.join(process.env.LOCALAPPDATA ?? "", "FoundryVTT/Data/systems/pf1");
const labels = JSON.parse(fs.readFileSync(new URL("../lang/en.json", import.meta.url), "utf8")).PF1PHP.HpType;
const map = JSON.parse(fs.readFileSync(path.join(system, "pf1.mjs.map"), "utf8"));
function source(file) {
  const index = map.sources.findIndex(p => p.endsWith("/module/" + file + ".mjs"));
  assert.ok(index >= 0, "Missing PF1 implementation " + file);
  return map.sourcesContent[index].replaceAll("\r", "");
}
function method(file, signature) {
  const s = source(file);
  const start = s.indexOf("  " + signature + "(");
  assert.ok(start >= 0, "Missing PF1 method " + signature);
  return s.slice(start, s.indexOf("\n  }\n", start) + 4);
}
class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
  filter(pred) { return [...this].filter(pred); }
}
Object.assign(Set.prototype, {
  every(fn) { return [...this].every(fn); }, some(fn) { return [...this].some(fn); },
  map(fn) { return [...this].map(fn); }, intersects(s) { return !this.isDisjointFrom(s); },
  equals(s) { return this.size === s.size && this.isSubsetOf(s); },
});
class Part {
  constructor(o) { this.value = o.value; this.types = new Set(o.types); }
  get standard() { return [...this.types].map(t => pf1.registry.damageTypes.get(t)); }
  get names() { return [...this.types]; }
  toObject() { return { types: [...this.types] }; }
}
class Base {
  constructor(opts) { this.options = Object.freeze(this._initializeApplicationOptions(opts)); this.element = {}; }
  _initializeApplicationOptions(opts) { return opts; }
  close() {}
}
const Damage = Function("Base", "return class ApplyDamage extends Base {" +
  source("applications/apply-damage").split("export class ApplyDamage extends ")[1].split("{").slice(1).join("{"))(Base);
const ActorPF = Function("return class ActorPF {" +
  ["async applyDamage", "static async applyDamage", "async addTempHP"]
    .map(s => method("documents/actor", s)).join("\n") + "}")();
class DamageRoll {
  constructor(formula, data, options) {
    this.options = { ...options, damageType: [...options.damageType] };
    this.dice = [];
    assert.match(formula, /^[\d.+ ()-]+$/);
    this.total = Function("return " + formula)();
  }
  async evaluate() { return this; }
  get damageType() { return new Part({types: this.options.damageType}); }
  toJSON() { return {total: this.total, options: this.options}; }
  toAnchor() {
    return {
      lastChild: {nodeType: 3, nodeValue: String(this.total)},
      get outerHTML() { return this.lastChild.nodeValue; },
      cloneNode() { return Object.assign(Object.create(this), {lastChild: {...this.lastChild}}); },
    };
  }
}
const ChatAttack = Function("return class ChatAttack {" +
  ["_createInlineRoll","_createInlineRolls","finalize"].map(s => method("components/chat-attack",s)).join("\n") + "}")();
// PF1 12.2 moved the critical multiplier into its own method.
const Action = Function("DamageRoll", "return class Action {" +
  ["async rollDamage", "getCritMult"].filter(s => source("models/components/action").includes("  " + s + "("))
    .map(s => method("models/components/action", s)).join("\n") + "}")(DamageRoll);
const damageTypes = new Collection(["fire", "slashing", "force", "untyped", "bleed", "nonlethal"].map((id,i) =>
  [id, { id, name: id, isEnergy: i === 0, isPhysical: i === 1, isUtility: i > 1,
    resist: true, category: ["energy", "physical"][i] ?? "misc" }]));
const hooks = new Map();
function on(name, fn) {
  if (!hooks.has(name)) hooks.set(name, []);
  hooks.get(name).push(fn);
}
const suite = { active: true, version: "test" };
const settings = new Map();
const objects = new Map();
console.debug = () => {};
console.error = (...args) => { throw new Error(args.join(" ")); };
Object.assign(globalThis, {
  Actor: ActorPF,
  document: { createElement() { return { dataset: {}, get outerHTML() { return this.textContent; } }; } },
  canvas: { tokens: { controlled: [] } }, CONFIG: { statusEffects: {} },
  ui: { notifications: { info() {}, warn() {}, error(msg) { throw Error(msg); } } },
  Hooks: { on, once: on, callAll(name, ...args) { return (hooks.get(name) ?? []).map(fn => fn(...args)); } },
  fromUuidSync: uuid => objects.get(uuid),
  game: {
    modules: new Map([["pf1-damage-suite", suite]]), i18n: { localize: s => s.startsWith("PF1PHP.HpType.") ? labels[s.split(".").pop()] : s, format: s => s },
    user: { id: "gm", isGM: true }, socket: { on() {}, emit() {} }, combats: [],
    settings: {
      register(id, key, def) { settings.set(id + "." + key, def.default); },
      registerMenu() {},
      get(id, key) {
        if (key === "healthConfig") return { getActorConfig: a => ({ rules: { useWoundsAndVigor: !!a.vigor } }) };
        return settings.get(id + "." + key) ?? false;
      },
    },
  },
  foundry: { utils: { Collection, deepClone: o => ({ ...o }), getProperty: (o,k) => k.split(".").reduce((x,i)=>x?.[i],o) },
    applications: { api: { ApplicationV2: Base, HandlebarsApplicationMixin: x => x }, handlebars: { async getTemplate() {} } },
    abstract: { DataModel: class {} }, dice: { Roll: class { static replaceFormulaData(f) { return f; } } } },
  pf1: {
    applications: { ApplyDamage: Damage }, documents: { ActorPF },
    dice: { RollPF: { safeRollSync: f => ({total: Number(f)}) } },
    utils: { deepClone: structuredClone, internal: { callOldHook() {}, formatResistanceEntry: () => "", getSkipDialog: () => false },
      changes: { getHighestChanges: c => c }, i18n: { join: a => a.join() } },
    models: { action: { DamagePartModel: Part } }, registry: { damageTypes, materials: new Map() },
    config: { damageResistances: {}, abilityDamageHeldMultipliers: {} },
  },
  libWrapper: {
    WRAPPER: "WRAPPER", MIXED: "MIXED",
    register(id, key, wrapper) {
      const parts = key.split(".");
      const name = parts.pop(), parent = parts.reduce((obj,k) => obj[k], globalThis);
      const fn = parent[name];
      assert.equal(typeof fn, "function", key);
      parent[name] = function(...args) { return wrapper.call(this, fn.bind(this), ...args); };
    },
  },
});
await import("../scripts/index.js");
for (const hook of ["init", "setup"]) await Promise.all(Hooks.callAll(hook));
assert.equal(hooks.get("pf1.message.render")?.length, 1, "chat history renders before ready");
for (const hook of ["ready", "pf1.ready"]) await Promise.all(Hooks.callAll(hook));
assert.equal(hooks.get("pf1.message.render").length, 1, "register the chat formatter only once");
assert.deepEqual(Object.keys(suite.api).sort(), ["damageRecorder","healthOverTime","phm","php","suite"]);
const { damagePart } = await import("../scripts/shared/damage.js");
let counter = 0;
function actor(def = {}, max = 100) {
  const a = Object.assign(new ActorPF(), {
    documentName: "Actor", isOwner: true, uuid: "Actor." + (++counter), id: String(counter), name: "Test",
    items: new Collection(), statuses: new Set(), updates: 0, getRollData() { return this.system; },
    system: { traits: {}, attributes: { hp: { value: max, max, nonlethal: 0, temp: 0 } } },
    getDefenses() { return def; },
    async update(update) {
      this.updates++;
      for (const [k,v] of Object.entries(update)) {
        if (k === "system") { Object.assign(this.system.attributes.hp, v.attributes.hp); continue; }
        const path = k.split("."), field = path.pop();
        path.reduce((obj,key) => obj[key] ??= {}, this)[field] = v;
      }
      return this;
    },
  });
  objects.set(a.uuid, a);
  return a;
}
const hp = a => a.system.attributes.hp;
const fire = n => ({ er: [{ amount: n, types: ["fire"] }] });
const opts = (a, n = 20, type = "fire") => ({ targets: [a], instances: [damagePart(n, [type])] });
const commit = d => Damage._onApply.call(d, { preventDefault() {} });
for (const [label, type, def, expected, ratio = 1, bonus = 0] of [
  ["ER", "fire", fire(5), 15],
  ["best DR", "slashing", { dr: [{amount:5,types:[]},{amount:10,types:[]}] }, 10],
  ["half", "fire", {}, 10, 0.5], ["1.5x", "fire", {}, 30, 1.5],
  ["manual bonus", "fire", {}, 23, 1, 3], ["half then ER", "fire", fire(5), 5, 0.5],
  ["vulnerability", "fire", { dv: { standard:["fire"], custom:[] } }, 30],
  ["immunity", "fire", { di: { standard:["fire"], custom:[] } }, 0],
]) {
  const a = actor(def);
  const d = new Damage({ value: 20, ...opts(a,20,type) });
  const target = d.targets.get(a.uuid);
  target.ratio = ratio;
  d.bonus = bonus;
  d._refreshTarget(a.uuid);
  d._refreshTarget(a.uuid);
  assert.equal(target.total, expected, label + " preview");
  await commit(d);
  assert.equal(hp(a).value, 100 - expected, label + " commit");
  if (!bonus) {
    const b = actor(def);
    await ActorPF.applyDamage(20, { ...opts(b,20,type), dialog: false, ratio });
    assert.equal(hp(b).value, 100 - expected, label + " skip dialog");
  }
  console.log("PASS", label);
}

function buff(a, modifiers = {}, recorder = {}) {
  const id = "item" + (++counter);
  const item = {
    id, uuid: a.uuid + ".Item." + id, type: "buff", documentName: "Item", name: id, actor: a,
    isActive: true, system: { active: true }, getRollData: () => a.system,
    flags: { "pf1-phm": { modifiers }, "pf1-damage-recorder": { config: recorder } },
  };
  a.items.set(id, item);
  objects.set(item.uuid, item);
  return item;
}
const recorder = suite.api.damageRecorder;
// Exercise the actual form render hook and the handler attached to each
// checkbox. PF1 replaces the form part on every refresh.
function mountDamageDialog(app) {
  const rows = new Map();
  const doc = globalThis.document;
  class Node {
    dataset = {};
    children = [];
    append(...nodes) { this.children.push(...nodes); }
    addEventListener(name, fn) { this[name] = fn; }
    setAttribute(name, value) { this[name] = value; }
    querySelectorAll() { return []; }
  }
  app.render = () => {
    rows.clear();
    for (const target of app.targets) {
      const defenses = new Node();
      rows.set(target.uuid, {
        dataset: {uuid:target.uuid}, defenses,
        querySelector: name => name === ".resistances" ? defenses : null,
      });
    }
    globalThis.document = { createElement: () => new Node() };
    try {
      Hooks.callAll("renderApplyDamage", app, {
        querySelectorAll: s => s === ".targets .target[data-uuid]" ? rows.values() : [],
      });
    } finally { globalThis.document = doc; }
  };
  app.render();
  const read = actor => Object.fromEntries(rows.get(actor.uuid).defenses.children.map(category => {
    const [heading, list] = category.children;
    assert.equal(category.className,"reduction-category");
    assert.equal(list.children[0].className,"reduction-choice");
    const [input, percent] = list.children[0].children[0].children;
    assert.equal(input.type,"checkbox");
    const key = category.dataset.pf1DsModifier;
    assert.equal(heading.textContent,"PF1PHM.ApplyDamage." + key);
    return [key,{input,percent}];
  }));
  return {
    read,
    toggle(a, key) {
      const input = read(a)[key].input;
      input.checked = !input.checked;
      input.change({ stopPropagation() {} });
      assert.equal(read(a)[key].input.checked,input.checked);
      return app.targets.get(a.uuid).total;
    },
  };
}
{
  const sourceActor = actor(), a = actor(fire(4),200), b = actor({},200);
  buff(sourceActor,{outgoingDamage:20});
  buff(sourceActor,{outgoingDamage:30});
  buff(sourceActor,{outgoingDamage:-25});
  buff(a,{damage:76});
  buff(a,{damage:-26});
  const incoming = buff(a,{}, {incoming:{enabled:true}});
  const options = () => ({ ...opts(a,44), targets:[a,b], value:44, sourceActor });
  const d = new Damage(options());
  const {read,toggle} = mountDamageDialog(d);
  assert.deepEqual(Object.values(read(a)).map(x=>x.percent),["50%","25%","76%","26%"]);
  assert.ok(Object.values(read(a)).every(x=>x.input.checked));
  assert.deepEqual(Object.keys(read(b)),["AttackerIncrease","AttackerDecrease"]);
  assert.equal(d.targets.get(a.uuid).total,75);
  assert.equal(toggle(a,"AttackerIncrease"),45);
  assert.equal(toggle(a,"AttackerDecrease"),60);
  assert.equal(toggle(a,"DefenderDecrease"),70);
  assert.equal(toggle(a,"DefenderIncrease"),40);
  assert.equal(toggle(a,"AttackerIncrease"),60);
  assert.equal(d.targets.get(b.uuid).total,55);
  assert.ok(Object.values(read(b)).every(x=>x.input.checked));
  d.targets.get(a.uuid).ratio = 0.5;
  d._refreshTargets();
  d.render();
  assert.equal(d.targets.get(a.uuid).total,27);
  assert.equal(read(a).DefenderIncrease.input.checked,false);
  assert.equal(new Damage(options()).targets.get(a.uuid).total,75);
  await commit(d);
  assert.deepEqual([hp(a).value,hp(b).value],[173,145]);
  assert.equal(recorder.getItemRecordedDamage(incoming),27);
  await ActorPF.applyDamage(44,{...options(),dialog:false});
  assert.deepEqual([hp(a).value,hp(b).value],[98,90]);
  console.log("PASS all four percentage controls, independent targets, refresh, apply, recorder and fresh defaults");
}
{
  const a = actor(), sourceActor = actor();
  const item = buff(sourceActor,{itemDamage:50});
  buff(a,{damage:25});
  buff(a,{damage:-25});
  const d = new Damage({...opts(a),value:20,item});
  const {read, toggle} = mountDamageDialog(d);
  assert.deepEqual(Object.keys(read(a)),["DefenderIncrease","DefenderDecrease"]);
  assert.equal(d.targets.get(a.uuid).total,30);
  assert.equal(toggle(a,"DefenderDecrease"),37);
  const healing = new Damage({targets:[a],value:-10,sourceActor});
  assert.deepEqual(mountDamageDialog(healing).read(a),{});
  console.log("PASS equal and opposite modifiers stay selectable, item modifiers and healing keep their own rules");
}
{
  const a = actor(fire(10)), sourceActor = actor();
  const incoming = buff(a, {damage: 50}, {incoming: {enabled: true, resets: ["rest"]}});
  const item = buff(sourceActor, {outgoingDamage: 100}, {outgoing: {enabled: true}});
  const d = new Damage({ value: 20, ...opts(a), item, sourceActor });
  assert.equal(d.targets.get(a.uuid).total, 30);
  await commit(d);
  assert.equal(hp(a).value, 70);
  assert.equal(recorder.getItemRecordedDamage(incoming), 30);
  assert.equal(recorder.getItemRecordedOutgoingDamage(item), 30);
  Hooks.callAll("pf1.rest", a);
  assert.equal(recorder.getItemRecordedDamage(incoming), 0);
  console.log("PASS post-defense percentages, incoming/outgoing recorder, rest reset");
}
{
  const a = actor(fire(5));
  hp(a).temp = 3;
  await a.applyDamage(20, opts(a));
  assert.deepEqual([hp(a).temp,hp(a).value],[0,88]);
  await ActorPF.applyDamage(20, {...opts(a,20,"nonlethal"), dialog:false});
  assert.equal(hp(a).nonlethal,20);
  await ActorPF.applyDamage(10, {...opts(a), element: {dataset:{ratio:"0.5"}}, dialog:false});
  assert.equal(hp(a).value,83);
  console.log("PASS direct typed damage, temporary HP, nonlethal, half button");
}
{
  // PF1's half button sends a halved value, the ratio and the full rolls.
  const wait = Damage.wait;
  let dialog;
  Damage.wait = async options => { dialog = new Damage(options); return null; };
  try {
    for (const [value, full, def, expected] of [[10,21,{},10], [10,20,fire(5),5], [-10,21,{},-10]]) {
      const a = actor(def);
      await ActorPF.applyDamage(value, {...opts(a,full), dialog:true, ratio:0.5, element:{dataset:{ratio:"0.5"}}});
      assert.equal(dialog._getTargetDamage(dialog.targets.get(a.uuid)), expected);
    }
  } finally { Damage.wait = wait; }
  console.log("PASS half button halves once in the dialog");
}
{
  const a = actor(), sourceActor = actor();
  hp(a).value = 40;
  const item = buff(sourceActor, {outgoingHealing:100, outgoingTemporaryHp:100});
  buff(a, {healing:50, temporaryHp:50});
  for (const [condition, expected] of [["maimed",55], ["haemorrhaged",55], ["decaying",25]]) {
    a.statuses = new Set([condition]);
    await a.applyDamage(-10, {sourceActor,item});
    assert.equal(hp(a).value,expected,condition);
  }
  await a.addTempHP(10, {sourceActor, sourceItem:item});
  assert.equal(hp(a).temp,30);
  await a.addTempHP(5, {set:true});
  assert.equal(hp(a).temp,5);
  console.log("PASS healing conditions and temporary HP grants");
}
async function card(formulas, mult = 2, type = "fire") {
  const part = formula => ({ formula, types: new Set([type]) });
  const action = Object.assign(new Action(), {
    item: {system:{}}, critRange:20, ability:{critMult:mult}, hasDamage:true, damageSources:[], damage: {parts: formulas.map(part)},
  });
  const data = {action:{ability:{critMult:mult}},item:{}};
  const attacks = [], template = Object.assign(new ChatAttack(), {damageRows: []});
  const shared = {chatAttacks:[], overrides:{}, baseline:{}, conditionalPartsCommon:{}, rollData:data,
    messageData:{system:{config:{critMult:mult},rolls:{attacks}}}, templateData:{attacks:[template]}};
  const damage = await action.rollDamage({data,shared});
  const critDamage = [];
  for (let i=1; i<mult; i++) critDamage.push(...await action.rollDamage({data,shared,critical:true}));
  shared.chatAttacks.push({});
  const sum = rolls => rolls.reduce((value,r) => value + r.total, 0);
  template.damage = {rolls:damage, total:sum(damage)};
  template.critDamage = {rolls:critDamage, total:sum(damage) + sum(critDamage)};
  template.finalize();
  attacks.push({damage:damage.map(r=>r.toJSON()), critDamage:critDamage.map(r=>r.toJSON())});
  Hooks.callAll("pf1.action.message.configure", {action,shared});
  assert.ok(shared.messageData.flags?.["pf1-php"] || shared.messageData.flags?.["pf1-damage-suite"]);
  assert.ok(template.damageRows.length);
  const message = JSON.parse(JSON.stringify(shared.messageData));
  const options = (targets,critical=false) => ({
    targets, message, attackIndex:0, critMult:critical ? mult : 0, isCritical:critical,
    instances: [...damage, ...(critical ? critDamage : [])].map(r => damagePart(r.total,r.options.damageType)),
  });
  return Object.assign(options, {template});
}
{
  const opts = await card(["10%hp.max"]);
  const a = actor(fire(3)), b = actor({},200);
  const d = new Damage({value:1, ...opts([a,b])});
  assert.equal(d.targets.get(a.uuid).total,7);
  assert.equal(d.targets.get(b.uuid).total,20);
  await commit(d);
  assert.equal(hp(a).value,93);
  assert.equal(hp(b).value,180);
  await ActorPF.applyDamage(0,{ ...opts([a]), dialog:false, element:{dataset:{ratio:"0.5"}} });
  assert.equal(hp(a).value,91);
  const mixed = await card(["0","5 + 10%hp.max"],3);
  await ActorPF.applyDamage(18, { ...mixed([a],true), dialog:false });
  assert.equal(hp(a).value,49);
  const total = { textContent:"18", closest: () => ({dataset:{damageType:"critical"}}) };
  const row = { dataset:{index:"0"}, querySelectorAll:selector => selector === '.pf1-php-label' ? [] : [total], querySelector:() => null };
  Hooks.callAll("pf1.message.render", mixed([a]).message, {querySelectorAll:selector => selector === ".chat-attack" ? [row] : []});
  assert.equal(total.textContent,"18");
  assert.equal(mixed.template.damageRows[1].normal.inlineRoll.lastChild.nodeValue,"5");
  assert.equal(mixed.template.damageRows[1].crit.inlineRoll.lastChild.nodeValue,"5");
  assert.equal(opts.template.damage.total,1);
  console.log("PASS HP percentage multi-target, half of placeholder, mixed critical with preceding zero");
}
{
  const mixed = await card(["10+10%hp.max"],2,"slashing");
  const {damage,critDamage,damageRows} = mixed.template;
  assert.equal(damage.total,11);
  assert.equal(critDamage.total,22);
  assert.equal(damage.rolls[0].inlineRoll.lastChild.nodeValue,"11");
  assert.equal(damageRows[0].normal.inlineRoll.lastChild.nodeValue,"10");
  assert.equal(damageRows[0].normal.inlineRoll.outerHTML,"10");
  assert.equal(damageRows[0].crit.inlineRoll.lastChild.nodeValue,"10");
  assert.deepEqual(damageRows[0].normal.damageType.names, ["slashing"]);
  assert.match(damageRows[1].normal.inlineRoll.outerHTML,/10% /);
  const a = actor({},200);
  const d = new Damage({value:11, ...mixed([a])});
  assert.equal(d.targets.get(a.uuid).total,30);
  await commit(d);
  assert.equal(hp(a).value,170);
  const multi = await card(["10+10%hp.max+5%hp.max"]);
  assert.equal(multi.template.damage.total,12);
  assert.equal(multi.template.damageRows[0].normal.inlineRoll.lastChild.nodeValue,"10");
  assert.deepEqual(multi.template.damageRows.slice(1).map(row => row.normal.inlineRoll.outerHTML), [
    "10% Maximum Hit Points", "5% Maximum Hit Points",
  ]);
  await ActorPF.applyDamage(12,{...multi([a]),dialog:false});
  assert.equal(hp(a).value,130);
  console.log("PASS mixed HP rows omit placeholders while totals, damage types and applied amounts stay independent");
}
{
  const c = await card(["10%hp.max + 10%hp.value"], 3, "slashing");
  const rows = c.template.damageRows;
  assert.deepEqual(rows.filter(row => row.normal).map(row => row.normal.inlineRoll.outerHTML), [
    "10% Maximum Hit Points", "10% Current Hit Points",
  ]);
  assert.deepEqual(rows.filter(row => row.crit).map(row => row.crit.inlineRoll.outerHTML), [
    "10% Maximum Hit Points", "10% Current Hit Points",
    "10% Maximum Hit Points", "10% Current Hit Points",
  ]);
  for (const row of rows) for (const side of [row.normal, row.crit]) {
    if (side) assert.deepEqual([...side.damageType.types], ["slashing"]);
  }
  const target = actor({},100);
  target.system.attributes.hp.value = 50;
  assert.equal(new Damage({value:2, ...c([target])}).targets.get(target.uuid).total, 15);
  assert.equal(new Damage({value:6, ...c([target],true)}).targets.get(target.uuid).total, 45);
  console.log("PASS multiple HP terms have separate typed normal and critical buttons and retain their combined damage");
}
{
  const { Tick } = await import("../src/health-over-time/periodic.mjs");
  const a = actor(fire(5));
  const incoming = buff(a, {}, {incoming: {enabled:true}});
  const d = {actor:a, combat:{id:"combat",round:4}, delta:{}, status:{bleed:{normal:0,nonlethal:0,temp:0,total:0}}};
  const tick = new Tick(d);
  await tick.damage({value:9,resolvedTypes:["fire"]});
  await tick.damage({value:9,resolvedTypes:["fire"]});
  await tick.apply(-8, {});
  assert.equal(recorder.getItemRecordedDamage(incoming),0);
  await tick.commit();
  assert.equal(hp(a).value,100);
  assert.equal(a.updates,1);
  assert.equal(d.status.bleed.total,8);
  assert.equal(recorder.getItemRecordedDamage(incoming),8);
  console.log("PASS independent periodic ER, one update, gross damage recorded at net zero");
}

{
  Math.clamp = (n,min,max) => Math.max(min,Math.min(max,n));
  const a = actor(fire(4));
  a.vigor = true;
  const {attributes} = a.system;
  attributes.vigor = {value:10,max:10,temp:2};
  attributes.wounds = {value:20,max:20};
  const item = buff(a, {}, {incoming:{enabled:true}});
  await ActorPF.applyDamage(20, {...opts(a),dialog:false,critMult:2});
  assert.deepEqual([attributes.vigor.temp,attributes.vigor.value,attributes.wounds.value],[0,0,14]);
  assert.equal(recorder.getItemRecordedDamage(item),18);
  console.log("PASS native vigor overflow and critical wounds");
}
{
  CONFIG.time = {roundTime:6};
  settings.set("pf1-damage-suite.chatcard", false);
  const a = actor(fire(2));
  a.activeOwner = game.user;
  a.type = "character";
  a.system.traits.fastHealing = "3";
  const item = buff(a, {}, {incoming:{enabled:true}});
  item.flags["pf1-health-over-time"] = { dot: {formula:"10",types:["fire"]} };
  a.itemFlags = { boolean: {dot:{sources:[item]}, bleed:{sources:[item]}} };
  const combat = {id:"live", round:1, turn:0, started:true, combatant:{actor:a,id:"one"}};
  const advance = () => Hooks.callAll("updateCombat",combat,{round:combat.round});
  const pending = [...advance(),...advance()];
  combat.round = 2;
  pending.push(...advance());
  await Promise.all(pending);
  await Promise.all(advance());
  assert.equal(a.updates,2);
  assert.equal(a.flags["pf1-health-over-time"].combatState.round,2);
  assert.equal(hp(a).value,90);
  assert.equal(recorder.getItemRecordedDamage(item),16);
  console.log("PASS full combat hook, overlapping rounds and duplicate legacy flags");
}

{
  // Simulate a token document reset invoking one PF1 roll-data hook per item.
  // Foundry rejects a getFlag call for a disabled predecessor module.
  let invalidScopes = 0;
  const a = actor({}, 200);
  a.isToken = true;
  a.uuid = "Scene.map.Token.target.Actor." + a.id;
  for (let index = 0; index < 500; index++) {
    const item = buff(a);
    item.flags = {};
    item.getFlag = () => { invalidScopes++; throw Error("Invalid scope"); };
  }
  const update = a.update.bind(a);
  a.update = async data => {
    await update(data);
    for (const item of a.items) Hooks.callAll("pf1.rollData", item, {});
    Hooks.callAll("updateActor", a, data);
    return a;
  };
  const log = console.log, timings = [];
  settings.set("pf1-damage-suite.debugLogging", true);
  try {
    console.log = (key, name, entry) => { if (key === "PF1 Damage Suite | Apply") timings.push(entry); };
    await commit(new Damage({ value:20, ...opts(a) }));
    await commit(new Damage({ value:-10, ...opts(a,10) }));
  } finally {
    settings.set("pf1-damage-suite.debugLogging", false);
    console.log = log;
  }
  assert.equal(hp(a).value, 190);
  assert.equal(a.updates, 2);
  assert.equal(invalidScopes, 0);
  assert.deepEqual(timings.map(t=>t.suiteRollDataCalls), [500,500]);
  assert.ok(timings.every(t=>t.actorApplyMs >= t.suiteRollDataMsWithinApply && t.recorderAfterApplyMs >= 0));
  const added = a.items.values().next().value;
  added.flags["pf1-phm"] = {modifiers:{damage:50}};
  added.flags["pf1-damage-recorder"] = {config:{incoming:{enabled:true}}};
  Hooks.callAll("updateItem", added, { flags: added.flags });
  await commit(new Damage({ value:20, ...opts(a) }));
  assert.equal(hp(a).value, 160);
  assert.equal(recorder.getItemRecordedDamage(added), 30);
  assert.equal(invalidScopes, 0);
  console.log("PASS flat damage and healing, zero invalid scope calls, timing and live config changes on a large actor");
}
{
  const base = actor(), token = actor(), target = actor();
  token.id = base.id;
  token.isToken = true;
  token.uuid = "Scene.map.Token.attacker.Actor." + base.id;
  const worldItem = buff(base, {outgoingDamage:100}, {outgoing:{enabled:true}});
  const tokenItem = buff(token, {outgoingDamage:25}, {outgoing:{enabled:true}});
  const incoming = buff(target, {}, {incoming:{enabled:true, allowedSourceUuids:[base.uuid]}});
  const message = {speaker:{actor:base.id,scene:"map",token:"attacker"},
    constructor:{getSpeakerActor:s=>s.token === "attacker" ? token : base}};
  let scans = 0;
  const original = base.items;
  Object.defineProperty(base, "items", {get(){scans++;return original;}});
  game.actors = new Map([[base.id,base]]);
  try {
    await commit(new Damage({value:20, ...opts(target), message}));
    assert.equal(hp(target).value, 75);
    assert.equal(recorder.getItemRecordedDamage(incoming), 25);
    assert.equal(recorder.getItemRecordedOutgoingDamage(tokenItem), 25);
    assert.equal(recorder.getItemRecordedOutgoingDamage(worldItem), 0);
    assert.equal(scans, 0);
  } finally { delete game.actors; }
  console.log("PASS unlinked attacker recorded once, base actor filters preserved and base inventory skipped");
}
{
  const a = actor(fire(3),100), b = actor(fire(7),200);
  buff(b,{damage:50});
  const c = await card(["10+10%hp.max"]);
  const data = c([a,b]), before = data.instances.map(p=>p.value);
  let preparations = 0;
  const prepare = Damage.prototype._prepareInstances;
  Damage.prototype._prepareInstances = function() { preparations++; return prepare.call(this); };
  try { await ActorPF.applyDamage(11, {...data, dialog:false}); }
  finally { Damage.prototype._prepareInstances = prepare; }
  assert.equal(preparations, 1);
  assert.deepEqual(data.instances.map(p=>p.value), before);
  assert.deepEqual([hp(a).value,hp(b).value], [83,166]);
  assert.deepEqual([a.updates,b.updates], [1,1]);
  console.log("PASS skipped multi-target application prepares once with independent percentages and defenses");
}
{
  const saved = globalThis.document;
  const c = await card(["10+10%hp.max"]);
  const message = c([actor()]).message;
  const handlebars = foundry.applications.handlebars;
  const helper = "koboldworks-pf1-little-helper";
  const calls = [];
  const node = tag => ({
    tag, children: [], matches: () => false,
    setAttribute(k, v) { this[k] = v; },
    addEventListener(name, fn, opts) { this[name] = fn; this.once = opts.once; },
    append(...nodes) {
      for (const child of nodes) child.parentElement = this;
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); },
  });
  const makeLabel = dataset => {
    const classes = new Set(["inline-preroll", "inline-formula", "inline-roll"]);
    return {...node("span"), dataset, classes, classList:{remove:(...names)=>names.forEach(n=>classes.delete(n))}};
  };
  const items = Object.keys(labels).map(hp=>makeLabel({phpLabelPct:"10",phpLabelHpType:hp}));
  items.push(makeLabel({phpTerms:JSON.stringify([{pctExpr:"10",hpType:"max"},{pctExpr:"7.5",hpType:"value"}])}));
  const root = {querySelectorAll:s=>s===".chat-attack .pf1-php-label"?items:[]};
  const type = node("div");
  const cell = node("td");
  cell.matches = selector => selector === "td.lil-melded-type";
  cell.childNodes = [items[0], type];
  items[0].parentElement = cell;
  // Only model the wrapper and totals that the percentage formatter modifies.
  globalThis.document = {createElement(tag) {
    if (tag !== "template") return node(tag);
    return {content: {querySelector: selector => selector === ".dice-tooltip" ? calls.at(-1).tooltip : null}};
  }};
  foundry.applications.handlebars = {async renderTemplate(path, data) {
    const totals = data.numericParts.map(() => ({ append(unit) { this.unit = unit; } }));
    const tooltip = {
      children: [node("wrapper")],
      querySelectorAll: selector => selector === ".part-total" ? totals : [],
      prepend(...nodes) { this.children.unshift(...nodes); },
    };
    calls.push({path, data, tooltip, totals});
    return "";
  }};
  try {
    for (let n=0; n<2; n++) Hooks.callAll("pf1.message.render",message,root);
    assert.deepEqual(items.map(i=>i.children[0].textContent), [
      ...Object.values(labels).map(hp=>"10% "+hp), "10% Maximum Hit Points + 7.5% Current Hit Points",
    ]);
    for(const label of items) {
      const [button, host] = label.children;
      const [details] = host.children;
      assert.equal(label.classes.size, 0);
      assert.equal(label.children.length, 2);
      assert.equal(button.tag, "button");
      assert.equal(button.type, "button");
      assert.equal(button.className, "pf1-php-button", "use PF1 styling without Little Helper");
      assert.equal(button["aria-label"], button.textContent);
      assert.equal(button.popoverTargetElement, details);
      assert.equal(host.className, "inline-roll pf1-php-tooltip");
      assert.equal(details.className, "dice-tooltip pf1-php-details");
      assert.equal(details.popover, "auto");
      assert.equal(details.once, true);
    }
    assert.equal(cell.children.length, 1);
    assert.equal(cell.children[0].className, "pf1-php-pair");
    assert.equal(cell.children[0].children[0], items[0]);
    assert.equal(cell.children[0].children[1], type);
    assert.equal(calls.length, 0);
    const single = items[0].children[0].popoverTargetElement;
    assert.equal(single.textContent, "10%hp.max");
    await single.beforetoggle();
    assert.equal(calls[0].path, "systems/pf1/templates/dice/tooltip.hbs");
    assert.deepEqual(calls[0].data, {parts: [], numericParts: [{flavor:"Maximum Hit Points",total:10}]});
    assert.deepEqual(single.children.map(el => el.tag), ["wrapper"]);
    game.modules.set(helper, {active:true});
    game.settings.settings = settings;
    const config = {enabled:true};
    const client = {"inline-roll-formula":config};
    settings.set(helper + ".config-client", client);
    const mixed = items.at(-1).children[0].popoverTargetElement;
    await mixed.beforetoggle();
    assert.deepEqual(calls[1].data.numericParts, [
      {flavor:"Maximum Hit Points",total:10}, {flavor:"Current Hit Points",total:7.5},
    ]);
    assert.deepEqual(calls[1].totals.map(t => t.unit), ["%", "%"]);
    assert.deepEqual(mixed.children.map(el => el.tag), ["div", "hr", "wrapper"]);
    assert.equal(mixed.children[0].textContent, "10%hp.max + 7.5%hp.value");
    config.enabled = false;
    const hidden = items[1].children[0].popoverTargetElement;
    await hidden.beforetoggle();
    assert.deepEqual(hidden.children.map(el => el.tag), ["wrapper"]);

    // Rerender the same card as the client switches grading independently
    // of melding and the formula heading, including the default setting.
    for (const grading of [undefined, false, true, false]) {
      if (grading === undefined) delete client["inline-roll-grading"];
      else client["inline-roll-grading"] = {enabled:grading};
      config.enabled = !grading;
      Hooks.callAll("pf1.message.render",message,root);
      for (const label of items) {
        const button = label.children[0];
        assert.equal(button.className.includes("pf1-php-graded"), grading ?? true);
        assert.equal(button.popoverTargetElement.popover, "auto");
      }
      assert.equal(cell.children.length, 1);
    }
    console.log("PASS percentage outlines follow Little Helper's Inline Roll Grading client setting");
  } finally {
    globalThis.document = saved;
    foundry.applications.handlebars = handlebars;
    game.modules.delete(helper);
    settings.delete(helper + ".config-client");
    delete game.settings.settings;
  }
  console.log("PASS full HP labels, melded renders, PF1 percentage rows and optional formula heading");
}
{
  const saved = globalThis.document;
  const labels = [];
  globalThis.document = {createElement() {
    const el = saved.createElement("span");
    labels.push(el);
    return el;
  }};
  try {
    const formula = "(8 + @action.ability.critMult)%hp.max";
    const c = await card([formula]);
    assert.deepEqual(labels.map(l => l.dataset.phpSide), ["normal", "crit"]);
    for (const label of labels) {
      assert.equal(label.dataset.phpFormula, formula);
      assert.equal(label.dataset.phpLabelPct, "10");
    }
    const target = actor({}, 200);
    await ActorPF.applyDamage(1, {...c([target]), dialog:false});
    assert.equal(hp(target).value, 180);
    labels.length = 0;
    await card([formula + " + 5%hp.value"]);
    assert.deepEqual(labels.map(l => [l.dataset.phpSide, l.dataset.phpLabelPct, l.dataset.phpLabelHpType]), [
      ["normal", "10", "max"], ["normal", "5", "value"],
      ["crit", "10", "max"], ["crit", "5", "value"],
    ]);
    assert.equal(labels[0].dataset.phpFormula, formula);
    assert.equal(labels[1].dataset.phpFormula, undefined);
  } finally { globalThis.document = saved; }
  console.log("PASS scaled percentage buttons retain the source formula and apply the resolved amount");
}
{
  const saved = globalThis.document;
  const labels = [];
  globalThis.document = {createElement() {
    const el = saved.createElement('span');
    labels.push(el);
    return el;
  }};
  try {
    await card(['10%hp.max + 10%hp.value'], 3);
    assert.deepEqual(labels.map(label=>[label.dataset.phpSide,label.dataset.phpPreviewMult]), [
      ['normal','1'], ['normal','1'], ['crit','1'], ['crit','1'], ['crit','1'], ['crit','1'],
    ]);
  } finally { globalThis.document = saved; }
  console.log('PASS critical percentage buttons identify their share of the complete critical roll');
}
{
  const c = await card(["10%hp.max + 10%hp.value"], 3);
  const target = actor({},100);
  hp(target).value = 50;
  const message = c([target]).message;
  const originalMessage = JSON.stringify(message);
  const other = actor({},200);
  const originalDocument = globalThis.document;
  const originalCanvas = globalThis.canvas;
  const originalMessages = game.messages;
  const originalGm = game.user.isGM;
  const token = {actor:target, document:{id:'preview-token'}};
  const header = total => ({textContent:String(total), dataset:{}, title:'', removeAttribute(name) { delete this[name]; }});
  const normal = header(2), critical = header(6);
  const makeLabel = (pct, type, side, multiplier) => {
    const button = {textContent:'', setAttribute(name,value) { this[name]=value; }, removeAttribute(name) { delete this[name]; }};
    const dataset = {phpLabelPct:pct, phpLabelHpType:type, phpSide:side};
    if (multiplier != null) dataset.phpPreviewMult = String(multiplier);
    const classes = new Set();
    return {dataset, classes, classList:{toggle(name, active) { if (active) classes.add(name); else classes.delete(name); }},
      querySelector: selector => selector === '.pf1-php-button' ? button : null, button};
  };
  // These critical labels are from cards saved before preview metadata existed.
  const buttons = [makeLabel('10','max','normal',1), makeLabel('10','value','normal',1),
    makeLabel('10','max','crit',null), makeLabel('10','value','crit',null),
    makeLabel('10','max','crit',null), makeLabel('10','value','crit',null)];
  const attack = {
    dataset:{index:'0'},
    querySelector(selector) { return selector.includes('data-damage-type="normal"') ? normal : critical; },
    querySelectorAll(selector) { return selector === '.pf1-php-label' ? buttons : []; },
  };
  const root = {dataset:{messageId:'preview-message'}, querySelectorAll(selector) { return selector === '.chat-attack' ? [attack] : []; }};
  globalThis.canvas = {ready:true, tokens:{controlled:[token]}};
  globalThis.document = {querySelectorAll: selector => selector === '.chat-message[data-message-id]' ? [root] : []};
  game.messages = new Map([['preview-message',message]]);
  const flush = async () => { await Promise.resolve(); };
  try {
    Hooks.callAll('pf1.message.render', message, root);
    assert.equal(normal.textContent, '15', 'Newly rendered cards preview the existing selection');
    assert.equal(critical.textContent, '45');
    Hooks.callAll('controlToken', token, true);
    await flush();
    assert.equal(normal.textContent, '15');
    assert.equal(critical.textContent, '45');
    assert.deepEqual(buttons.map(label=>label.button.textContent), ['10','5','10','5','10','5']);
    assert.ok(buttons.every(label=>label.classes.has('pf1-php-resolved')), 'Resolved buttons use compact styling');
    assert.equal(JSON.stringify(message), originalMessage, 'Preview must not change the message or its roll data');
    assert.ok(buttons[0].button['aria-label'].includes('Maximum Hit Points'));

    hp(target).value = 20;
    Hooks.callAll('updateActor', target, {}, {}, game.user.id);
    await flush();
    assert.equal(normal.textContent, '12');
    assert.equal(critical.textContent, '36');
    assert.deepEqual(buttons.map(label=>label.button.textContent), ['10','2','10','2','10','2']);

    hp(target).max = 15;
    hp(target).value = 15;
    Hooks.callAll('updateToken', token.document, {delta:{}}, {}, game.user.id);
    await flush();
    assert.equal(normal.textContent, '2', 'Percentage terms round individually');
    assert.deepEqual(buttons.slice(0,2).map(label=>label.button.textContent), ['1','1']);

    canvas.tokens.controlled = [token,{actor:other}];
    Hooks.callAll('controlToken', token, false);
    await flush();
    assert.equal(normal.textContent.trim(), '2');
    assert.equal(critical.textContent.trim(), '6');
    assert.equal(buttons[0].button.textContent, '10% Maximum Hit Points');
    assert.ok(buttons.every(label=>!label.classes.has('pf1-php-resolved')), 'Original labels restore their styling');
    assert.equal(JSON.stringify(message), originalMessage);
    canvas.tokens.controlled = [token];
    game.user.isGM = false;
    target.isOwner = false;
    Hooks.callAll('controlToken', token, true);
    await flush();
    assert.equal(normal.textContent.trim(), '2', 'Do not expose HP for a non-owned actor');
    target.isOwner = true;
    Hooks.callAll('controlToken', token, true);
    await flush();
    assert.equal(normal.textContent, '2');
    canvas.tokens.controlled = [];
    Hooks.callAll('controlToken', token, false);
    await flush();
    assert.equal(normal.textContent.trim(), '2');
    assert.equal(buttons[0].button.textContent, '10% Maximum Hit Points');
    hp(target).max = 100;
    hp(target).value = 50;
    let reads = 0;
    target.getRollData = () => { reads++; return {pct:20}; };
    const parts = message.flags['pf1-php'].phpData.attacks[0].normalParts;
    parts.flatMap(part=>part.terms).find(term=>term.hpType === 'max').pctExpr = '(@pct)';
    for (const i of [0,2,4]) buttons[i].dataset.phpLabelPct = '(@pct)';
    canvas.tokens.controlled = [token];
    // A message update rerenders the card and refreshes its cached terms.
    Hooks.callAll('pf1.message.render', message, root);
    reads = 0;
    Hooks.callAll('controlToken', token, true);
    Hooks.callAll('controlToken', token, true);
    await flush();
    assert.equal(normal.textContent, '25');
    assert.equal(critical.textContent, '75');
    assert.equal(buttons[0].button.textContent, '20');
    assert.equal(reads, 1, 'Coalesced previews share one actor roll-data snapshot');
    console.log('PASS selected-token preview, fractional grouping, critical repeats, HP updates and visibility');
  } finally {
    globalThis.document = originalDocument;
    globalThis.canvas = originalCanvas;
    game.messages = originalMessages;
    game.user.isGM = originalGm;
  }
}

{
  const c = await card(["10%hp.max + 10%hp.value"]);
  const target = actor({},100);
  hp(target).value = 50;
  const message = c([target]).message;
  const savedCanvas = globalThis.canvas, savedObserver = globalThis.IntersectionObserver;
  const savedFrame = globalThis.requestAnimationFrame;
  let callback, unobserved = 0, scheduled = [];
  globalThis.IntersectionObserver = class {
    constructor(fn) { callback = fn; }
    observe() {}
    unobserve() { unobserved++; }
  };
  globalThis.requestAnimationFrame = fn => { scheduled.push(fn); };
  globalThis.canvas = {ready:true, tokens:{controlled:[]}};
  const makeRoot = () => {
    const header = value => ({textContent:String(value), dataset:{}, getAttribute:()=>null,
      removeAttribute(name){delete this[name];}});
    const normal = header(2), critical = header(4);
    const labels = [['max','normal'],['value','normal'],['max','crit'],['value','crit']].map(([hpType,side]) => {
      const button = {textContent:'', setAttribute(name,value){this[name]=value;}, removeAttribute(name){delete this[name];}};
      return {dataset:{phpLabelPct:'10',phpLabelHpType:hpType,phpSide:side},
        classList:{toggle(){}}, querySelector:()=>button, button};
    });
    const attack = {dataset:{index:'0'},
      querySelector: selector => selector.includes('data-damage-type="normal"') ? normal : critical,
      querySelectorAll: selector => selector === '.pf1-php-label' ? labels : []};
    const root = {isConnected:true, querySelectorAll: selector => selector === '.chat-attack' ? [attack] : []};
    return {root,normal,critical};
  };
  try {
    const roots = Array.from({length:100}, makeRoot);
    for (const {root} of roots) Hooks.callAll('pf1.message.render', message, root);
    canvas.tokens.controlled = [{actor:target}];
    Hooks.callAll('controlToken', canvas.tokens.controlled[0], true);
    assert.equal(scheduled.length, 1);
    scheduled.shift()();
    assert.ok(roots.every(item=>item.normal.textContent === '2'));
    callback(roots.slice(0,5).map(({root}) => ({target:root,isIntersecting:true})));
    assert.equal(scheduled.length, 1, 'Visible entries share one scheduled refresh');
    scheduled.shift()();
    assert.equal(roots.filter(item=>item.normal.textContent === '15').length, 5);
    assert.equal(roots.filter(item=>item.normal.textContent === '2').length, 95);
    callback([{target:roots[99].root,isIntersecting:true}]);
    scheduled.shift()();
    assert.equal(roots[99].normal.textContent, '15', 'A card updates when it scrolls into view');
    roots[0].root.isConnected = false;
    callback([{target:roots[0].root,isIntersecting:false}]);
    assert.equal(unobserved, 1, 'Removed chat cards stop being observed');
    console.log('PASS viewport-limited refresh and detached-card cleanup');
  } finally {
    globalThis.canvas = savedCanvas;
    if (savedObserver === undefined) delete globalThis.IntersectionObserver;
    else globalThis.IntersectionObserver = savedObserver;
    if (savedFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = savedFrame;
  }
}
