/**
 * pf1-php — hooks.js
 */

import {
  FLAG_SCOPE, FLAG_KEY,
  parseTerms, resolveTerms, termsLabel, termsDisplayLabel, hasPhp, replacePhpFormulaData, PHP_TOKEN_TERM_RE, simplifyPctExpr, startsWithPhpTerm,
} from "./php-terms.js";
import { SUITE_MODULE_ID } from "../shared/module-ids.js";
import { registerSuiteWrapper } from "../shared/lib-wrapper.js";

const NAS_MODULE_ID = "nevelas-automation-suite";
const NAS_DAMAGE_MODULE_PATH = `/modules/${NAS_MODULE_ID}/src/features/automation/damage/systemApplyDamage.js`;
const PHP_DEFERRED_APPLY_RATIO = "_pf1phpDeferredApplyRatio";
let nasDamageApiPromise = null;
const staticApplyDamagePatchedPaths = new Set();

// ─────────────────────────────────────────────────────────────────────────────
// Stage 1 — Early patches (init hook)
// ─────────────────────────────────────────────────────────────────────────────

export function registerEarlyPatches() {
  const ST = foundry?.dice?.terms?.StringTerm;
  if (ST?.prototype && !ST.prototype._pf1phpEvalPatched) {
    const _o = ST.prototype.evaluate;
    // Compiled regex — only test once per term
    const HP_TERM_RE = /^hp\.(max|value|missing|offset|temp|nonlethal)$/;
    ST.prototype.evaluate = function(opts = {}) {
      if (HP_TERM_RE.test(this.term) || PHP_TOKEN_TERM_RE.test(this.term)) {
        this._evaluated = true;
        Object.defineProperty(this, "total", { get: () => 1, configurable: true, enumerable: true });
        return this;
      }
      return _o.call(this, opts);
    };
    ST.prototype._pf1phpEvalPatched = true;
  }

  const Roll = foundry?.dice?.Roll ?? globalThis.Roll;
  if (Roll && !Roll._pf1phpRFDPatched) {
    const _o = Roll.replaceFormulaData;
    Roll.replaceFormulaData = function(formula, data, opts) {
      if (!hasPhp(formula)) return _o.call(this, formula, data, opts);
      const tokenized = replacePhpFormulaData(formula, data, opts, (expr, rd, ropts) => _o.call(this, expr, rd, ropts));
      return _o.call(this, tokenized, data, opts);
    };
    Roll._pf1phpRFDPatched = true;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 2 — Main hooks (ready hook)
// ─────────────────────────────────────────────────────────────────────────────

function patchFormulaActionDamage() {
  const f = pf1?.utils?.formula;
  if (!f?.actionDamage || f.actionDamage._pf1phpPatched) return;
  const _o = f.actionDamage;
  f.actionDamage = function(action, opts) {
    const saved = [];
    for (const arr of [action.damage?.parts, action.damage?.critParts, action.damage?.nonCritParts]) {
      for (const p of arr ?? []) {
        if (typeof p?.formula !== "string" || !hasPhp(p.formula)) continue;
        saved.push({ p, orig: p.formula });
        try { p.formula = parseTerms(p.formula).cleaned; } catch (_) { saved.pop(); }
      }
    }
    try   { return _o.call(this, action, opts); }
    finally { for (const { p, orig } of saved) { try { p.formula = orig; } catch (_) { /**/ } } }
  };
  f.actionDamage._pf1phpPatched = true;
}

function getOptionsAttackIndex(options = {}) {
  const direct = Number.parseInt(options.attackIndex, 10);
  if (Number.isInteger(direct)) return direct;

  const fromElement = Number.parseInt(
    options.element?.closest?.("[data-index]")?.dataset?.index,
    10
  );
  return Number.isInteger(fromElement) ? fromElement : null;
}

function resolveAttackPhpContext(options = {}) {
  const phpData = options.message?.flags?.[FLAG_SCOPE]?.[FLAG_KEY];
  if (!phpData) return { phpData: null, resolvedAttackIdx: 0, attackPhp: null };
  const attackIdx = getOptionsAttackIndex(options);
  const resolvedAttackIdx = Number.isInteger(attackIdx) ? attackIdx : 0;
  return {
    phpData,
    resolvedAttackIdx,
    attackPhp: getAttackPhpData(phpData, resolvedAttackIdx),
  };
}

function isCriticalApply(options = {}) {
  return options.element?.dataset?.type === "critical"
      || (options.critMult ?? 0) > 0
      || options.isCritical === true;
}

function normalizePositiveRatio(value) {
  return Number.isFinite(value) && value > 0 ? value : 1;
}

function clonePhpParts(parts = []) {
  return parts.map(({ terms, damageType, phpOnly, placeholderValue, partIdx, critRollIdx }) => ({
    terms: terms.map(term => ({ ...term })),
    damageType: cloneTypeIds(damageType),
    phpOnly,
    placeholderValue,
    partIdx,
    critRollIdx,
  }));
}

function cloneDamageTypeSpec(damageType = {}) {
  if (damageType instanceof Set) return [...damageType];
  if (Array.isArray(damageType)) return [...damageType];
  if (damageType && typeof damageType === "object") {
    return {
      ...damageType,
      values: Array.isArray(damageType.values) ? [...damageType.values] : damageType.values,
    };
  }
  return damageType;
}

function cloneTypeIds(typeIds = []) {
  if (typeIds instanceof Set) return [...typeIds];
  return Array.isArray(typeIds) ? [...typeIds] : [];
}

function cloneEntry(entry = {}) {
  return {
    raw: Math.max(0, Number(entry?.raw) || 0),
    typeIds: cloneTypeIds(entry?.typeIds),
  };
}

function cloneEntries(entries = []) {
  return entries.map(cloneEntry);
}

function injectSyntheticZeroBaseParts(parts = []) {
  if (!Array.isArray(parts)) return;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || part._pf1phpSyntheticZeroBase) continue;
    if (part.type !== "normal") continue;
    if (typeof part.base !== "string" || !startsWithPhpTerm(part.base)) continue;
    if (parts[i - 1]?._pf1phpSyntheticZeroBase) continue;

    const synthetic = {
      base: "0",
      damageType: cloneDamageTypeSpec(part.damageType),
      extra: i === 0 && Array.isArray(part.extra) ? [...part.extra] : [],
      type: part.type,
      _pf1phpSyntheticZeroBase: true,
    };
    if (i === 0 && Array.isArray(part.extra)) part.extra = [];

    parts.splice(i, 0, synthetic);
    i++;
  }
}

function ensureAttackPhpState(action, rollData = {}) {
  const attackIdx = Number.isInteger(rollData?.attackCount) ? rollData.attackCount : 0;
  action.__pf1phpAttacks ??= [];
  action.__pf1phpAttacks[attackIdx] ??= {
    normalParts: [],
    critParts: [],
    nonCritParts: [],
    syntheticParts: [],
    normalRollTypes: [],
    critRollTypes: [],
    seenParts: new Set(),
    seenSyntheticParts: new Set(),
    hasRealDice: false,
  };
  return { attackIdx, state: action.__pf1phpAttacks[attackIdx] };
}

function getAttackPhpData(phpData, attackIdx) {
  if (!phpData) return null;
  if (Array.isArray(phpData.attacks)) {
    const idx = Number.isInteger(attackIdx) && attackIdx >= 0 ? attackIdx : 0;
    return phpData.attacks[idx] ?? null;
  }
  return phpData;
}

