/**
 * pf1-php  —  php-terms.js
 *
 * Syntax:
 *   NUMBER%hp.TYPE          e.g.  10%hp.max
 *   (EXPRESSION)%hp.TYPE    e.g.  (10+@attributes.hd.total)%hp.max
 *
 * EXPRESSION may contain @-variables, arithmetic, and nested parens.
 * It is evaluated at apply-time against the target actor's rollData.
 */

export const FLAG_SCOPE = "pf1-php";
export const FLAG_KEY   = "phpData";
const PHP_TOKEN_PREFIX = "pf1php.";
const HP_TYPES = Object.freeze(["max", "value", "missing", "offset", "temp", "nonlethal"]);
const PHP_TOKEN_CACHE_LIMIT = 2048;
const PHP_SCAN_CACHE_LIMIT = 2048;
const PHP_PARSE_CACHE_LIMIT = 1024;
export const PHP_RE = /%hp\.(?:max|value|missing|offset|temp|nonlethal)\b/g;
export const PHP_TOKEN_TERM_RE = /^pf1php\.([A-Za-z0-9]+)$/;
const PHP_TOKEN_TERMS = new Map();
const PHP_SCAN_CACHE = new Map();
const PHP_PARSE_CACHE = new Map();

const HP_TYPE_LABELS = {
  max:       "PF1PHP.HpType.max",
  value:     "PF1PHP.HpType.value",
  missing:   "PF1PHP.HpType.missing",
  offset:    "PF1PHP.HpType.missing",  // legacy alias
  temp:      "PF1PHP.HpType.temp",
  nonlethal: "PF1PHP.HpType.nonlethal",
};
const PLAIN_NUM_RE = /^\d+(?:\.\d+)?$/;
const AT_VAR_RE = /@([\w.]+)/g;
const SAFE_EXPR_RE = /^[\d\s\+\-\*\/\(\)\.,A-Za-z_]+$/;
const IDENT_RE = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;
const SAFE_MATH = Object.freeze({
  abs: Math.abs,
  ceil: Math.ceil,
  floor: Math.floor,
  max: Math.max,
  min: Math.min,
  round: Math.round,
});
const SAFE_MATH_NAMES = Object.keys(SAFE_MATH);
const SAFE_MATH_VALUES = Object.values(SAFE_MATH);
const SAFE_MATH_NAME_SET = new Set(SAFE_MATH_NAMES);
const NUMERIC_OBJECT_KEYS = ["total", "value", "mod", "amount", "base"];
const COMMON_ALIAS_CONTAINERS = ["action", "item", "actor", "spellbook", "spellbooks", "attributes", "abilities", "system"];
const ROLLDATA_PATH_CACHE = new Map();
const ROLLDATA_ALIAS_CACHE = new WeakMap();
const HP_TYPE_NAME_CACHE = new Map();
const PHP_ONLY_STRIP_RE = /[\s\d\+\-\*\/\(\)\.\[\]]/g;
const PLACEHOLDER_EVAL_STRIP_RE = /\[[^\]]*\]/g;
const PLACEHOLDER_EVAL_SAFE_RE = /^[\d\s\+\-\*\/\(\)\.]+$/;
const ALIAS_CACHE_MISS = Symbol("alias-cache-miss");
const EMPTY_MATCHES = Object.freeze([]);

function cloneTerm(term) {
  return { ...term };
}

function cloneTerms(terms = []) {
  return terms.map(cloneTerm);
}

function setBoundedCacheEntry(cache, key, value, limit) {
  cache.set(key, value);
  while (cache.size > limit) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey == null) break;
    cache.delete(oldestKey);
  }
  return value;
}

function isAsciiDigit(char) {
  return typeof char === "string" && char >= "0" && char <= "9";
}

function isAsciiAlpha(char) {
  return typeof char === "string"
    && ((char >= "A" && char <= "Z") || (char >= "a" && char <= "z"));
}

function isAsciiAlphaNumeric(char) {
  return isAsciiDigit(char) || isAsciiAlpha(char);
}

function isIdentifierChar(char) {
  return isAsciiAlphaNumeric(char) || char === "_";
}

function isPhpTokenIdChar(char) {
  return isAsciiAlphaNumeric(char);
}

function hasPhpTermBoundaryBefore(formula, start) {
  if (start <= 0) return true;
  const prev = formula[start - 1];
  return !(isIdentifierChar(prev) || prev === "." || prev === ")");
}

