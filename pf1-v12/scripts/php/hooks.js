/**
 * pf1-php — hooks.js
 */

import { SUITE_MODULE_ID } from "../shared/module-ids.js";
import {
  FLAG_SCOPE, FLAG_KEY,
  parseTerms, resolveTerms, termsLabel, getHpTypeName, hasPhp, simplifyPctExpr, startsWithPhpTerm,
} from "./php-terms.js";

// PF1 reads the original formula again at pf1.action.damage.configure.
// Use the numeric placeholder only for validation, previews and conditional
// checks. Never change stored actions, the PF1 export namespace or StringTerm.
export function registerEarlyPatches() {
  // Foundry starts rendering the chat log before pf1.ready.
  Hooks.on("pf1.message.render", renderPercentages);
  registerPreviewHooks();

  libWrapper.register(SUITE_MODULE_ID, "foundry.dice.Roll.replaceFormulaData",
    function(wrapped, formula, ...args) {
      if (typeof formula === "string" && hasPhp(formula)) formula = parseTerms(formula).cleaned;
      return wrapped(formula, ...args);
    }, libWrapper.WRAPPER);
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


function injectSyntheticZeroBaseParts(parts = []) {
  if (!Array.isArray(parts)) return;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || part._pf1phpSyntheticZeroBase) continue;
    if (part.type !== "normal" || i !== 0 || part.extra?.some(v => hasPhp(v))) continue;
    if (typeof part.base !== "string" || !startsWithPhpTerm(part.base)) continue;
    if (parts[i - 1]?._pf1phpSyntheticZeroBase) continue;

    const synthetic = {
      base: "0 + 0", // PF1 v12 skips standalone zero formulas, shifting every subsequent index.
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


function getAttackPhpData(phpData, attackIdx) {
  if (!phpData) return null;
  if (Array.isArray(phpData.attacks)) {
    const idx = Number.isInteger(attackIdx) && attackIdx >= 0 ? attackIdx : 0;
    return phpData.attacks[idx] ?? null;
  }
  return phpData;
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

// Pre-compiled regexes
const LABEL_RE    = /\[[^\]]*\]/g;
const PHP_ONLY_RE = /^[\s\d\+\-\*\/\(\)\.]*$/;


function getDamageTypeMeta(id) {
  return pf1.registry.damageTypes.get(id);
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

// ActionUseData is unique to a use, including a partially selected full attack.
// chatAttacks is appended only after both normal and critical rolls finish.
const pending = new WeakMap();
function onPreDamageRoll(action, options, { rollData, parts }) {
  const shared = options.shared ?? options.actionUse?.shared;
  if (!shared || !parts.some(p => hasPhp(p.base) || p.extra?.some(v => hasPhp(v)))) return;
  const index = shared.chatAttacks?.length ?? 0;
  if (!pending.has(shared)) pending.set(shared, []);
  const state = pending.get(shared)[index] ??= {
    normalParts: [], critParts: [], nonCritParts: [], syntheticParts: [],
    normalRollTypes: [], critRollTypes: [], hasRealDice: false,
  };
  state.seenParts ??= new Set();
  state.seenSyntheticParts ??= new Set();
  injectSyntheticZeroBaseParts(parts);

  let critRollCount = 0; // track crit-roll index incrementally — O(n) not O(n²)

  for (let i = 0; i < parts.length; i++) {
    const part      = parts[i];
    // PF1 omits empty rolls. Keep the stored normal and critical indices aligned.
    if (!part.base || Number(part.base) === 0) part.base = "0 + 0";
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

    // Resolve while the attacker's roll data is live. Keep the source for
    // the formula button, but always apply the resolved percentage.
    for (const term of terms) {
      const simplified = simplifyPctExpr(term.pctExpr, rollData);
      if (simplified != null && simplified !== term.pctExpr) {
        term.sourcePctExpr = term.pctExpr;
        term.pctExpr = simplified;
      }
    }

    const phpOnlyFinal = basePhpOnly && !part.extra?.length && PHP_ONLY_RE.test((typeof part.base === "string" ? part.base : "1").replace(LABEL_RE, ""));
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

function onPreDisplayActionUse(actionUse) {
  const action = actionUse.action;
  if (!action) return;

  const attackStates = pending.get(actionUse.shared) ?? [];
  pending.delete(actionUse.shared);
  const hasPhp = attackStates.some(state =>
    (state?.normalParts?.length ?? 0) > 0
    || (state?.critParts?.length ?? 0) > 0
    || (state?.nonCritParts?.length ?? 0) > 0
  );
  if (!hasPhp) return;


  const rollData = actionUse.shared?.rollData;
  const critMult = actionUse.shared?.messageData?.system?.config?.critMult || ((rollData?.action?.ability?.critMult ?? 2) + (rollData?.critMultBonus ?? 0));
  const chatData = actionUse.shared?.messageData;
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

function getRollPhpPhantom(roll) {
  if (!roll?.options) return 0;
  if (roll.options.phpPhantomValue != null) return Math.max(0, Number(roll.options.phpPhantomValue) || 0);
  if (roll.options.phpPlaceholder) return getRollPhpPlaceholderValue(roll);
  return roll.options.phpTermCount ?? 0;
}

function percentageFormula(terms) {
  return terms.map(t => `${t.sourcePctExpr ?? t.pctExpr}%hp.${t.hpType}`).join(" + ");
}

function makeInlineRollData(terms, side, previewMult = null) {
  const label = document.createElement("span");
  label.className = "inline-roll inline-dsn-hidden pf1-php-label";
  label.dataset.phpSide = side;
  if (previewMult != null) label.dataset.phpPreviewMult = String(previewMult);
  // Keep the full text in the saved card. Each client formats its own copy.
  label.textContent = termsLabel(terms);
  if (terms.some(t => t.sourcePctExpr)) label.dataset.phpFormula = percentageFormula(terms);
  if (terms.length === 1) {
    label.dataset.phpLabelPct = terms[0].pctExpr;
    label.dataset.phpLabelHpType = terms[0].hpType;
  } else {
    label.dataset.phpTerms = JSON.stringify(terms.map(({ pctExpr, hpType }) => ({ pctExpr, hpType })));
  }
  return { outerHTML: label.outerHTML };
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

function makePhpDisplayRoll(terms, typeIds = [], side = null, previewMult = null) {
  return {
    inlineRoll: makeInlineRollData(terms, side, previewMult),
    damageType: makeDisplayDamageTypeData(typeIds),
  };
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

// PF1 builds its inline anchors before the suite tags the serialized rolls.
// Only change the number in a mixed row. The header, roll data, dice and
// apply buttons must retain the original placeholder until the target is known.
function visibleDamageRoll(live, serialized) {
  const roll = live ?? serialized;
  if (!roll) return null;
  if (serialized?.options?._pf1phpSyntheticZeroBase && roll.total <= 0) return null;
  const placeholder = getRollPhpPhantom(serialized ?? roll);
  if (!placeholder || !roll.inlineRoll) return roll;
  const inlineRoll = roll.inlineRoll.cloneNode(true);
  const amount = inlineRoll.lastChild;
  if (amount?.nodeType !== 3) return roll;
  amount.nodeValue = String(roll.total - placeholder);
  return { inlineRoll, damageType: roll.damageType };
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

  const assignPhpSide = (rowIdx, side, terms, typeIds = [], previewMult = 1) => {
    if (!Number.isInteger(rowIdx) || rowIdx < 0 || !terms?.length) return;
    phpRows[rowIdx] ??= {};
    phpRows[rowIdx][side] = terms.map(term => makePhpDisplayRoll([term], typeIds, side, previewMult));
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
      for (let r = 0; r < rc; r++) assignPhpSide(r * N + part.critRollIdx, "crit", part.terms, part.damageType, 1);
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
    const normalTerms = phpRow.normal ?? [];
    const critTerms = phpRow.crit ?? [];
    const usedNormalInBase = normalPlaceholder && normalTerms.length > 0;
    const usedCritInBase = critPlaceholder && critTerms.length > 0;

    const baseRow = {
      normal: usedNormalInBase
        ? normalTerms[0]
        : normalPlaceholder
          ? null
          : visibleDamageRoll(originalRow.normal, damageSer[rowIdx]),
      crit: usedCritInBase
        ? critTerms[0]
        : critPlaceholder
          ? null
          : visibleDamageRoll(originalRow.crit, critDmgSer[rowIdx]),
    };

    if (baseRow.normal || baseRow.crit) rebuiltRows.push(baseRow);

    const normalStart = usedNormalInBase ? 1 : 0;
    const critStart = usedCritInBase ? 1 : 0;
    const extraCount = Math.max(normalTerms.length - normalStart, critTerms.length - critStart);
    for (let i = 0; i < extraCount; i++) {
      rebuiltRows.push({
        normal: normalTerms[normalStart + i] ?? null,
        crit: critTerms[critStart + i] ?? null,
      });
    }
  }

  return rebuiltRows;
}

/** Read the original rolls, including the options persisted with old chat cards.
 * PF1 merges like types in the dialog, so remove each placeholder before grouping.
 */
export function percentageEntries(options, actor, context = {}) {
  const { phpData, attackPhp: attack, resolvedAttackIdx } = resolveAttackPhpContext(options);
  if (!attack || ![attack.normalParts, attack.critParts, attack.nonCritParts].some(a => a?.length)) return null;
  const critical = isCriticalApply(options);
  const rolls = (options.message.systemRolls ?? options.message.system?.rolls)?.attacks?.[resolvedAttackIdx];
  const entries = new Map();
  function add(typeIds, amount) {
    const types = [...new Set(typeIds ?? [])].filter(Boolean).sort();
    if (!types.length) types.push("untyped");
    const key = JSON.stringify(types);
    const entry = entries.get(key) ?? { types, value: 0 };
    entry.value += amount;
    entries.set(key, entry);
  }
  function addRolls(parts, fallbackTypes = []) {
    for (const [i, roll] of (parts ?? []).entries()) {
      const types = roll.options?.damageType ?? roll.damageType?.types ?? fallbackTypes[i % fallbackTypes.length];
      add(types, Number(roll.total || 0) - getRollPhpPhantom(roll));
    }
  }
  addRolls(rolls?.damage, attack.normalRollTypes);
  if (critical) addRolls(rolls?.critDamage, attack.critRollTypes);
  const mult = options.critMult || phpData.critMult || 2;
  for (const { raw, typeIds } of buildPhpRawEntries(attack, actor, critical, mult, context)) add(typeIds, raw);
  // Keep an explicit zero so PF1 does not reinsert the placeholder as untyped damage.
  if (!entries.size) add(["untyped"], 0);
  return [...entries.values()].map(entry => ({...entry, value: Math.max(0, entry.value)}));
}

function labelTerms({ phpLabelPct, phpLabelHpType, phpTerms }) {
  // Single terms use the same attributes as previously posted cards.
  if (phpLabelPct && phpLabelHpType) return [{ pctExpr: phpLabelPct, hpType: phpLabelHpType }];
  if (!phpTerms) return null;
  try {
    const terms = JSON.parse(phpTerms);
    return Array.isArray(terms) ? terms : null;
  } catch {
    return null;
  }
}

// Little Helper enables both inline roll features by default. Percentage
// buttons have no serialized roll, so its inline roll hooks skip them.
function littleHelperEnabled(feature) {
  const id = "koboldworks-pf1-little-helper";
  if (!game.modules.get(id)?.active || !game.settings.settings.has(id + ".config-client")) return false;
  return game.settings.get(id, "config-client")?.[feature]?.enabled ?? true;
}

// Use the same numeric rows as RollPF#getTooltip. A percentage is a rate,
// so the displayed total needs a percent sign even before selecting a target.
async function fillPercentageTooltip(details, terms, formula) {
  const numericParts = terms.map(({ pctExpr, hpType }) => ({
    flavor: getHpTypeName(hpType),
    total: Number.isFinite(Number(pctExpr)) ? Number(pctExpr) : pctExpr,
  }));
  const template = document.createElement("template");
  template.innerHTML = await foundry.applications.handlebars.renderTemplate(
    "systems/pf1/templates/dice/tooltip.hbs", { parts: [], numericParts }
  );
  const tooltip = template.content.querySelector(".dice-tooltip");
  for (const total of tooltip.querySelectorAll(".part-total")) total.append("%");

  // Little Helper normally adds this heading from the serialized dice roll.
  // Percentage terms have no such roll. Keep the formula as plain text.
  if (littleHelperEnabled("inline-roll-formula")) {
    const source = document.createElement("div");
    source.className = "inline-formula lil-dice-tooltip-source";
    source.textContent = formula;
    tooltip.prepend(source, document.createElement("hr"));
  }
  details.replaceChildren(...tooltip.children);
}

function percentageButton(label, full, terms, graded) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = graded ? "pf1-php-button pf1-php-graded" : "pf1-php-button";
  button.textContent = full;
  button.setAttribute("aria-label", full);

  // Assemble the tooltip off the chat log so dice observers never try to
  // deserialize a roll from a percentage button.
  const host = document.createElement("span");
  host.className = "inline-roll pf1-php-tooltip";
  const details = document.createElement("div");
  details.className = "dice-tooltip pf1-php-details";
  details.popover = "auto";
  const formula = label.dataset.phpFormula || (terms ? percentageFormula(terms) : full);
  details.textContent = formula;
  if (terms) {
    details.addEventListener("beforetoggle", async () => {
      try {
        await fillPercentageTooltip(details, terms, formula);
      } catch (error) {
        console.warn("PF1 Damage Suite | Showing the percentage formula without the PF1 breakdown.", error);
      }
    }, { once: true });
  }
  host.append(details);
  button.popoverTargetElement = details;
  label.replaceChildren(button, host);
}

// Preview only a single controlled actor whose HP the current user can inspect.
// Never change the saved message, serialized rolls, or apply-damage data attributes.
function selectedPreviewActor() {
  const controlled = globalThis.canvas?.ready ? canvas.tokens?.controlled : null;
  if (controlled?.length !== 1) return null;
  const actor = controlled[0]?.actor;
  if (!actor?.system?.attributes?.hp || (!game.user?.isGM && actor.isOwner !== true)) return null;
  return actor;
}

function previewContext(actor) {
  let rollData;
  return {
    hp: actor.system.attributes.hp,
    get rollData() { return rollData ??= actor.getRollData?.() ?? {}; },
  };
}

function previewNumber(value) {
  return String(Number(Number(value).toPrecision(10)));
}

function termSignature(terms) {
  return JSON.stringify(terms.map(({ pctExpr, hpType }) => [pctExpr, hpType]));
}

// Recover critical multipliers from saved roll indices on cards posted before
// preview metadata existed. Use the result only when every label matches.
function legacyCriticalMultipliers(attack, rolls, critMult, labels) {
  const result = new Map();
  const count = Math.max(1, (Number(critMult) || 2) - 1);
  const critRolls = rolls?.critDamage;
  if (!Array.isArray(critRolls) || !critRolls.length || critRolls.length % count !== 0) return result;
  const segment = critRolls.length / count;
  const expected = new Map();
  for (const [parts, normal] of [[attack.normalParts ?? [], true], [attack.critParts ?? [], false]]) {
    for (const part of parts) {
      if (!Number.isInteger(part.critRollIdx) || part.critRollIdx < 0 || part.critRollIdx >= segment || !part.terms?.length) return new Map();
      for (let r = 0; r < count; r++) expected.set(r * segment + part.critRollIdx,
        { terms: part.terms, mult: normal && r === 0 ? 2 : 1 });
    }
  }
  let i = 0;
  for (const [, part] of [...expected].sort((a, b) => a[0] - b[0])) {
    if (!labels[i]?.terms?.length) return new Map();
    if (termSignature(labels[i].terms) === termSignature(part.terms)) {
      result.set(labels[i++].label, part.mult);
      continue;
    }
    for (const term of part.terms) {
      if (!labels[i]?.terms?.length || termSignature(labels[i].terms) !== termSignature([term])) return new Map();
      result.set(labels[i++].label, part.mult);
    }
  }
  return i === labels.length ? result : new Map();
}

function preparePreviewCard(message, element) {
  const phpData = message.flags?.[FLAG_SCOPE]?.[FLAG_KEY];
  if (!phpData || !element?.querySelectorAll) return null;
  const rollsByAttack = (message.systemRolls ?? message.system?.rolls)?.attacks;
  const cards = [];
  for (const attackElement of element.querySelectorAll(".chat-attack")) {
    const idx = Number.parseInt(attackElement.dataset.index, 10);
    if (!Number.isInteger(idx)) continue;
    const attack = getAttackPhpData(phpData, idx);
    const rolls = rollsByAttack?.[idx];
    const headers = ["normal", "critical"].map(side => {
      const node = attackElement.querySelector(side === "normal"
        ? 'th[data-damage-type="normal"] .inline-result, th.attack-damage .inline-result'
        : 'th[data-damage-type="critical"] .inline-result');
      if (!node) return null;
      if (node.dataset.phpOriginalTotal === undefined) {
        node.dataset.phpOriginalTotal = node.textContent;
        node.dataset.phpOriginalTitle = node.getAttribute?.("title") ?? "";
      }
      return { node, side, original: node.dataset.phpOriginalTotal,
        title: node.dataset.phpOriginalTitle, active: false };
    }).filter(Boolean);
    const labels = [...attackElement.querySelectorAll(".pf1-php-label")].map(label => ({
      label, button: label.querySelector(".pf1-php-button"), terms: labelTerms(label.dataset),
    })).filter(data => data.button && data.terms?.length);
    const legacy = attack ? legacyCriticalMultipliers(attack, rolls, phpData.critMult,
      labels.filter(data => data.label.dataset.phpSide === "crit")) : new Map();
    for (const data of labels) {
      data.full = termsLabel(data.terms);
      const savedMult = Number(data.label.dataset.phpPreviewMult ??
        (data.label.dataset.phpSide === "normal" ? 1 : legacy.get(data.label) ?? NaN));
      // Critical rows show the additional rolls only; normal damage is already
      // present in the normal column and included in the critical header.
      // Older cards may have persisted 2 for the first critical row.
      data.mult = data.label.dataset.phpSide === "crit" && Number.isFinite(savedMult) && savedMult >= 1
        ? 1 : savedMult;
      data.active = false;
    }
    cards.push({ idx, attack, rolls, headers, labels });
  }
  return { message, cards };
}

function previewCard(prepared, actor, context) {
  if (!prepared) return;
  for (const card of prepared.cards) {
    const available = actor && card.attack && Array.isArray(card.rolls?.damage);
    for (const header of card.headers) {
      const canPreview = available && (header.side === "normal" || Array.isArray(card.rolls.critDamage));
      const entries = canPreview ? percentageEntries({ message: prepared.message, attackIndex: card.idx,
        isCritical: header.side === "critical" }, actor, context) : null;
      const value = entries ? previewNumber(entries.reduce((sum, entry) => sum + entry.value, 0)) : header.original;
      if (header.node.textContent !== value) header.node.textContent = value;
      if (!!entries !== header.active) {
        if (entries) header.node.title = game.i18n.localize("PF1PHP.Preview.Total");
        else if (header.title) header.node.title = header.title;
        else header.node.removeAttribute("title");
        header.active = !!entries;
      }
    }
    for (const data of card.labels) {
      const active = !!available && Number.isFinite(data.mult) && data.mult >= 1;
      const value = active ? previewNumber(resolveTerms(data.terms, actor, data.mult, context)) : data.full;
      if (data.button.textContent !== value) {
        data.button.textContent = value;
        data.button.setAttribute("aria-label", active ? `${value} (${data.full})` : data.full);
      }
      if (active !== data.active) {
        data.label.classList?.toggle?.("pf1-php-resolved", active);
        if (active) data.button.title = `${data.full} — ${game.i18n.localize("PF1PHP.Preview.Total")}`;
        else data.button.removeAttribute("title");
        data.active = active;
      }
    }
  }
}

const previewTracked = new WeakMap();
const previewEntries = new Set();
let previewObserver;
let previewScheduled = false;
let previewRegistrations = 0;

function forgetPreview(ref, element) {
  previewEntries.delete(ref);
  if (element) {
    previewObserver?.unobserve(element);
    previewTracked.delete(element);
  }
}

function trackPreview(message, element) {
  const prepared = preparePreviewCard(message, element);
  if (!prepared?.cards.length) return null;
  // Bound observer registrations left behind when chat history is replaced.
  if (++previewRegistrations % 32 === 0) {
    for (const ref of previewEntries) {
      const oldElement = ref.deref();
      const oldEntry = oldElement ? previewTracked.get(oldElement) : null;
      if (!oldElement || !oldEntry || (oldElement.isConnected === false && oldEntry.wasConnected)) {
        forgetPreview(ref, oldElement);
      }
    }
  }
  let entry = previewTracked.get(element);
  if (!entry) {
    const ref = new WeakRef(element);
    entry = { ref, visible: !globalThis.IntersectionObserver, wasConnected: element.isConnected === true };
    previewTracked.set(element, entry);
    previewEntries.add(ref);
    if (globalThis.IntersectionObserver) {
      previewObserver ??= new IntersectionObserver(changes => {
        for (const change of changes) {
          const current = previewTracked.get(change.target);
          if (!current) continue;
          if (change.target.isConnected) current.wasConnected = true;
          else if (current.wasConnected) { forgetPreview(current.ref, change.target); continue; }
          current.visible = change.isIntersecting;
          if (current.visible) schedulePreviewRefresh();
        }
      });
      previewObserver.observe(element);
    }
  }
  entry.prepared = prepared;
  return prepared;
}

function refreshVisiblePreviews() {
  previewScheduled = false;
  const actor = selectedPreviewActor();
  const context = actor ? previewContext(actor) : null;
  for (const ref of previewEntries) {
    const element = ref.deref();
    const entry = element ? previewTracked.get(element) : null;
    if (!element || !entry || (element.isConnected === false && entry.wasConnected)) {
      forgetPreview(ref, element);
      continue;
    }
    if (element.isConnected === true) entry.wasConnected = true;
    if (entry.visible) previewCard(entry.prepared, actor, context);
  }
}

function schedulePreviewRefresh() {
  if (previewScheduled) return;
  previewScheduled = true;
  if (typeof globalThis.requestAnimationFrame === 'function') requestAnimationFrame(refreshVisiblePreviews);
  else queueMicrotask(refreshVisiblePreviews);
}

function registerPreviewHooks() {
  Hooks.on('controlToken', schedulePreviewRefresh);
  Hooks.on('canvasReady', schedulePreviewRefresh);
  Hooks.on('canvasTearDown', schedulePreviewRefresh);
  Hooks.on('updateActor', actor => {
    const selected = selectedPreviewActor();
    if (selected && (actor === selected || actor.uuid === selected.uuid)) schedulePreviewRefresh();
  });
  Hooks.on('updateToken', token => {
    const selected = globalThis.canvas?.tokens?.controlled;
    if (selected?.length === 1 && selected[0]?.document === token) schedulePreviewRefresh();
  });
  Hooks.on('updateItem', item => {
    const selected = selectedPreviewActor();
    if (selected && (item.parent === selected || item.parent?.uuid === selected.uuid)) schedulePreviewRefresh();
  });
}

function renderPercentages(message, element) {
  if (!message.flags?.[FLAG_SCOPE]?.[FLAG_KEY]) return;
  const graded = littleHelperEnabled("inline-roll-grading");
  for (const label of element.querySelectorAll(".chat-attack .pf1-php-label")) {
    const terms = labelTerms(label.dataset);
    const valid = terms?.length && terms.every(t => typeof t?.pctExpr === "string" &&
      ["max", "value", "missing", "offset", "temp", "nonlethal"].includes(t.hpType));
    const full = valid ? termsLabel(terms) : label.dataset.phpLabelRaw || label.textContent;
    if (!full) continue;

    if (!valid) label.dataset.phpLabelRaw = full;
    label.classList.remove("inline-preroll", "inline-formula", "inline-roll");
    delete label.dataset.tooltip;
    delete label.dataset.tooltipText;
    percentageButton(label, full, valid ? terms : null, graded);

    // Little Helper has already merged the two cells. Keep the table cell
    // and its colspan intact, and let only its contents use flex layout.
    const cell = label.parentElement;
    if (cell?.matches("td.lil-melded-type")) {
      const pair = document.createElement("div");
      pair.className = "pf1-php-pair";
      pair.append(...cell.childNodes);
      cell.append(pair);
    }
  }
  const prepared = trackPreview(message, element);
  const actor = selectedPreviewActor();
  if (actor) previewCard(prepared, actor, previewContext(actor));
}

export function registerHooks() {
  Hooks.on("pf1.action.damage.configure", onPreDamageRoll);
  Hooks.on("pf1.action.message.configure", onPreDisplayActionUse);
}