function getNormalizedMultiplier(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function isTruthyHalfFlag(value) {
  if (value === true) return true;
  if (typeof value === "number") return Math.abs(value - 0.5) < 1e-8;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "half" || normalized === "0.5" || normalized === "50%" || normalized === "true";
}

function hasHalfToken(value) {
  if (value == null) return false;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return false;
  return normalized.includes("applyhalf")
    || normalized.includes("healhalf")
    || normalized === "half"
    || normalized === "0.5"
    || normalized === "50%"
    || /\bhalf\b/.test(normalized);
}

function getButtonMultiplier(options = {}) {
  for (const value of [
    options.buttonMultiplier,
    options.applyMultiplier,
    options.multiplier,
    options.element?.dataset?.multiplier,
    options.element?.dataset?.applyMultiplier,
    options.element?.dataset?.ratio,
  ]) {
    const normalized = getNormalizedMultiplier(value);
    if (normalized != null) return normalized;
  }

  for (const value of [
    options.applyHalf,
    options.isHalf,
    options.half,
    options.element?.dataset?.half,
    options.element?.dataset?.applyHalf,
  ]) {
    if (isTruthyHalfFlag(value)) return 0.5;
  }

  for (const value of [
    options.element?.dataset?.tooltip,
    options.element?.dataset?.action,
    options.element?.dataset?.mode,
    options.element?.dataset?.type,
    options.element?.dataset?.value,
    options.element?.ariaLabel,
    options.element?.title,
    options.element?.textContent,
  ]) {
    if (hasHalfToken(value)) return 0.5;
  }

  return 1;
}

function isHealingApply(value = 0, options = {}) {
  if ((Number(value) || 0) < 0 || (Number(options?.value) || 0) < 0) return true;
  if (
    options?.healing === true
    || options?.isHealing === true
    || options?.nasHealing === true
    || options?._pf1phpIsHealing === true
  ) {
    return true;
  }

  const dataset = options?.element?.dataset;
  return dataset?.tooltip === "PF1.ApplyHealth.Heal"
    || dataset?.nasHealingMode === "healing-clone"
    || dataset?.nasHealingExtra === NAS_MODULE_ID;
}

function getEffectiveApplyRatio(buttonMultiplier = 1, targetRatio = 1) {
  const button = Number.isFinite(buttonMultiplier) && buttonMultiplier > 0 ? buttonMultiplier : 1;
  const target = normalizePositiveRatio(targetRatio);
  if (button === 1) return target;
  if (target === 1) return button;
  if (Math.abs(button - target) < 1e-8) return target;
  return button * target;
}

function getPhpBaseRatio(buttonMultiplier = 1, targetRatio = 1) {
  const button = Number.isFinite(buttonMultiplier) && buttonMultiplier > 0 ? buttonMultiplier : 1;
  const target = normalizePositiveRatio(targetRatio);
  if (button >= 1) return target;
  if (target >= 1) return 1;
  return Math.min(1, target / button);
}

function getApplyRatios(buttonMultiplier = 1, targetRatio = 1) {
  const ratio = normalizePositiveRatio(targetRatio);
  return {
    applyRatio: getEffectiveApplyRatio(buttonMultiplier, ratio),
    phpBaseRatio: getPhpBaseRatio(buttonMultiplier, ratio),
  };
}

function scaleFinalPhpAmount(amount, buttonMultiplier = 1) {
  const total = Math.max(0, Number(amount) || 0);
  const multiplier = Number.isFinite(buttonMultiplier) ? buttonMultiplier : 1;
  if (multiplier === 1) return total;
  return total * multiplier;
}

function finalizePhpAmount(baseAmount, buttonMultiplier = 1, _isHealing = false, useBaseAmount = false) {
  if (useBaseAmount) return baseAmount;
  const scaled = scaleFinalPhpAmount(baseAmount, buttonMultiplier);
  return Math.floor(scaled);
}

function unscaleHalfReduction(amount, buttonMultiplier = 1) {
  const value = Math.max(0, Number(amount) || 0);
  const button = Number.isFinite(buttonMultiplier) && buttonMultiplier > 0 ? buttonMultiplier : 1;
  if (button >= 1) return value;
  return Math.round(value / button);
}

function getReductionAmount(reduction = 0) {
  if (reduction && typeof reduction === "object") {
    for (const key of ["total", "value", "amount", "hardness"]) {
      if (reduction[key] == null) continue;
      return Math.max(0, Number(reduction[key]) || 0);
    }
    return 0;
  }
  return Math.max(0, Number(reduction) || 0);
}

function getReductionHardnessAmount(reduction = 0) {
  if (reduction && typeof reduction === "object") {
    if (reduction.hardness != null) return Math.max(0, Number(reduction.hardness) || 0);
    return getReductionAmount(reduction);
  }
  return Math.max(0, Number(reduction) || 0);
}

function consumeHalfBootstrapSeed(options = {}, fallbackValue = 0) {
  if (!options || !Object.prototype.hasOwnProperty.call(options, "_pf1phpHalfBootstrap")) return 0;

  const rawSeed = options._pf1phpHalfBootstrap;
  delete options._pf1phpHalfBootstrap;

  if (rawSeed === true) return Math.max(0, Number(fallbackValue) || 0);
  return Math.max(0, Number(rawSeed) || 0);
}

function prepareStaticPhpApply(value = 0, options = {}) {
  const phpData = options._pf1phpNasResolved === true ? null : options.message?.flags?.[FLAG_SCOPE]?.[FLAG_KEY];
  if (!phpData) return value;

  const attackIdx = getOptionsAttackIndex(options);
  if (attackIdx != null) options.attackIndex = attackIdx;
  const attackPhp = getAttackPhpData(phpData, attackIdx);
  const attackAllPhp = attackPhp?.allPhp === true;
  const isHealing = isHealingApply(value, options);
  if (isHealing) options._pf1phpIsHealing = true;

  const applyAsNonlethal = shouldApplyAsNonlethal({
    attackPhp,
    options,
    isHealing,
  });
  if (attackAllPhp) options.asNonlethal = applyAsNonlethal;
  else if (applyAsNonlethal) options.asNonlethal = true;

  if (attackAllPhp && !isHealing && getButtonMultiplier(options) < 1 && (Number(value) || 0) <= 0) {
    options._pf1phpHalfBootstrap = 1;
    return 1;
  }

  return value;
}

function getStaticActorPFTargets() {
  const candidates = [
    ["pf1.documents.ActorPF.applyDamage", pf1?.documents?.ActorPF],
    ["pf1.documents.actor.ActorPF.applyDamage", pf1?.documents?.actor?.ActorPF],
  ];
  const targets = [];
  const seen = new Set();
  for (const [path, ActorPF] of candidates) {
    if (typeof ActorPF?.applyDamage !== "function") continue;
    if (seen.has(ActorPF)) continue;
    seen.add(ActorPF);
    targets.push({ ActorPF, path });
  }
  return targets;
}

function patchStaticApplyDamage() {
  const targets = getStaticActorPFTargets();
  if (!targets.length) return;

  const wrapper = async function(wrapped, value = 0, options = {}) {
    value = prepareStaticPhpApply(value, options);
    return wrapped.call(this, value, options);
  };

  for (const { ActorPF, path } of targets) {
    if (staticApplyDamagePatchedPaths.has(path)) continue;

    if (globalThis.libWrapper?.register) {
      registerSuiteWrapper(
        path,
        wrapper,
        libWrapper.WRAPPER,
        { id: `php-static-apply-damage:${path}`, order: 10 },
      );
    } else if (!ActorPF._pf1phpStaticApplyPatched) {
      const _o = ActorPF.applyDamage;
      ActorPF.applyDamage = async function(value = 0, options = {}) {
        return wrapper.call(this, (nextValue, nextOptions) => _o.call(this, nextValue, nextOptions), value, options);
      };
      ActorPF._pf1phpStaticApplyPatched = true;
    }
    staticApplyDamagePatchedPaths.add(path);
  }
}

function getApplyDamageContext(app) {
  return {
    ...(app?.extraOptions ?? {}),
    ...(app?.damageOptions ?? {}),
    ratio: 1,
    value: app?.isHealing ? -Math.abs(app?.value ?? 0) : Math.abs(app?.value ?? 0),
  };
}

function getApplyTargets(app) {
  const targets = app?.targets;
  if (!targets) return [];
  if (Array.isArray(targets)) return targets.filter(Boolean);
  if (targets instanceof Map) return [...targets.values()].filter(Boolean);
  if (typeof targets.values === "function") {
    try {
      return [...targets.values()].filter(Boolean);
    } catch (_) {
      return [];
    }
  }
  if (typeof targets.first === "function" && targets.size === 1) {
    const target = targets.first();
    return target ? [target] : [];
  }
  return [];
}

function getSystemMessageAttacks(message) {
  return message?.systemRolls?.attacks ?? message?.system?.rolls?.attacks ?? [];
}

function getSystemAttack(message, attackIdx = 0) {
  const attacks = getSystemMessageAttacks(message);
  const idx = Number.isInteger(attackIdx) && attackIdx >= 0 ? attackIdx : 0;
  return attacks[idx] ?? null;
}

function getRollPhpPlaceholderValue(roll) {
  if (!roll?.options) return 0;
  if (roll.options.phpPlaceholderValue != null) return Math.max(0, Number(roll.options.phpPlaceholderValue) || 0);
  if (roll.options.phpPhantomValue != null) return Math.max(0, Number(roll.options.phpPhantomValue) || 0);
  if (roll.options.phpPlaceholder) return Math.max(0, Number(roll.total) || 0);
  return 0;
}

function getRollNonPhpRemainder(roll) {
  if (!roll) return 0;
  const total = Math.max(0, Number(roll.total) || 0);
  return Math.max(0, total - getRollPhpPhantom(roll));
}

function hasRollNonPhpAmount(roll) {
  return getRollNonPhpRemainder(roll) > 0;
}

function getInstanceTypeIds(instance = {}) {
  if (instance.typeIds instanceof Set) return [...instance.typeIds];
  if (instance.types instanceof Set) return [...instance.types];
  if (Array.isArray(instance.types)) return [...instance.types];
  if (Array.isArray(instance.typeIds)) return [...instance.typeIds];
  return [];
}

function shouldApplyAsNonlethal({ attackPhp = null, options = null, isHealing = false } = {}) {
  if (isHealing) return false;
  if (options?.asNonlethal === true) return true;
  if (attackPhp?.hasNonlethal === true) return true;
  return false;
}

function getEntryKey(typeIds = []) {
  return normalizeDamageTypeIds(typeIds).join("|");
}

function entriesFromInstances(instances = []) {
  return mergeDamageInstances(
    (instances ?? []).map((instance) => ({
      raw: Math.max(0, Number(instance?.value ?? instance?.raw) || 0),
      typeIds: cloneTypeIds(getInstanceTypeIds(instance)),
    }))
  );
}

function getApplyBaseEntries(app) {
  if (Array.isArray(app?._pf1phpBaseEntries)) {
    return cloneEntries(app._pf1phpBaseEntries);
  }
  return entriesFromInstances(app?.instances ?? []);
}

function subtractEntries(entries = [], subtractors = []) {
  const remaining = new Map();

  for (const entry of entries) {
    const raw = Math.max(0, Number(entry?.raw) || 0);
    if (!raw) continue;
    const typeIds = normalizeDamageTypeIds(entry.typeIds ?? []);
    remaining.set(getEntryKey(typeIds), { raw, typeIds });
  }

  for (const subtractor of subtractors) {
    const raw = Math.max(0, Number(subtractor?.raw) || 0);
    if (!raw) continue;
    const key = getEntryKey(subtractor.typeIds ?? []);
    const entry = remaining.get(key);
    if (!entry) continue;
    entry.raw = Math.max(0, entry.raw - raw);
  }

  return [...remaining.values()].filter((entry) => entry.raw > 0);
}

function buildPhpRawEntries(attackPhp, actor, isCrit, critMult, context = {}) {
  if (!attackPhp || !actor) return [];

  const hp = context.hp ?? actor.system?.attributes?.hp;
  if (!hp) return [];
  // Share one lazy roll-data snapshot without mutating the caller's context.
  let rollData;
  const resolveContext = {
    hp,
    get rollData() { return rollData ??= context.rollData ?? actor.getRollData?.() ?? {}; },
  };
  const entries = [];
  const pushEntry = (part, mult) => {
    const raw = Math.max(0, Number(resolveTerms(part.terms, actor, mult, resolveContext)) || 0);
    if (!raw) return;
    entries.push({ raw, typeIds: cloneTypeIds(part.damageType) });
  };

  for (const part of attackPhp.normalParts ?? []) pushEntry(part, isCrit ? critMult : 1);
  if (isCrit) for (const part of attackPhp.critParts ?? []) pushEntry(part, Math.max(1, critMult - 1));
  for (const part of attackPhp.nonCritParts ?? []) pushEntry(part, 1);

  return entries;
}

function entriesToDamageInstances(entries = []) {
  return entries.map(({ raw, typeIds }) => ({
    formula: String(raw),
    value: raw,
    types: cloneTypeIds(typeIds),
  }));
}

function scaleEntriesForApplyRatio(entries = [], ratio = 1) {
  const normalizedRatio = normalizePositiveRatio(ratio);
  return mergeDamageInstances(
    entries.map((entry) => ({
      raw: Math.floor(Math.max(0, Number(entry?.raw) || 0) * normalizedRatio),
      typeIds: cloneTypeIds(entry?.typeIds),
    }))
  );
}

function canDeferPhpNasApplyRatio() {
  return pf1?.applications?.ApplyDamage?._pf1PhmPatched === true;
}

function getDeferredPhpNasApplyRatio(context = {}) {
  if (context.isHealing === true) return 1;
  const ratio = normalizePositiveRatio(context.ratio);
  return ratio > 0 && ratio < 1 && canDeferPhpNasApplyRatio() ? ratio : 1;
}

function collectDamageIdsFromEntries(entries = []) {
  return new Set(entries.flatMap((entry) => entry?.typeIds ?? []).map((id) => String(id)).filter(Boolean));
}

function isNasDamageAutomationEnabled() {
  const mod = game.modules?.get?.(NAS_MODULE_ID);
  if (!mod?.active) return false;
  try {
    return game.settings.get(NAS_MODULE_ID, "enableDamageAutomation") === true;
  } catch (_) {
    return false;
  }
}

async function getNasDamageApi() {
  if (!isNasDamageAutomationEnabled()) return null;

  nasDamageApiPromise ??= import(NAS_DAMAGE_MODULE_PATH)
    .catch((error) => {
      nasDamageApiPromise = null;
      console.warn("PF1-PHP | NAS damage API import failed; falling back to PF1 apply damage.", error);
      return null;
    });

  const api = await nasDamageApiPromise;
  return typeof api?.applyNasHeadlessDamage === "function" ? api : null;
}

function getDamageVulnerabilityLookup(damageVulnerabilities = null) {
  if (!damageVulnerabilities) return null;
  const standard = damageVulnerabilities.standard;
  const customRaw = damageVulnerabilities.custom ?? [];
  const custom = new Set((Array.isArray(customRaw) ? customRaw : Array.from(customRaw)).map((value) => String(value).toLowerCase()));
  if (!standard?.size && custom.size === 0) return null;
  return { standard, custom };
}

function getCustomDamageVulnerabilityLookup(damageVulnerabilities = null) {
  const lookup = getDamageVulnerabilityLookup(damageVulnerabilities);
  if (!lookup?.custom?.size) return null;
  return { standard: new Set(), custom: lookup.custom };
}

function applyManualVulnerabilityToEntries(entries = [], vulnerabilityLookup = null) {
  const standard = vulnerabilityLookup?.standard;
  const custom = vulnerabilityLookup?.custom;

  return entries.map((entry) => {
    const typeIds = cloneTypeIds(entry?.typeIds);
    const matches = typeIds.some((typeId) =>
      standard?.has?.(typeId) || custom?.has?.(String(typeId).toLowerCase())
    );
    const raw = Math.max(0, Number(entry?.raw) || 0);
    return {
      raw: matches ? Math.floor(raw * 1.5) : raw,
      typeIds,
    };
  });
}

function getRelevantDamageTypeChoices(trait, damageIds = new Set(), { vulnerabilities = false } = {}) {
  const choices = [];
  if (!trait) return choices;

  for (const typeId of trait.standard ?? []) {
    if (!damageIds.has(typeId)) continue;
    const type = getDamageTypeMeta(typeId);
    if (vulnerabilities && !type?.isEnergy) continue;
    choices.push({ label: type?.name || typeId, id: typeId, active: true, disabled: false });
  }

  for (const custom of trait.custom ?? []) {
    choices.push({ label: custom });
  }

  return choices;
}

function mergeDamageTypeChoices(current = [], next = []) {
  const existingByKey = new Map();

  for (const choice of current ?? []) {
    const key = choice?.id ? `id:${choice.id}` : `label:${choice?.label ?? ""}`;
    existingByKey.set(key, choice);
  }

  return (next ?? []).map((choice) => {
    const key = choice?.id ? `id:${choice.id}` : `label:${choice?.label ?? ""}`;
    const existing = existingByKey.get(key);
    return existing
      ? { ...choice, active: existing.active ?? choice.active, disabled: existing.disabled ?? choice.disabled }
      : choice;
  });
}

function syncTargetDamageTypeChoices(target, entries = []) {
  if (!target?.defenses) return;

  const damageIds = collectDamageIdsFromEntries(entries);
  target.di = mergeDamageTypeChoices(target.di, getRelevantDamageTypeChoices(target.defenses?.di, damageIds));
  target.dv = mergeDamageTypeChoices(
    target.dv,
    getRelevantDamageTypeChoices(target.defenses?.dv, damageIds, { vulnerabilities: true })
  );
  target.haveDIV = !!(target.di?.length || target.dv?.length);
}

function applyTargetVulnerabilityFallback(target) {
  const vulnIds = new Set((target?.dv ?? []).filter((choice) => choice?.active && choice?.id).map((choice) => choice.id));
  if (!vulnIds.size) return 0;

  let amplified = 0;
  for (const instance of target.instances ?? []) {
    const typeIds = getInstanceTypeIds(instance);
    if (!typeIds.some((typeId) => vulnIds.has(typeId))) continue;

    const amp = Math.floor(Math.max(0, Number(instance?.total) || 0) * 0.5);
    if (!amp) continue;

    instance.total += amp;
    amplified += amp;
  }

  if (!amplified) return 0;

  target.amplification ??= { total: 0 };
  target.amplification.total = (Number(target.amplification.total) || 0) + amplified;
  target.value = (Number(target.value) || 0) + amplified;
  target.total = target.value;
  return amplified;
}

function buildApplyRebuildState(app) {
  if (!app) return null;
  if (app.options?._pf1phpNasResolved === true || app._pf1phpNasResolved === true) return null;

  const context = getApplyDamageContext(app);
  const { phpData, resolvedAttackIdx, attackPhp } = resolveAttackPhpContext(context);
  if (!attackPhp) return null;

  const isCrit = isCriticalApply(context);
  const critMult = isCrit ? (phpData?.critMult ?? context.critMult ?? 2) : 1;
  const buttonMultiplier = getButtonMultiplier(context);
  const isHealing = app?.isHealing === true;
  const cached = app._pf1phpApplyRebuildState;

  if (
    cached
    && cached.message === context.message
    && cached.resolvedAttackIdx === resolvedAttackIdx
    && cached.attackPhp === attackPhp
    && cached.isCrit === isCrit
    && cached.critMult === critMult
    && cached.buttonMultiplier === buttonMultiplier
    && cached.isHealing === isHealing
  ) {
    return { context, state: cached };
  }

  // Preserve the original non-PHP bundle once so per-target rebuilds can reuse it.
  app._pf1phpBaseEntries ??= entriesFromInstances(app?.instances ?? []);
  const sysAtk = getSystemAttack(context.message, resolvedAttackIdx);
  const state = {
    message: context.message,
    resolvedAttackIdx,
    attackPhp,
    isCrit,
    critMult,
    buttonMultiplier,
    baseEntries: getApplyBaseEntries(app),
    phantomEntriesRaw: sysAtk ? buildPhantomEntries(sysAtk, attackPhp, isCrit) : [],
    useNasManualVulnerability: isNasDamageAutomationEnabled() && !isHealing,
    isHealing,
  };
  app._pf1phpApplyRebuildState = state;

  return { context, state };
}

function rebuildTargetForPhpApply(app, target) {
  const rebuildState = buildApplyRebuildState(app);
  if (!rebuildState || !target?.actor) return null;

  const { context, state } = rebuildState;
  const { attackPhp, isCrit, critMult, buttonMultiplier, baseEntries, phantomEntriesRaw, useNasManualVulnerability, isHealing } = state;
  const { applyRatio } = getApplyRatios(buttonMultiplier, target?.ratio ?? context.ratio);
  const phantomVulnerabilityLookup = useNasManualVulnerability
    ? getDamageVulnerabilityLookup(target.actor.system?.traits?.dv)
    : null;
  const phpVulnerabilityLookup = useNasManualVulnerability
    ? getCustomDamageVulnerabilityLookup(target.actor.system?.traits?.dv)
    : null;
  const hp = target.actor.system?.attributes?.hp;

  const phantomEntries = phantomEntriesRaw.length
    ? mergeDamageInstances(applyManualVulnerabilityToEntries(phantomEntriesRaw, phantomVulnerabilityLookup))
    : [];
  const nonPhpEntries = phantomEntries.length ? subtractEntries(baseEntries, phantomEntries) : baseEntries;
  const phpEntries = mergeDamageInstances(
    applyManualVulnerabilityToEntries(buildPhpRawEntries(attackPhp, target.actor, isCrit, critMult, { hp }), phpVulnerabilityLookup)
  );
  const rebuiltEntries = mergeDamageInstances([...nonPhpEntries, ...phpEntries]);

  return {
    applyRatio,
    attackAllPhp: attackPhp.allPhp === true,
    asNonlethal: shouldApplyAsNonlethal({
      attackPhp,
      entries: rebuiltEntries,
      options: context,
      isHealing,
    }),
    entries: rebuiltEntries,
    instances: entriesToDamageInstances(rebuiltEntries),
    manualVulnerabilityApplied: useNasManualVulnerability,
    value: rebuiltEntries.reduce((sum, entry) => sum + entry.raw, 0),
  };
}

function setAppDamageState(app, instances = [], value = 0) {
  if (!Array.isArray(app?.instances)) return false;
  app.instances.splice(0, app.instances.length, ...(instances ?? []));
  app.value = value;
  return true;
}

function refreshTargetAfterPhpRebuild(app, target, rebuilt) {
  target.ratio = rebuilt.applyRatio;
  syncTargetDamageTypeChoices(target, rebuilt.entries);

  if (typeof app?._refreshTarget === "function" && target?.uuid) {
    const priorAmplification = Number(target?.amplification?.total) || 0;
    app._refreshTarget(target.uuid);
    const currentAmplification = Number(target?.amplification?.total) || 0;
    if (!app.isHealing && !rebuilt.manualVulnerabilityApplied && currentAmplification === priorAmplification) {
      applyTargetVulnerabilityFallback(target);
    }
    return;
  }

  if (typeof app?._refreshTargets === "function") {
    app._refreshTargets();
  }
}

function applyRebuiltTargetState(app, target, rebuilt) {
  if (!setAppDamageState(app, rebuilt.instances, rebuilt.value)) return false;
  refreshTargetAfterPhpRebuild(app, target, rebuilt);
  return true;
}

function isActorDocument(value) {
  return value?.documentName === "Actor";
}

function toActorDocument(target) {
  if (!target) return null;
  if (isActorDocument(target)) return target;
  if (isActorDocument(target.actor)) return target.actor;
  if (isActorDocument(target.document?.actor)) return target.document.actor;
  if (isActorDocument(target.object?.actor)) return target.object.actor;
  return null;
}

function toArray(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value[Symbol.iterator] === "function") return Array.from(value);
  return [value];
}