function parsePhpTokenAt(formula, start) {
  if (!formula.startsWith(PHP_TOKEN_PREFIX, start)) return null;

  let end = start + PHP_TOKEN_PREFIX.length;
  while (end < formula.length && isPhpTokenIdChar(formula[end])) end++;
  if (end === start + PHP_TOKEN_PREFIX.length) return null;

  const tokenId = formula.slice(start + PHP_TOKEN_PREFIX.length, end);
  const stored = PHP_TOKEN_TERMS.get(tokenId);
  if (!stored?.length) return null;

  return {
    start,
    end,
    tokenId,
    stored,
    raw: formula.slice(start, end),
  };
}

function parseNumericPhpBaseAt(formula, start) {
  if (!isAsciiDigit(formula[start])) return null;

  let end = start;
  while (end < formula.length && isAsciiDigit(formula[end])) end++;
  if (formula[end] === ".") {
    const fracStart = end + 1;
    let fracEnd = fracStart;
    while (fracEnd < formula.length && isAsciiDigit(formula[fracEnd])) fracEnd++;
    if (fracEnd === fracStart) return null;
    end = fracEnd;
  }

  return { raw: formula.slice(start, end), end };
}

function parseParentheticalPhpBaseAt(formula, start) {
  if (formula[start] !== "(") return null;

  let depth = 0;
  for (let end = start; end < formula.length; end++) {
    const char = formula[end];
    if (char === "(") depth++;
    else if (char === ")") {
      depth--;
      if (depth === 0) {
        return {
          raw: formula.slice(start, end + 1),
          end: end + 1,
        };
      }
      if (depth < 0) return null;
    }
  }

  return null;
}

function parseRawPhpTermAt(formula, start) {
  if (!hasPhpTermBoundaryBefore(formula, start)) return null;

  const base = parseNumericPhpBaseAt(formula, start) ?? parseParentheticalPhpBaseAt(formula, start);
  if (!base) return null;
  if (!formula.startsWith("%hp.", base.end)) return null;

  const hpTypeStart = base.end + 4;
  const hpType = HP_TYPES.find((type) => formula.startsWith(type, hpTypeStart));
  if (!hpType) return null;

  const end = hpTypeStart + hpType.length;
  if (end < formula.length && isIdentifierChar(formula[end])) return null;

  return {
    start,
    end,
    pctExpr: base.raw,
    hpType,
    raw: formula.slice(start, end),
  };
}

function scanPhpFormula(formula, { includeStoredTokens = true } = {}) {
  const matches = [];
  const source = String(formula ?? "");

  for (let i = 0; i < source.length; i++) {
    const tokenMatch = includeStoredTokens ? parsePhpTokenAt(source, i) : null;
    if (tokenMatch) {
      matches.push({ kind: "token", ...tokenMatch });
      i = tokenMatch.end - 1;
      continue;
    }

    const rawMatch = parseRawPhpTermAt(source, i);
    if (!rawMatch) continue;
    matches.push({ kind: "raw", ...rawMatch });
    i = rawMatch.end - 1;
  }

  return matches;
}

function normalizeCachedPhpMatch(match) {
  if (match.kind !== "token") return match;
  return {
    kind: "token",
    start: match.start,
    end: match.end,
    tokenId: match.tokenId,
    terms: cloneTerms(match.stored ?? []),
    raw: match.raw,
  };
}

function getCachedPhpMatches(formula, { includeStoredTokens = true } = {}) {
  const source = String(formula ?? "");
  if (!source) return EMPTY_MATCHES;
  if (!source.includes("%hp.") && !(includeStoredTokens && source.includes(PHP_TOKEN_PREFIX))) return EMPTY_MATCHES;
  if (!includeStoredTokens && !source.includes(PHP_TOKEN_PREFIX)) {
    return getCachedPhpMatches(source, { includeStoredTokens: true });
  }

  const cacheKey = `${includeStoredTokens ? "1" : "0"}:${source}`;
  const cached = PHP_SCAN_CACHE.get(cacheKey);
  if (cached) return cached;

  const matches = scanPhpFormula(source, { includeStoredTokens }).map(normalizeCachedPhpMatch);
  return setBoundedCacheEntry(PHP_SCAN_CACHE, cacheKey, matches, PHP_SCAN_CACHE_LIMIT);
}

function buildParsedTermsResult(source, matches = getCachedPhpMatches(source)) {
  const terms = [];
  if (!matches.length) return { terms, cleaned: source, remainder: source, phpOnly: false, placeholderValue: 0 };

  let cleaned = "";
  let cleanedZero = "";
  let cursor = 0;

  for (const match of matches) {
    const prefix = source.slice(cursor, match.start);
    cleaned += prefix;
    cleanedZero += prefix;
    cleaned += "1";
    cleanedZero += "0";
    cursor = match.end;

    if (match.kind === "token") {
      terms.push(...cloneTerms(match.terms));
      continue;
    }

    terms.push({ pctExpr: match.pctExpr, hpType: match.hpType });
  }

  cleaned += source.slice(cursor);
  cleanedZero += source.slice(cursor);
  const stripped = cleaned.replace(PLACEHOLDER_EVAL_STRIP_RE, "").replace(PHP_ONLY_STRIP_RE, "");
  const nonPhpContribution = getPlaceholderContribution(cleanedZero, "0", 0);
  const phpOnly  = terms.length > 0 && stripped.length === 0 && nonPhpContribution === 0;
  return {
    terms,
    cleaned,
    remainder: cleanedZero,
    phpOnly,
    placeholderValue: getPlaceholderContribution(cleaned, cleanedZero, matches.length),
  };
}

function cloneParsedTermsResult(result) {
  return {
    terms: cloneTerms(result?.terms ?? []),
    cleaned: result?.cleaned ?? "",
    remainder: result?.remainder ?? "",
    phpOnly: result?.phpOnly === true,
    placeholderValue: Math.max(0, Number(result?.placeholderValue) || 0),
  };
}

function makePhpTokenId() {
  const id = foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2);
  return String(id).replace(/[^A-Za-z0-9]/g, "") || Date.now().toString(36);
}

function makePhpTokenFormula(terms) {
  const id = makePhpTokenId();
  setBoundedCacheEntry(PHP_TOKEN_TERMS, id, cloneTerms(terms), PHP_TOKEN_CACHE_LIMIT);
  return `${PHP_TOKEN_PREFIX}${id}`;
}

export function hasPhp(formula) {
  if (!formula) return false;
  const source = String(formula);
  if (!source.includes("%hp.") && !source.includes(PHP_TOKEN_PREFIX)) return false;
  return getCachedPhpMatches(source).length > 0;
}

export function startsWithPhpTerm(formula) {
  if (!formula) return false;
  const source = String(formula).trimStart();
  if (!source) return false;
  return !!parsePhpTokenAt(source, 0) || !!parseRawPhpTermAt(source, 0);
}

function getRollDataPathKeys(path) {
  let keys = ROLLDATA_PATH_CACHE.get(path);
  if (!keys) {
    keys = path.split(".");
    ROLLDATA_PATH_CACHE.set(path, keys);
  }
  return keys;
}

export function getHpTypeName(hpType) {
  let name = HP_TYPE_NAME_CACHE.get(hpType);
  if (!name) {
    name = game.i18n.localize(HP_TYPE_LABELS[hpType] ?? hpType);
    HP_TYPE_NAME_CACHE.set(hpType, name);
  }
  return name;
}

function getResolvedHpBase(hp, hpType) {
  switch (hpType) {
    case "max":       return hp.max ?? 0;
    case "value":     return hp.value ?? ((hp.max ?? 0) + (hp.offset ?? 0));
    case "missing":
    case "offset":    return Math.abs(hp.offset ?? ((hp.value ?? hp.max ?? 0) - (hp.max ?? 0)));
    case "temp":      return hp.temp ?? 0;
    case "nonlethal": return hp.nonlethal ?? 0;
    default:          return null;
  }
}

function coerceRollDataNumber(value) {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "object") {
    for (const key of NUMERIC_OBJECT_KEYS) {
      const nested = coerceRollDataNumber(value[key]);
      if (nested != null) return nested;
    }
  }
  return null;
}