function tokenDocumentKey(tokenDocument) {
  return String(tokenDocument?.uuid ?? tokenDocument?.id ?? "");
}

function fromUuidSyncSafe(uuid) {
  try {
    return globalThis.fromUuidSync?.(uuid) ?? globalThis.foundry?.utils?.fromUuidSync?.(uuid) ?? null;
  } catch (_) {
    return null;
  }
}

function messageTargetTokenDocuments(message) {
  const ids = message?.system?.targets;
  if (!Array.isArray(ids) || !ids.length) return [];
  return ids.map((id) => globalThis.canvas?.scene?.tokens?.get?.(id) ?? fromUuidSyncSafe(id)).filter(Boolean);
}

function hasInvalidControlledTargetsForMessage(message) {
  const cardTargets = messageTargetTokenDocuments(message);
  const controlled = Array.from(globalThis.canvas?.tokens?.controlled ?? []).map((token) => token.document).filter(Boolean);
  if (!cardTargets.length || !controlled.length) return false;

  const cardTargetKeys = new Set(cardTargets.map(tokenDocumentKey).filter(Boolean));
  return controlled.some((tokenDocument) => !cardTargetKeys.has(tokenDocumentKey(tokenDocument)));
}

function normalizeNasTargetActors(options = {}) {
  const hasClickContext = options?.element != null || options?.event != null || options?.message != null;
  let rawTargets = toArray(options?.targets);

  if (!rawTargets.length && hasClickContext) rawTargets = toArray(globalThis.canvas?.tokens?.controlled);
  if (!rawTargets.length && hasClickContext) rawTargets = toArray(globalThis.game?.user?.targets);
  if (!rawTargets.length && hasClickContext) rawTargets = toArray(options?.message?.targets);

  if (!rawTargets.length && !hasClickContext) rawTargets = toArray(options?.message?.targets);
  if (!rawTargets.length && !hasClickContext) rawTargets = toArray(globalThis.game?.user?.targets);
  if (!rawTargets.length && !hasClickContext) rawTargets = toArray(globalThis.canvas?.tokens?.controlled);

  const actors = rawTargets.map(toActorDocument).filter(Boolean);
  return [...new Map(actors.map((actor) => [actor.uuid ?? actor.id, actor])).values()];
}

function getButtonFromEventLike(eventLike) {
  return eventLike?.currentTarget ?? eventLike?.target ?? null;
}

function getSourceEventFromEventLike(eventLike) {
  return eventLike?.event ?? eventLike?.originalEvent ?? eventLike ?? null;
}

function getButtonApplyRatio(options = {}) {
  const datasetRatio = Number(options.element?.dataset?.ratio);
  if (Number.isFinite(datasetRatio) && datasetRatio > 0) return datasetRatio;
  return getButtonMultiplier(options);
}

function getSignedPhpApplyValue(value = 0, isHealing = false) {
  const magnitude = Math.max(0, Number(value) || 0);
  return isHealing ? -magnitude : magnitude;
}

function buildPhpNasButtonContext(message, eventLike) {
  const button = getButtonFromEventLike(eventLike);
  if (button?.dataset?.action !== "applyDamage") return null;

  const sourceEvent = getSourceEventFromEventLike(eventLike);
  if (sourceEvent?.shiftKey) return null;

  const phpData = message?.flags?.[FLAG_SCOPE]?.[FLAG_KEY];
  if (!phpData) return null;

  const attackIdx = Number.parseInt(button.closest?.("[data-index]")?.dataset?.index, 10);
  const resolvedAttackIdx = Number.isInteger(attackIdx) && attackIdx >= 0 ? attackIdx : 0;
  const attackPhp = getAttackPhpData(phpData, resolvedAttackIdx);
  if (!attackPhp) return null;

  const action = message?.actionSource ?? null;
  const isHealing = isHealingApply(button.dataset.value, {
    element: button,
    isHealing: action?.isHealing === true || action?.actionType === "heal",
  });

  let asNonlethal;
  if (!isHealing && message?.system?.config?.nonlethal) asNonlethal = true;
  const tags = new Set(button.dataset.tags?.split(";") ?? []);
  if (!isHealing && tags.has("nonlethal")) asNonlethal = true;

  const isCritical = button.dataset.type === "critical";
  const critMult = isCritical ? (phpData.critMult ?? message?.system?.config?.critMult ?? 2) : 1;
  const ratio = getButtonApplyRatio({
    element: button,
    message,
    attackIndex: resolvedAttackIdx,
    isCritical,
    critMult,
  });

  return {
    asNonlethal,
    attackIndex: resolvedAttackIdx,
    attackPhp,
    button,
    critMult,
    isCritical,
    isHealing,
    item: message?.itemSource ?? null,
    action,
    message,
    ratio,
    sourceEvent,
  };
}

function buildNasResolvedEntriesForActor(actor, attackPhp, message, attackIndex = 0, isCritical = false, critMult = 1) {
  if (!actor || !attackPhp) return [];

  const sysAtk = getSystemAttack(message, attackIndex);
  const decomposition = sysAtk
    ? decomposeSerializedAttackRolls(sysAtk, attackPhp, isCritical)
    : { nonPhpEntries: [], phantomEntries: [] };
  const hp = actor.system?.attributes?.hp;
  const phpEntries = buildPhpRawEntries(attackPhp, actor, isCritical, critMult, { hp });

  return mergeDamageInstances([...decomposition.nonPhpEntries, ...phpEntries]);
}

function buildPhpNasApplyDataForActor(actor, context) {
  const rawEntries = buildNasResolvedEntriesForActor(
    actor,
    context.attackPhp,
    context.message,
    context.attackIndex,
    context.isCritical,
    context.critMult
  );
  const deferredApplyRatio = getDeferredPhpNasApplyRatio(context);
  const entries = deferredApplyRatio < 1
    ? rawEntries
    : scaleEntriesForApplyRatio(rawEntries, context.ratio);
  const magnitude = entries.reduce((sum, entry) => sum + Math.max(0, Number(entry?.raw) || 0), 0);
  if (!magnitude) return null;

  const options = {
    asNonlethal: context.asNonlethal,
    event: context.sourceEvent,
    element: context.button,
    message: context.message,
    item: context.item,
    action: context.action,
    attackIndex: context.attackIndex,
    reference: context.message?.uuid,
    isCritical: context.isCritical,
    isHealing: context.isHealing,
    critMult: context.isCritical ? context.critMult : 0,
    instances: entriesToDamageInstances(entries),
    interactive: true,
    ratio: 1,
    targets: [actor],
    _pf1phpNasResolved: true,
    _pf1phpIsHealing: context.isHealing,
  };
  if (deferredApplyRatio < 1) {
    options[PHP_DEFERRED_APPLY_RATIO] = deferredApplyRatio;
  }

  return {
    options,
    value: getSignedPhpApplyValue(magnitude, context.isHealing),
  };
}

async function applyPhpDamageWithNas(message, eventLike) {
  const context = buildPhpNasButtonContext(message, eventLike);
  if (!context) return { handled: false };

  const api = await getNasDamageApi();
  if (!api) return { handled: false };
  if (hasInvalidControlledTargetsForMessage(message)) return { handled: false };

  const targets = normalizeNasTargetActors({
    element: context.button,
    event: context.sourceEvent,
    message,
  });
  if (!targets.length) return { handled: true, result: false };

  const ActorPF = pf1?.documents?.actor?.ActorPF ?? pf1?.documents?.ActorPF;
  const results = [];

  for (const actor of targets) {
    const payload = buildPhpNasApplyDataForActor(actor, context);
    if (!payload) {
      results.push(false);
      continue;
    }
    const { options: applyOptions, value } = payload;

    const applied = await api.applyNasHeadlessDamage(value, applyOptions);
    if (!applied?.handled) {
      if (applied?.options && typeof ActorPF?.applyDamage === "function") {
        results.push(await ActorPF.applyDamage(value, applied.options));
        continue;
      }
      return { handled: false };
    }

    const result = applied.result && typeof applied.result.then === "function"
      ? await applied.result
      : applied.result;
    results.push(result);
  }

  context.sourceEvent?.preventDefault?.();
  if (context.button) context.button.disabled = false;
  return { handled: true, result: results };
}

let nasChatDamageButtonPatched = false;
function patchNasChatDamageButton() {
  if (nasChatDamageButtonPatched) return;
  nasChatDamageButtonPatched = true;

  const register = () => {
    if (!globalThis.libWrapper?.register) return;
    if (typeof pf1?.utils?.chat?.onButton !== "function") return;

    libWrapper.register(
      SUITE_MODULE_ID,
      "pf1.utils.chat.onButton",
      async function(wrapped, message, eventLike) {
        const applied = await applyPhpDamageWithNas(message, eventLike);
        if (applied?.handled) return false;
        return wrapped.call(this, message, eventLike);
      },
      libWrapper.MIXED
    );
  };

  const scheduleRegister = () => globalThis.setTimeout(register, 0);
  if (game?.ready) scheduleRegister();
  else Hooks.once("ready", scheduleRegister);
}

// NAS reads app.value before _getTargetDamageOptions runs, so single-target
// apps need their PHP rebuild seeded up front for reactive effects like lifesteal.
function seedSingleTargetPhpApplyApp(app) {
  if (!app || app._pf1phpSingleTargetSeeded) return false;
  if (!Array.isArray(app?.instances)) return false;

  const targets = getApplyTargets(app);
  if (targets.length !== 1) return false;
  const [target] = targets;
  if (!target?.actor) return false;

  app._pf1phpBaseEntries ??= entriesFromInstances(app.instances);

  const rebuilt = rebuildTargetForPhpApply(app, target);
  if (!rebuilt) return false;
  if (!applyRebuiltTargetState(app, target, rebuilt)) return false;

  app._pf1phpSingleTargetSeeded = true;
  return true;
}

function patchApplyDamageConstructor() {
  const apps = pf1?.applications;
  const ApplyDamage = apps?.ApplyDamage;
  if (!apps || !ApplyDamage || ApplyDamage._pf1phpCtorPatched) return;

  class Pf1PhpApplyDamage extends ApplyDamage {
    constructor(...args) {
      super(...args);
      try {
        seedSingleTargetPhpApplyApp(this);
      } catch (error) {
        console.error("PF1-PHP | apply damage ctor seed:", error);
      }
    }
  }

  Object.defineProperty(Pf1PhpApplyDamage, "_pf1phpCtorPatched", {
    value: true,
    configurable: true,
  });
  apps.ApplyDamage = Pf1PhpApplyDamage;
}

function patchApplyDamageTargetOptions() {
  const ApplyDamage = pf1?.applications?.ApplyDamage;
  const proto = ApplyDamage?.prototype;
  if (!proto?._getTargetDamageOptions || proto._pf1phpTargetOptionsPatched) return;

  const wrapper = function(wrapped, target) {
    if (this?.options?._pf1phpNasResolved === true || this?._pf1phpNasResolved === true) {
      const options = wrapped.call(this, target);
      options._pf1phpNasResolved = true;
      if (this.options?.[PHP_DEFERRED_APPLY_RATIO] != null) {
        options[PHP_DEFERRED_APPLY_RATIO] = this.options[PHP_DEFERRED_APPLY_RATIO];
      }
      return options;
    }

    const rebuilt = rebuildTargetForPhpApply(this, target);
    if (!rebuilt || !Array.isArray(this.instances) || typeof this._refreshTarget !== "function") {
      return wrapped.call(this, target);
    }

    const originalInstances = [...this.instances];
    const originalValue = this.value;

    try {
      applyRebuiltTargetState(this, target, rebuilt);

      const options = wrapped.call(this, target);
      options._pf1phpResolvedValue = Math.max(0, Number(target?.value) || 0);
      options._pf1phpAttackAllPhp = rebuilt.attackAllPhp;
      options._pf1phpAsNonlethal = rebuilt.asNonlethal;
      options._pf1phpIsHealing = this.isHealing === true;
      options.asNonlethal = rebuilt.asNonlethal;
      return options;
    } finally {
      setAppDamageState(this, originalInstances, originalValue);
    }
  };

  if (globalThis.libWrapper?.register) {
    libWrapper.register(
      SUITE_MODULE_ID,
      "pf1.applications.ApplyDamage.prototype._getTargetDamageOptions",
      wrapper,
      libWrapper.WRAPPER
    );
  } else {
    const original = proto._getTargetDamageOptions;
    proto._getTargetDamageOptions = function(target) {
      return wrapper.call(this, (nextTarget) => original.call(this, nextTarget), target);
    };
  }

  proto._pf1phpTargetOptionsPatched = true;
}