function findRollDataAliasValue(rollData, alias) {
  if (!rollData || typeof rollData !== "object" || !alias) return undefined;

  let aliasCache = ROLLDATA_ALIAS_CACHE.get(rollData);
  if (!aliasCache) {
    aliasCache = new Map();
    ROLLDATA_ALIAS_CACHE.set(rollData, aliasCache);
  } else if (aliasCache.has(alias)) {
    const cached = aliasCache.get(alias);
    return cached === ALIAS_CACHE_MISS ? undefined : cached;
  }

  for (const key of COMMON_ALIAS_CONTAINERS) {
    const container = rollData[key];
    if (container && typeof container === "object" && alias in container) {
      const value = container[alias];
      aliasCache.set(alias, value);
      return value;
    }
  }

  const seen = new Set();
  const queue = [{ value: rollData, depth: 0 }];
  for (let index = 0; index < queue.length; index++) {
    const { value, depth } = queue[index];
    if (!value || typeof value !== "object" || seen.has(value) || depth > 3) continue;
    seen.add(value);

    if (alias in value) {
      const found = value[alias];
      aliasCache.set(alias, found);
      return found;
    }

    for (const nested of Object.values(value)) {
      if (nested && typeof nested === "object" && !seen.has(nested)) {
        queue.push({ value: nested, depth: depth + 1 });
      }
    }
  }

  aliasCache.set(alias, ALIAS_CACHE_MISS);
  return undefined;
}

function getRollDataPathValue(rollData, path) {
  const direct = getRollDataPathKeys(path).reduce((obj, key) => obj?.[key], rollData);
  if (direct !== undefined) return direct;
  if (path.includes(".")) return undefined;
  return findRollDataAliasValue(rollData, path);
}

function hasAtVariables(expr) {
  AT_VAR_RE.lastIndex = 0;
  return AT_VAR_RE.test(String(expr));
}

function replacePctExprData(expr, rollData, replaceFormulaData = null, opts = {}) {
  let substituted = substitutePctExprData(expr, rollData, { preserveUnknown: true });
  if (hasAtVariables(substituted) && replaceFormulaData) {
    try {
      substituted = replaceFormulaData(substituted, rollData, { ...opts, missing: null, warn: false });
    } catch (_) { /**/ }
  }
  return substituted;
}

function substitutePctExprData(expr, rollData, { preserveUnknown = false } = {}) {
  return String(expr).replace(AT_VAR_RE, (_m, path) => {
    const raw = getRollDataPathValue(rollData, path);
    const value = coerceRollDataNumber(raw);
    if (value != null) return String(value);
    return preserveUnknown ? `@${path}` : "0";
  });
}

/**
 * Evaluate a percentage expression against an actor's rollData.
 * Handles plain numbers and @-variable expressions.
 * Returns a number in [0, Infinity), or NaN on error.
 */
function evalPctExpr(expr, rollData) {
  const simplified = simplifyPctExpr(expr, rollData);
  return simplified == null ? NaN : Number(simplified);
}

export function simplifyPctExpr(expr, rollData) {
  const s = String(expr).trim();

  // Plain number (no @ or operators beyond the literal)
  if (PLAIN_NUM_RE.test(s)) return String(parseFloat(s));

  // Strip outer parens if present
  const inner = s.startsWith("(") && s.endsWith(")") ? s.slice(1, -1) : s;

  // Substitute @variables from rollData (supports dot-paths like @attributes.hd.total)
  const Roll = foundry?.dice?.Roll ?? globalThis.Roll;
  const substituted = replacePctExprData(inner, rollData, Roll?.replaceFormulaData);
  if (hasAtVariables(substituted)) return null;

  if (!SAFE_EXPR_RE.test(substituted)) return null;

  if (Roll?.safeEval) {
    try {
      const result = Roll.safeEval(substituted);
      return Number.isFinite(result) ? String(+result.toPrecision(10)) : null;
    } catch (_) { /* Check the supported math functions below. */ }
  }

  IDENT_RE.lastIndex = 0;
  let match;
  while ((match = IDENT_RE.exec(substituted))) {
    if (!SAFE_MATH_NAME_SET.has(match[1])) return null;
  }

  try {
    // eslint-disable-next-line no-new-func
    const result = Function(...SAFE_MATH_NAMES, `"use strict"; return (${substituted});`)(...SAFE_MATH_VALUES);
    return Number.isFinite(result) ? String(+result.toPrecision(10)) : null;
  } catch (_) {
    return null;
  }
}

export function parseTerms(formula) {
  const source = String(formula ?? "");
  const cached = PHP_PARSE_CACHE.get(source);
  if (cached) return cloneParsedTermsResult(cached);

  const parsed = buildParsedTermsResult(source);
  setBoundedCacheEntry(PHP_PARSE_CACHE, source, parsed, PHP_PARSE_CACHE_LIMIT);
  return cloneParsedTermsResult(parsed);
}