// ── HOOK: pf1PreDamageRoll ──────────────────────────────────────────────

// Pre-compiled regexes
const LABEL_RE    = /\[[^\]]*\]/g;
const PHP_ONLY_RE = /^[\s\d\+\-\*\/\(\)\.]*$/;
const DAMAGE_TYPE_META_CACHE = new Map();

function getDamageTypeMeta(id) {
  if (!DAMAGE_TYPE_META_CACHE.has(id)) {
    DAMAGE_TYPE_META_CACHE.set(id, pf1.registry.damageTypes.get(id) ?? null);
  }
  return DAMAGE_TYPE_META_CACHE.get(id);
}

function getDamagePartSignature(bucket, partIdx, critRollIdx, terms = [], damageType = [], phpOnly = false) {
  return JSON.stringify([
    bucket,
    partIdx,
    critRollIdx,
    terms,
    cloneTypeIds(damageType),
    phpOnly === true,
  ]);
}

function getSyntheticPartSignature(bucket, partIdx, critRollIdx, damageType = []) {
  return JSON.stringify([
    bucket,
    partIdx,
    critRollIdx,
    cloneTypeIds(damageType),
    true,
  ]);
}

function onPreDamageRoll(action, rollData, parts) {
  const { state } = ensureAttackPhpState(action, rollData);
  state.seenParts ??= new Set();
  state.seenSyntheticParts ??= new Set();
  injectSyntheticZeroBaseParts(parts);

  let critRollCount = 0; // track crit-roll index incrementally — O(n) not O(n²)

  for (let i = 0; i < parts.length; i++) {
    const part      = parts[i];
    const isNonCrit = part.type === "nonCrit";
    const isCritP   = part.type === "crit";
    const bucket    = isCritP ? "critParts" : isNonCrit ? "nonCritParts" : "normalParts";
    const isSyntheticZeroBase = part._pf1phpSyntheticZeroBase === true;

    // critRollIdx = position in the crit roll array (excludes nonCritParts)
    const critRollIdx = critRollCount;
    if (!isNonCrit) critRollCount++;

    if (isSyntheticZeroBase) {
      const damageType = cloneTypeIds(part.damageType);
      const signature = getSyntheticPartSignature(bucket, i, critRollIdx, damageType);
      if (!state.seenSyntheticParts.has(signature)) {
        state.seenSyntheticParts.add(signature);
        state.syntheticParts.push({ partIdx: i, critRollIdx, damageType });
      }
      if (!isCritP) state.normalRollTypes[i] = [...damageType];
      if (!isNonCrit) state.critRollTypes[critRollIdx] = [...damageType];
      continue;
    }

    const terms = [];
    let placeholderValue = 0;
    let basePhpOnly = true;

    if (typeof part.base === "string" && hasPhp(part.base)) {
      const { terms: bt, cleaned, phpOnly: po, placeholderValue: basePlaceholderValue } = parseTerms(part.base);
      part.base = cleaned;
      basePhpOnly = po;
      terms.push(...bt);
      placeholderValue += Math.max(0, Number(basePlaceholderValue) || 0);
      if (!po) {
        const stripped = cleaned.replace(LABEL_RE, "");
        if (!PHP_ONLY_RE.test(stripped)) state.hasRealDice = true;
      }
    } else if (typeof part.base === "string") {
      basePhpOnly = false;
      state.hasRealDice = true;
    }

    // extra[] on parts[0]: isExtra=true conditionals
    if (i === 0 && Array.isArray(part.extra)) {
      for (let j = 0; j < part.extra.length; j++) {
        if (typeof part.extra[j] !== "string" || !hasPhp(part.extra[j])) continue;
        const { terms: et, cleaned, placeholderValue: extraPlaceholderValue } = parseTerms(part.extra[j]);
        part.extra[j] = cleaned;
        terms.push(...et);
        placeholderValue += Math.max(0, Number(extraPlaceholderValue) || 0);
      }
    }

    const damageType = cloneTypeIds(part.damageType);
    if (!isCritP) state.normalRollTypes[i] = [...damageType];
    if (!isNonCrit) state.critRollTypes[critRollIdx] = [...damageType];

    if (!terms.length) continue;

    // Resolve @-variable pctExprs immediately while rollData is live.
    // This includes conditional/extra PHP terms so later hover/apply paths
    // only need to deal with plain numeric percentages.
    for (const term of terms) {
      const simplified = simplifyPctExpr(term.pctExpr, rollData);
      if (simplified != null) term.pctExpr = simplified;
    }

    const phpOnlyFinal = basePhpOnly && PHP_ONLY_RE.test((typeof part.base === "string" ? part.base : "1").replace(LABEL_RE, ""));
    const signature = getDamagePartSignature(bucket, i, critRollIdx, terms, damageType, phpOnlyFinal);
    if (state.seenParts.has(signature)) continue;
    state.seenParts.add(signature);

    state[bucket].push({
      terms,
      damageType,
      phpOnly: phpOnlyFinal,
      placeholderValue: Math.max(0, Number(placeholderValue) || 0),
      partIdx: i,
      critRollIdx,
    });
  }
}

// ── HOOK: pf1PreDisplayActionUse ────────────────────────────────────────

function onPreDisplayActionUse(actionUse) {
  const action = actionUse.action;
  if (!action) return;

  const attackStates = action.__pf1phpAttacks ?? [];
  const hasPhp = attackStates.some(state =>
    (state?.normalParts?.length ?? 0) > 0
    || (state?.critParts?.length ?? 0) > 0
    || (state?.nonCritParts?.length ?? 0) > 0
  );
  if (!hasPhp) return;

  delete action.__pf1phpAttacks;

  const rollData = actionUse.shared?.rollData;
  const critMult = (rollData?.action?.ability?.critMult ?? 2) + (rollData?.critMultBonus ?? 0);
  const chatData = actionUse.shared?.chatData;
  const renderAtks = actionUse.shared?.templateData?.attacks;
  const sysAtks  = chatData?.system?.rolls?.attacks;
  if (!chatData || !sysAtks) return;

  chatData.flags ??= {};
  chatData.flags[FLAG_SCOPE] ??= {};
  chatData.flags[FLAG_SCOPE][FLAG_KEY] = {
    critMult,
    attacks: [],
  };
  const phpFlags = chatData.flags[FLAG_SCOPE][FLAG_KEY];

  const repeatCount = Math.max(1, critMult - 1);
  for (let attackIdx = 0; attackIdx < sysAtks.length; attackIdx++) {
    const sysAtk = sysAtks[attackIdx];
    const renderAtk = renderAtks?.[attackIdx] ?? null;
    const attackState = attackStates[attackIdx] ?? {};
    const normal  = attackState.normalParts  ?? [];
    const crit    = attackState.critParts    ?? [];
    const nonCrit = attackState.nonCritParts ?? [];
    const syntheticParts = attackState.syntheticParts ?? [];
    const damageSer  = sysAtk.damage     ?? [];
    const critDmgSer = sysAtk.critDamage ?? [];
    const N = repeatCount > 0 && critDmgSer.length > 0
      ? Math.round(critDmgSer.length / repeatCount) : 0;
    let attackHasPhp = false;

    const markSynthetic = (ser, idx, liveRoll) => {
      const r = ser[idx];
      if (r) {
        r.options ??= {};
        r.options._pf1phpSyntheticZeroBase = true;
      }
      if (liveRoll) {
        liveRoll.options ??= {};
        liveRoll.options._pf1phpSyntheticZeroBase = true;
      }
    };

    for (const p of syntheticParts) {
      markSynthetic(damageSer, p.partIdx, renderAtk?.damageRows?.[p.partIdx]?.normal ?? renderAtk?.damage?.rolls?.[p.partIdx]);
      for (let r = 0; r < repeatCount; r++) {
        markSynthetic(
          critDmgSer,
          r * N + p.critRollIdx,
          renderAtk?.damageRows?.[r * N + p.critRollIdx]?.crit ?? renderAtk?.critDamage?.rolls?.[r * N + p.critRollIdx]
        );
      }
    }

    const mark = (ser, idx, phpOnly, placeholderValue) => {
      const r = ser[idx];
      if (!r) return;
      attackHasPhp = true;
      r.options ??= {};
      const value = Math.max(0, Number(placeholderValue) || 0);
      if (value) {
        r.options.phpPhantomValue = (Number(r.options.phpPhantomValue) || 0) + value;
      }
      if (phpOnly) {
        r.options.phpPlaceholder = true;
        r.options.phpPlaceholderValue = (Number(r.options.phpPlaceholderValue) || 0) + value;
      }
    };

    for (const p of normal) {
      mark(damageSer, p.partIdx, p.phpOnly, p.placeholderValue);
      for (let r = 0; r < repeatCount; r++) mark(critDmgSer, r * N + p.critRollIdx, p.phpOnly, p.placeholderValue);
    }
    for (const p of nonCrit) {
      mark(damageSer, p.partIdx, p.phpOnly, p.placeholderValue);
    }
    for (const p of crit) {
      for (let r = 0; r < repeatCount; r++) mark(critDmgSer, r * N + p.critRollIdx, p.phpOnly, p.placeholderValue);
    }

    const attackHasNonPhpRoll = [...damageSer, ...critDmgSer].some((r) => {
      if (!r) return false;
      if (r.options?._pf1phpSyntheticZeroBase && (Number(r.total) || 0) <= 0) return false;
      if (hasRollNonPhpAmount(r)) return true;
      return !r.options?.phpPlaceholder && getRollPhpPhantom(r) <= 0;
    });
    phpFlags.attacks[attackIdx] = {
      allPhp: attackHasPhp && !attackHasNonPhpRoll && !attackState.hasRealDice,
      hasNonlethal: action.nonlethal === true,
      normalParts: clonePhpParts(normal),
      critParts: clonePhpParts(crit),
      nonCritParts: clonePhpParts(nonCrit),
      normalRollTypes: (attackState.normalRollTypes ?? []).map(typeIds => [...(typeIds ?? [])]),
      critRollTypes: (attackState.critRollTypes ?? []).map(typeIds => [...(typeIds ?? [])]),
    };
    if (attackHasPhp && renderAtk) {
      renderAtk.damageRows = rebuildDisplayDamageRows(renderAtk, sysAtk, phpFlags.attacks[attackIdx], critMult);
    }
  }
  phpFlags.attackAllPhp = sysAtks.map((_, idx) => phpFlags.attacks[idx]?.allPhp === true);
  phpFlags.allPhp = phpFlags.attackAllPhp.every(Boolean);
}

// ── DR helpers ──────────────────────────────────────────────────────────

// Cache DR results per actor UUID per call batch (cleared after microtask)
const _drCache = new Map();
let _drCacheClearQueued = false;

function cacheDrResult(cacheKey, value) {
  _drCache.set(cacheKey, value);
  if (!_drCacheClearQueued) {
    _drCacheClearQueued = true;
    Promise.resolve().then(() => {
      _drCacheClearQueued = false;
      _drCache.clear();
    });
  }
  return value;
}

function getHighestApplicableDR(typeIds, actor) {
  // Build a cache key from actor uuid + sorted types
  const cacheKey = actor.uuid + "|" + [...typeIds].sort().join(",");
  if (_drCache.has(cacheKey)) return _drCache.get(cacheKey);

  const dr = actor.system?.traits?.dr;
  if (!dr) return cacheDrResult(cacheKey, 0);

  const entries = [...(dr.value ?? [])];
  if (typeof dr.custom === "string" && dr.custom.trim()) {
    const sep = pf1.config.re?.traitSeparator ?? /[;,]/;
    for (const chunk of dr.custom.split(sep)) {
      const m = chunk.trim().match(/^(\d+)\s*\/\s*(.*)$/);
      if (!m) continue;
      const amt  = parseInt(m[1]);
      const tStr = m[2].trim().toLowerCase();
      if (!tStr || tStr === "-" || tStr === "–") {
        entries.push({ amount: amt, operator: true, types: [] });
      } else if (/\band\b/.test(tStr)) {
        entries.push({ amount: amt, operator: false, types: tStr.split(/\band\b/).map(s => s.trim()) });
      } else {
        entries.push({ amount: amt, operator: true, types: [tStr] });
      }
    }
  }

  const ids = typeIds.map(t => String(t).toLowerCase());
  let highest = 0;
  for (const entry of entries) {
    const amount = entry.amount ?? 0;
    if (!amount) continue;
    const rawTypes = (entry.types ?? []).map(t => String(t).toLowerCase()).filter(Boolean);
    if (!rawTypes.length) { if (amount > highest) highest = amount; continue; }
    const bypassed = entry.operator === false
      ? rawTypes.every(t => t !== "-" && ids.includes(t))
      : rawTypes.some( t => t !== "-" && ids.includes(t));
    if (!bypassed && amount > highest) highest = amount;
  }

  return cacheDrResult(cacheKey, highest);
}

function applyResolvedAmount(raw, typeIds, ratio, drState, dtCache, context = {}) {
  const {
    skipDefenses = false,
    traits,
  } = context;
  if (!raw) return 0;

  if (skipDefenses) return Math.floor(raw * ratio);
  if (!traits) return Math.floor(raw * ratio);

  let isPhysical = false;
  let isEnergy = false;
  for (const t of typeIds) {
    if (!dtCache.has(t)) dtCache.set(t, pf1.registry.damageTypes.get(t) ?? null);
    const d = dtCache.get(t);
    if (d?.isPhysical) isPhysical = true;
    if (d?.isEnergy) isEnergy = true;
  }

  let amount = Math.floor(raw * ratio);

  // PF1 amplifies vulnerable instances before immunity and reductions.
  const dv = traits.dv?.standard;
  if (dv instanceof Set && typeIds.some(t => dv.has(t))) amount += Math.floor(amount * 0.5);

  const di = traits.di?.standard;
  if (di instanceof Set && typeIds.some(t => di.has(t))) return 0;

  if (isEnergy) {
    for (const e of traits.eres?.value ?? []) {
      const et = e.types ?? [];
      const applies = e.operator === false
        ? et.every(t => typeIds.includes(t))
        : et.some(t => typeIds.includes(t));
      if (applies) {
        amount = Math.max(0, amount - (e.amount ?? 0));
        if (!amount) return 0;
      }
    }
  }

  if (isPhysical && drState.remaining > 0) {
    const consumed = Math.min(amount, drState.remaining);
    amount -= consumed;
    drState.remaining -= consumed;
    drState.consumed = (drState.consumed ?? 0) + consumed;
    if (!amount) return 0;
  }

  return amount;
}

function normalizeDamageTypeIds(typeIds = []) {
  return [...new Set((typeIds ?? []).map(t => String(t)).filter(Boolean))].sort();
}

function mergeDamageInstances(entries = []) {
  const merged = [];
  const indexByKey = new Map();

  for (const entry of entries) {
    const raw = Math.max(0, Number(entry?.raw) || 0);
    if (!raw) continue;

    const typeIds = normalizeDamageTypeIds(entry.typeIds ?? []);
    const key = typeIds.join("|");
    const existingIdx = indexByKey.get(key);
    if (existingIdx != null) {
      merged[existingIdx].raw += raw;
      continue;
    }

    indexByKey.set(key, merged.length);
    merged.push({ raw, typeIds });
  }

  return merged;
}

function collectPhysicalTypes(entries, dtCache) {
  const physicalTypes = new Set();
  for (const entry of entries) {
    for (const t of entry.typeIds ?? []) {
      if (!dtCache.has(t)) dtCache.set(t, pf1.registry.damageTypes.get(t) ?? null);
      if (dtCache.get(t)?.isPhysical) physicalTypes.add(t);
    }
  }
  return physicalTypes;
}

function applyMergedDamageInstances(entries, ratio, drState, dtCache, context = {}) {
  let total = 0;
  for (const entry of entries) {
    total += applyResolvedAmount(entry.raw, entry.typeIds ?? [], ratio, drState, dtCache, context);
  }
  return total;
}

function buildPhpResult(attackPhp, actor, isCrit, critMult, ratio, drConsumedByNonPhp, skipDefenses = false) {
  if (!attackPhp) return 0;
  // Damage type cache — avoids repeated pf1.registry.damageTypes.get calls
  const dtCache = new Map();
  const traits = actor.system?.traits;
  const hp = actor.system?.attributes?.hp;
  if (!hp) return 0;
  const resolveContext = { skipDefenses, traits, hp };
  const entries = buildPhpRawEntries(attackPhp, actor, isCrit, critMult, resolveContext);
  if (!entries.length) return 0;

  const mergedEntries = mergeDamageInstances(entries);
  const phpPhysicalTypes = collectPhysicalTypes(mergedEntries, dtCache);
  const highestDR = phpPhysicalTypes.size ? getHighestApplicableDR([...phpPhysicalTypes], actor) : 0;
  const drState   = { remaining: Math.max(0, highestDR - drConsumedByNonPhp) };

  return applyMergedDamageInstances(mergedEntries, ratio, drState, dtCache, resolveContext);
}

function getRollPhpPhantom(roll) {
  if (!roll?.options) return 0;
  if (roll.options.phpPhantomValue != null) return Math.max(0, Number(roll.options.phpPhantomValue) || 0);
  if (roll.options.phpPlaceholder) return getRollPhpPlaceholderValue(roll);
  return roll.options.phpTermCount ?? 0;
}

function decomposeSerializedAttackRolls(sysAtk, attackPhp, isCrit) {
  if (!sysAtk || !attackPhp) return { nonPhpEntries: [], phantomEntries: [] };

  const nonPhpEntries = [];
  const phantomEntries = [];
  const addRolls = (rolls, rollTypes) => {
    for (let i = 0; i < rolls.length; i++) {
      const roll = rolls[i];
      if (!roll) continue;

      const nonPhpRaw = getRollNonPhpRemainder(roll);
      if (nonPhpRaw) {
        nonPhpEntries.push({ raw: nonPhpRaw, typeIds: rollTypes?.[i] ?? [] });
      }

      if (!roll?.options) continue;
      const phantomRaw = getRollPhpPhantom(roll);
      if (!phantomRaw) continue;
      phantomEntries.push({ raw: phantomRaw, typeIds: rollTypes?.[i] ?? roll.options.damageType ?? [] });
    }
  };

  addRolls(sysAtk.damage ?? [], attackPhp.normalRollTypes ?? []);
  if (isCrit) addRolls(sysAtk.critDamage ?? [], attackPhp.critRollTypes ?? []);
  return { nonPhpEntries, phantomEntries };
}

function buildNonPhpResultFromEntries(entries = [], actor, ratio, skipDefenses = false) {
  if (!entries.length || !actor) return { total: 0, drConsumed: 0 };

  const dtCache = new Map();
  const traits = actor.system?.traits;
  const context = { skipDefenses, traits };
  const mergedEntries = mergeDamageInstances(entries);
  const physicalTypes = collectPhysicalTypes(mergedEntries, dtCache);
  const highestDR = !skipDefenses && physicalTypes.size ? getHighestApplicableDR([...physicalTypes], actor) : 0;
  const drState = { remaining: highestDR, consumed: 0 };
  const total = applyMergedDamageInstances(mergedEntries, ratio, drState, dtCache, context);
  return { total, drConsumed: drState.consumed ?? 0 };
}

function buildPhantomEntries(sysAtk, attackPhp, isCrit) {
  return decomposeSerializedAttackRolls(sysAtk, attackPhp, isCrit).phantomEntries;
}

function getAdjustedDisplayedPhantomFromEntries(entries = [], actor, ratio, { skipDefenses = false } = {}) {
  const mergedEntries = mergeDamageInstances(entries);
  if (!mergedEntries.length) return 0;

  const dtCache = new Map();
  const traits = actor?.system?.traits;
  if (skipDefenses || !traits) {
    return Math.floor(mergedEntries.reduce((sum, entry) => sum + entry.raw, 0) * ratio);
  }

  // PF1 has already applied energy resistance/immunity/vulnerability to the
  // placeholder value in target.value. Rebuild just that placeholder portion
  // so we don't subtract a raw "+1" phantom that defenses already removed.
  return applyMergedDamageInstances(mergedEntries, ratio, { remaining: 0, consumed: 0 }, dtCache, { traits });
}

// ── HOOK: pf1ApplyDamageTargetOptions ────────────────────────────────────


// ── HOOK: pf1ApplyDamage ────────────────────────────────────────────────