function evaluatePlaceholderFormula(formula) {
  const source = String(formula ?? "").replace(PLACEHOLDER_EVAL_STRIP_RE, "").trim();
  if (!source) return 0;
  if (!PLACEHOLDER_EVAL_SAFE_RE.test(source)) return null;

  try {
    const Roll = foundry?.dice?.Roll ?? globalThis.Roll;
    const result = Roll?.safeEval
      ? Roll.safeEval(source)
      : Function(`"use strict"; return (${source});`)();
    return Number.isFinite(result) ? Number(result) : null;
  } catch (_) {
    return null;
  }
}

function getPlaceholderContribution(cleanedOne, cleanedZero, fallback = 0) {
  const withPhp = evaluatePlaceholderFormula(cleanedOne);
  const withoutPhp = evaluatePlaceholderFormula(cleanedZero);
  if (withPhp == null || withoutPhp == null) return Math.max(0, Number(fallback) || 0);
  const delta = withPhp - withoutPhp;
  return Number.isFinite(delta) ? Math.max(0, Number(delta) || 0) : Math.max(0, Number(fallback) || 0);
}

export function replacePhpFormulaData(formula, data, opts, replaceFormulaData) {
  const source = String(formula ?? "");
  if (!source || !source.includes("%hp.")) return source;
  const matches = getCachedPhpMatches(source, { includeStoredTokens: false });
  if (!matches.length) return source;

  let tokenized = "";
  let cursor = 0;
  for (const match of matches) {
    tokenized += source.slice(cursor, match.start);
    tokenized += makePhpTokenFormula([{ pctExpr: match.pctExpr, hpType: match.hpType }]);
    cursor = match.end;
  }
  tokenized += source.slice(cursor);
  return tokenized;
}

/**
 * Resolve PHP terms against an actor at apply time.
 * @param {object[]} terms    - from parseTerms
 * @param {ActorPF}  actor
 * @param {number}   critMult - 1 for normal, critMult for crit
 */
function accumulateTermAmounts(terms, actor, critMult, context, amounts = null) {
  if (!terms?.length) return 0;
  const hp       = context.hp ?? actor.system?.attributes?.hp;
  if (!hp) {
    if (amounts) for (const _term of terms) amounts.push(0);
    return 0;
  }
  const mult     = Math.max(1, critMult);
  let rollData;
  let rawTotal = 0;
  for (const { pctExpr, hpType } of terms) {
    if (hasAtVariables(pctExpr)) rollData ??= context.rollData ?? actor.getRollData?.() ?? {};
    const pctRaw = evalPctExpr(pctExpr, rollData);
    const base = Number.isFinite(pctRaw) && pctRaw > 0 ? getResolvedHpBase(hp, hpType) : null;
    const resolved = base == null ? 0 : pctRaw / 100 * Math.max(0, base) * mult;
    const amount = Number.isFinite(resolved) && resolved > 0 ? resolved : 0;
    if (amounts) amounts.push(amount);
    rawTotal += amount;
  }
  return rawTotal;
}

export function resolveTermAmounts(terms, actor, critMult = 1, context = {}) {
  const amounts = [];
  accumulateTermAmounts(terms, actor, critMult, context, amounts);
  return amounts;
}

export function resolveTerms(terms, actor, critMult = 1, context = {}) {
  // Each percentage term is a separate damage contribution. Apply the
  // minimum-one rule and floor each positive contribution before combining.
  return resolveTermAmounts(terms, actor, critMult, context)
    .reduce((total, amount) => total + (amount > 0 ? Math.max(1, Math.floor(amount)) : 0), 0);
}

function formatTermsText(terms) {
  return terms.map(({ pctExpr, hpType }) => {
    const name = getHpTypeName(hpType);
    const s = String(pctExpr).trim();
    if (/^\d+(?:\.\d+)?$/.test(s)) {
      const pct = +(parseFloat(s)).toPrecision(10);
      return `${pct}% ${name}`;
    }
    return `${s}% ${name}`;
  }).join(" + ");
}

/**
 * Human-readable label for a term list (shown in chat card).
 * Simplifies plain-number expressions to e.g. "10% Maximum Hit Points".
 * Keeps expression form for dynamic ones: "(10+@attributes.hd.total)% Max HP".
 */
export function termsLabel(terms) {
  return formatTermsText(terms);
}

export function termsDisplayLabel(terms) {
  return formatTermsText(terms);
}