function onApplyDamage(actor, options) {
  if (options?._pf1phpNasResolved === true) return;

  const { phpData, resolvedAttackIdx, attackPhp } = resolveAttackPhpContext(options);
  if (!attackPhp) return;

  if (Object.prototype.hasOwnProperty.call(options, "_pf1phpResolvedValue")) {
    const isHealing = isHealingApply(options.value, options);
    const nasAbsorptionApplied = options._nasAbsorptionApplied === true && !isHealing;
    const sourceValue = nasAbsorptionApplied ? options.value : options._pf1phpResolvedValue;
    const magnitude = Math.max(0, Number(sourceValue) || 0);
    options.asNonlethal = options._pf1phpAsNonlethal === true
      || shouldApplyAsNonlethal({ attackPhp, options, isHealing });
    options.value = isHealing ? -magnitude : magnitude;
    options.ratio = 1;
    if (!nasAbsorptionApplied) options.reduction = 0;
    return;
  }

  // Fallback when damage is applied without the dialog target rebuild.
  const pathBIsHealing = isHealingApply(options.value, options);

  const isCrit   = isCriticalApply(options);
  const critMult = isCrit ? (phpData.critMult ?? options.critMult ?? 2) : 1;
  const buttonMultiplier = getButtonMultiplier(options);
  const { applyRatio, phpBaseRatio } = getApplyRatios(buttonMultiplier, options.ratio);
  const attackAllPhp = attackPhp.allPhp === true;
  const applyAsNonlethal = shouldApplyAsNonlethal({ attackPhp, options, isHealing: pathBIsHealing });
  const reductionAmount = getReductionAmount(options.reduction);
  const reductionHardness = getReductionHardnessAmount(options.reduction);

  const pathBAtk = getSystemAttack(options.message, resolvedAttackIdx);
  const useHalfRebuild = buttonMultiplier < 1 && !!pathBAtk;
  const resolvedRatio = useHalfRebuild ? applyRatio : phpBaseRatio;
  const rollDecomposition = pathBAtk ? decomposeSerializedAttackRolls(pathBAtk, attackPhp, isCrit) : { nonPhpEntries: [], phantomEntries: [] };
  const rebuiltNonPhp = useHalfRebuild
    ? buildNonPhpResultFromEntries(rollDecomposition.nonPhpEntries, actor, resolvedRatio, pathBIsHealing)
    : null;
  const pathBDisplayedPhantom = getAdjustedDisplayedPhantomFromEntries(
    rollDecomposition.phantomEntries,
    actor,
    applyRatio,
    { skipDefenses: pathBIsHealing }
  );
  const bootstrapSeed = consumeHalfBootstrapSeed(options, Math.abs(options.value));
  if (useHalfRebuild || pathBDisplayedPhantom || bootstrapSeed) {
    const displayedPhantomValue = Math.max(
      bootstrapSeed,
      pathBDisplayedPhantom
    );
    const pathBRawMagnitude = Math.abs(options.value);
    const pathBNonPhp = useHalfRebuild
      ? (rebuiltNonPhp?.total ?? 0)
      : Math.max(0, pathBRawMagnitude - displayedPhantomValue);
    options.value = pathBIsHealing ? -pathBNonPhp : pathBNonPhp;
  }
  if (attackAllPhp && !pathBIsHealing) {
    options.value = 0;
    options.asNonlethal = applyAsNonlethal;
  }

  const phpBase = buildPhpResult(
    attackPhp,
    actor,
    isCrit,
    critMult,
    resolvedRatio,
    pathBIsHealing
      ? 0
      : useHalfRebuild
        ? (rebuiltNonPhp?.drConsumed ?? 0) + reductionHardness
        : unscaleHalfReduction(reductionAmount, buttonMultiplier),
    pathBIsHealing
  );
  const phpFinal = finalizePhpAmount(phpBase, buttonMultiplier, pathBIsHealing, useHalfRebuild);
  if (!phpFinal && (options.value ?? 0) === 0 && !attackAllPhp) {
    options.asNonlethal = applyAsNonlethal;
    options.ratio = 1;
    return;
  }
  // For healing: value is negative, subtract phantom then subtract more for PHP heal
  options.value = pathBIsHealing ? -(Math.abs(options.value) + phpFinal) : options.value + phpFinal;
  options.asNonlethal = applyAsNonlethal;
  options.ratio = 1;
  options.reduction = 0;
}

// ── HOOK: renderChatMessagePF ──────────────────────────────────────────

function makeBubble(text, tooltipText = null, side = null) {
  const span = document.createElement("span");
  span.className = "inline-preroll inline-formula inline-dsn-hidden pf1-php-label";
  span.textContent = text;
  span.dataset.phpLabelRaw = text;
  if (tooltipText) span.dataset.tooltip = tooltipText;
  if (side) span.dataset.phpSide = side;
  return span;
}

function getSimplePhpLabelMeta(terms = []) {
  if (terms.length !== 1) return null;

  const [{ pctExpr, hpType }] = terms;
  const s = String(pctExpr ?? "").trim();
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;

  return {
    pct: String(+(parseFloat(s)).toPrecision(10)),
    hpType,
  };
}

function makeInlineRollData(text, tooltipText = null, labelMeta = null, side = null) {
  const bubble = makeBubble(text, tooltipText, side);
  if (labelMeta?.pct != null) bubble.dataset.phpLabelPct = labelMeta.pct;
  if (labelMeta?.hpType) bubble.dataset.phpLabelHpType = labelMeta.hpType;
  return { outerHTML: bubble.outerHTML };
}

function makeDisplayDamageTypeData(typeIds = []) {
  const standard = [];
  const custom = [];
  const types = new Set();

  for (const rawId of typeIds ?? []) {
    const id = String(rawId ?? "").trim();
    if (!id) continue;

    types.add(id);
    const meta = getDamageTypeMeta(id);
    if (meta) {
      standard.push({
        id,
        name: meta.name ?? id,
        icon: meta.icon,
        img: meta.img,
        color: meta.color,
      });
    } else {
      custom.push(id);
    }
  }

  Object.defineProperty(custom, "size", {
    value: custom.length,
    enumerable: false,
    configurable: true,
  });

  return { types, standard, custom };
}

function makePhpDisplayRoll(terms, typeIds = [], side = null) {
  return {
    inlineRoll: makeInlineRollData(termsDisplayLabel(terms), termsLabel(terms), getSimplePhpLabelMeta(terms), side),
    damageType: makeDisplayDamageTypeData(typeIds),
  };
}

function formatCritPhpLabel(label) {
  if (!label) return;

  const raw = label.dataset.phpLabelRaw ?? label.textContent?.trim() ?? "";
  const pct = label.dataset.phpLabelPct;
  const hpType = label.dataset.phpLabelHpType;
  const suffixLines = {
    max: ["Maximum", "Hit Points"],
    value: ["Current", "Hit Points"],
    missing: ["Missing", "Hit Points"],
    offset: ["Missing", "Hit Points"],
  }[hpType];

  if (pct && suffixLines) {
    label.textContent = `${pct}%\n${suffixLines[0]}\n${suffixLines[1]}`;
    label.classList.add("pf1-php-label-crit");
    return;
  }

  label.textContent = raw;
  label.classList.add("pf1-php-label-crit");
}

function formatNormalPhpLabel(label) {
  if (!label) return;

  const raw = label.dataset.phpLabelRaw ?? label.textContent?.trim() ?? "";
  const pct = label.dataset.phpLabelPct;
  const hpType = label.dataset.phpLabelHpType;
  const suffixLines = {
    max: ["Maximum", "Hit Points"],
    value: ["Current", "Hit Points"],
    missing: ["Missing", "Hit Points"],
    offset: ["Missing", "Hit Points"],
    temp: ["Temporary", "Hit Points"],
    nonlethal: ["Nonlethal", "Damage"],
  }[hpType];

  if (pct && suffixLines) {
    label.textContent = `${pct}% ${suffixLines[0]}\n${suffixLines[1]}`;
    return;
  }

  label.textContent = raw;
}

function getSerializedDamageRows(sysAtk = {}) {
  if (Array.isArray(sysAtk?.damageRows) && sysAtk.damageRows.length) return sysAtk.damageRows;

  const damageSer = sysAtk.damage ?? [];
  const critDmgSer = sysAtk.critDamage ?? [];
  const rowCount = Math.max(damageSer.length, critDmgSer.length);
  return Array.from({ length: rowCount }, (_, rowIdx) => ({
    normal: damageSer[rowIdx] ?? null,
    crit: critDmgSer[rowIdx] ?? null,
  }));
}

function getRenderDamageRows(renderAtk = null, sysAtk = null) {
  if (Array.isArray(renderAtk?.damageRows) && renderAtk.damageRows.length) return renderAtk.damageRows;
  return getSerializedDamageRows(sysAtk);
}

function rebuildDisplayDamageRows(renderAtk, sysAtk, attackPhp, critMult = 2) {
  if ((!renderAtk && !sysAtk) || !attackPhp) return [];

  const damageSer = sysAtk?.damage ?? [];
  const critDmgSer = sysAtk?.critDamage ?? [];
  const existingRows = getRenderDamageRows(renderAtk, sysAtk);
  const normPhpIdx = new Set();
  const critPhpIdx = new Set();
  const phpRows = [];
  const repeatCount = Math.max(1, critMult - 1);
  const critSegmentSize = repeatCount > 0 && critDmgSer.length > 0
    ? Math.round(critDmgSer.length / repeatCount)
    : 0;

  const assignPhpSide = (rowIdx, side, terms, typeIds = []) => {
    if (!Number.isInteger(rowIdx) || rowIdx < 0 || !terms?.length) return;
    phpRows[rowIdx] ??= {};
    phpRows[rowIdx][side] = makePhpDisplayRoll(terms, typeIds, side);
  };
  const getVisibleActualRoll = (roll) => {
    if (!roll) return null;
    if (roll.options?._pf1phpSyntheticZeroBase && (Number(roll.total) || 0) <= 0) return null;
    return roll;
  };

  const rc = repeatCount;
  const N = critSegmentSize;
  for (const part of attackPhp.normalParts ?? []) {
    if (!part.phpOnly) continue;
    if (part.partIdx != null) normPhpIdx.add(part.partIdx);
    if (part.critRollIdx != null) {
      for (let r = 0; r < rc; r++) critPhpIdx.add(r * N + part.critRollIdx);
    }
  }
  for (const part of attackPhp.nonCritParts ?? []) {
    if (part.phpOnly && part.partIdx != null) normPhpIdx.add(part.partIdx);
  }
  for (const part of attackPhp.critParts ?? []) {
    if (!part.phpOnly || part.critRollIdx == null) continue;
    for (let r = 0; r < rc; r++) critPhpIdx.add(r * N + part.critRollIdx);
  }

  for (const part of attackPhp.normalParts ?? []) {
    assignPhpSide(part.partIdx, "normal", part.terms, part.damageType);
    if (part.critRollIdx != null) {
      for (let r = 0; r < rc; r++) assignPhpSide(r * N + part.critRollIdx, "crit", part.terms, part.damageType);
    }
  }
  for (const part of attackPhp.nonCritParts ?? []) {
    assignPhpSide(part.partIdx, "normal", part.terms, part.damageType);
  }
  for (const part of attackPhp.critParts ?? []) {
    if (part.critRollIdx == null) continue;
    for (let r = 0; r < rc; r++) assignPhpSide(r * N + part.critRollIdx, "crit", part.terms, part.damageType);
  }

  damageSer.forEach((roll, idx) => {
    if (roll?.options?.phpPlaceholder) normPhpIdx.add(idx);
  });
  critDmgSer.forEach((roll, idx) => {
    if (roll?.options?.phpPlaceholder) critPhpIdx.add(idx);
  });

  const rowCount = Math.max(existingRows.length, damageSer.length, critDmgSer.length, phpRows.length);
  const rebuiltRows = [];

  for (let rowIdx = 0; rowIdx < rowCount; rowIdx++) {
    const originalRow = existingRows[rowIdx] ?? {};
    const phpRow = phpRows[rowIdx] ?? {};
    const normalPlaceholder = normPhpIdx.has(rowIdx);
    const critPlaceholder = critPhpIdx.has(rowIdx);
    const usedNormalInBase = normalPlaceholder && !!phpRow.normal;
    const usedCritInBase = critPlaceholder && !!phpRow.crit;

    const baseRow = {
      normal: usedNormalInBase
        ? phpRow.normal
        : normalPlaceholder
          ? null
          : (getVisibleActualRoll(originalRow.normal) ?? getVisibleActualRoll(damageSer[rowIdx]) ?? null),
      crit: usedCritInBase
        ? phpRow.crit
        : critPlaceholder
          ? null
          : (getVisibleActualRoll(originalRow.crit) ?? getVisibleActualRoll(critDmgSer[rowIdx]) ?? null),
    };

    if (baseRow.normal || baseRow.crit) rebuiltRows.push(baseRow);

    const extraRow = {
      normal: phpRow.normal && !usedNormalInBase ? phpRow.normal : null,
      crit: phpRow.crit && !usedCritInBase ? phpRow.crit : null,
    };
    if (extraRow.normal || extraRow.crit) rebuiltRows.push(extraRow);
  }

  return rebuiltRows;
}

function normalizeDisplayedDamageTotal(value) {
  if (!Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return value;
  return value >= 0 ? Math.floor(value) : Math.ceil(value);
}

function normalizeAttackHeaderTotals(attackDiv) {
  const totalNodes = attackDiv.querySelectorAll("tr.damage th .fake-inline-roll, tr.damage th a[data-tooltip]");
  for (const node of totalNodes) {
    const value = Number.parseFloat(node.textContent?.trim() ?? "");
    const normalized = normalizeDisplayedDamageTotal(value);
    if (normalized == null || normalized === value) continue;
    node.textContent = String(normalized);
  }
}

function markPhpDisplayRows(attackDiv) {
  const tbody = attackDiv.querySelector("tbody");
  if (!tbody) return;

  const hasCrit = !!attackDiv.querySelector("th[data-damage-type='critical']");
  const rows = [...tbody.querySelectorAll(":scope > tr")].filter((tr) => !tr.classList.contains("attack") && !tr.classList.contains("damage"));

  for (const row of rows) {
    const phpRollCells = [...row.querySelectorAll(":scope > td.roll.damage")]
      .filter((cell) => cell.querySelector(".pf1-php-label"));
    if (!phpRollCells.length) continue;

    row.classList.add("pf1-php-row");
    row.classList.toggle("pf1-php-row-has-crit", hasCrit);
    row.classList.toggle("pf1-php-row-normal-only", !hasCrit);

    for (const rollCell of phpRollCells) {
      rollCell.classList.add("pf1-php-roll");

      const labels = [...rollCell.querySelectorAll(".pf1-php-label")];
      const side = labels[0]?.dataset?.phpSide || (hasCrit && phpRollCells.length === 1 ? "crit" : "normal");
      if (side) rollCell.classList.add("pf1-php-slot", `pf1-php-slot-${side}`, "pf1-php-slot-roll");

      const typeCell = rollCell.nextElementSibling?.matches?.("td.damage-types, td.damage-type")
        ? rollCell.nextElementSibling
        : null;
      if (typeCell) {
        typeCell.classList.add("pf1-php-types");
        if (side) typeCell.classList.add("pf1-php-slot", `pf1-php-slot-${side}`, "pf1-php-slot-type");
      }

      for (const label of labels) {
        if (hasCrit) formatCritPhpLabel(label);
        else formatNormalPhpLabel(label);
      }
    }
  }
}

function getMessageRenderRoot(message, htmlRoot) {
  if (htmlRoot?.matches?.(`.message[data-message-id="${message.id}"]`)) return htmlRoot;
  return htmlRoot?.querySelector?.(`.message[data-message-id="${message.id}"]`) ?? null;
}

function processRenderedPhpChatMessage(message, html) {
  const attacks  = message?.systemRolls?.attacks ?? message?.system?.rolls?.attacks;
  if (!attacks?.length) return;

  const htmlRoot = getHtmlRoot(html);
  if (typeof htmlRoot?.querySelectorAll !== "function") return;

  const processRoot = getMessageRenderRoot(message, htmlRoot) ?? (htmlRoot?.dataset ? htmlRoot : null);
  if (typeof processRoot?.querySelectorAll !== "function") return;
  if (processRoot?.dataset?.pf1phpRenderProcessed === "1") return;
  if (processRoot?.dataset) processRoot.dataset.pf1phpRenderProcessed = "1";

  for (const attackDiv of processRoot.querySelectorAll(".chat-attack")) {
    normalizeAttackHeaderTotals(attackDiv);
    markPhpDisplayRows(attackDiv);
  }

  if (processRoot?.matches?.(".message[data-message-id]")) {
    processRoot.dataset.phpInjected = "1";
  }
}

function onRenderChatMessagePF(message, html) {
  processRenderedPhpChatMessage(message, html);
}

function onRenderChatMessageHTMLHook(message, html) {
  processRenderedPhpChatMessage(message, html);
}

function getHtmlRoot(html) {
  if (typeof html?.querySelectorAll === "function") return html;
  if (typeof html?.[0]?.querySelectorAll === "function") return html[0];
  if (typeof html?.element?.[0]?.querySelectorAll === "function") return html.element[0];
  return document;
}

function rehydratePhpChatCards(root = document) {
  const rootMessage = root?.matches?.(".message[data-message-id]") ? [root] : [];
  const renderedMessages = [...rootMessage, ...(root.querySelectorAll?.(".message[data-message-id]") ?? [])];

  for (const el of renderedMessages) {
    const message = game.messages?.get?.(el.dataset?.messageId);
    if (el?.dataset?.phpInjected) continue;
    if (!message?.flags?.[FLAG_SCOPE]?.[FLAG_KEY]) continue;
    processRenderedPhpChatMessage(message, el);
    el.dataset.phpInjected = "1";
  }
}

function hasPendingPhpChatCards(root = document) {
  const htmlRoot = getHtmlRoot(root);
  const rootMessage = htmlRoot?.matches?.(".message[data-message-id]") ? [htmlRoot] : [];
  const renderedMessages = [...rootMessage, ...(htmlRoot.querySelectorAll?.(".message[data-message-id]") ?? [])];

  for (const el of renderedMessages) {
    if (el?.dataset?.phpInjected) continue;
    const message = game.messages?.get?.(el.dataset?.messageId);
    if (!message?.flags?.[FLAG_SCOPE]?.[FLAG_KEY]) continue;
    return true;
  }

  return false;
}

let phpChatRehydrationQueued = false;
let phpChatRehydrationRetryHandle = null;

function schedulePhpChatCardRehydration(root = document) {
  if (!hasPendingPhpChatCards(root)) return;
  if (phpChatRehydrationQueued) return;

  phpChatRehydrationQueued = true;
  const run = () => {
    phpChatRehydrationQueued = false;
    rehydratePhpChatCards(root);
    if (!hasPendingPhpChatCards(root) || phpChatRehydrationRetryHandle != null) return;
    phpChatRehydrationRetryHandle = globalThis.setTimeout(() => {
      phpChatRehydrationRetryHandle = null;
      if (!hasPendingPhpChatCards(root)) return;
      rehydratePhpChatCards(root);
    }, 120);
  };

  if (typeof globalThis.requestAnimationFrame === "function") {
    globalThis.requestAnimationFrame(run);
  } else {
    globalThis.setTimeout(run, 0);
  }
}

function onRenderChatLog(_app, html) {
  schedulePhpChatCardRehydration(getHtmlRoot(html));
}

// ─────────────────────────────────────────────────────────────────────────────

export function registerHooks() {
  try { patchFormulaActionDamage(); } catch (e) { console.error("PF1-PHP | formula patch:", e); }
  try { patchStaticApplyDamage(); } catch (e) { console.error("PF1-PHP | static applyDamage patch:", e); }
  try { patchApplyDamageConstructor(); } catch (e) { console.error("PF1-PHP | apply damage ctor patch:", e); }
  try { patchApplyDamageTargetOptions(); } catch (e) { console.error("PF1-PHP | target options patch:", e); }
  try { patchNasChatDamageButton(); } catch (e) { console.error("PF1-PHP | NAS chat damage patch:", e); }
  Hooks.on("pf1PreDamageRoll",              onPreDamageRoll);
  Hooks.on("pf1PreDisplayActionUse",        onPreDisplayActionUse);
  Hooks.on("pf1ApplyDamage",               onApplyDamage);
  Hooks.on("renderChatMessagePF",           onRenderChatMessagePF);
  Hooks.on("renderChatMessageHTML",         onRenderChatMessageHTMLHook);
  Hooks.on("renderChatLog",                 onRenderChatLog);
  schedulePhpChatCardRehydration();
}

export const __testHooks = Object.freeze({
  applyManualVulnerabilityToEntries,
  buildNasResolvedEntriesForActor,
  buildPhpNasApplyDataForActor,
  buildNonPhpResultFromEntries,
  buildPhpNasButtonContext,
  consumeHalfBootstrapSeed,
  decomposeSerializedAttackRolls,
  getAdjustedDisplayedPhantomFromEntries,
  getApplyBaseEntries,
  getButtonMultiplier,
  getReductionAmount,
  getReductionHardnessAmount,
  getSignedPhpApplyValue,
  finalizePhpAmount,
  isHealingApply,
  onApplyDamage,
  onPreDisplayActionUse,
  onPreDamageRoll,
  prepareStaticPhpApply,
  scaleEntriesForApplyRatio,
  seedSingleTargetPhpApplyApp,
});
