import { SUITE_MODULE_ID } from "./module-ids.js";
import { percentageEntries } from "../php/hooks.js";
import { FLAG_SCOPE, FLAG_KEY } from "../php/php-terms.js";
import { applyFinalHealthModifiers } from "../phm/adjustments.js";
import { damageFiltersFor, renderDamageChoices } from "../phm/damage-choices.js";
import { applyHealingConditions } from "../phm/healing-conditions.js";
import { prepareTemporaryHpInput } from "../phm/temporary-hp.js";

// The dialog and its target objects own their state. No document or roll is
// mutated while previewing. A refresh invalidates only that target's result.
const previews = new WeakMap();
const initialized = new WeakSet();

export function damagePart(value, types) {
  const ids = [...(types ?? [])].filter(Boolean);
  const part = new pf1.models.action.DamagePartModel({
    formula: String(value), types: ids.length ? ids : ["untyped"],
  });
  part.value = value;
  return part;
}

function copyParts(parts) {
  return parts.map(p => damagePart(Number(p.value ?? p.total ?? 0), p.types ?? p.typeIds));
}

function initialRatio(options) {
  const button = options.element?.dataset;
  // Chat attack cards provide full rolls and a pre-halved button value.
  // Plain chat commands with no typed rolls already carry their final value.
  if (button?.ratio === "0.5" && (options._pf1DsChatParts || options.message?.flags?.[FLAG_SCOPE]?.[FLAG_KEY])) {
    return 0.5;
  }
  return Number.isFinite(options.ratio) ? options.ratio : 1;
}

function modify(actor, options, target = null) {
  if (options.value < 0 || options.isHealing) applyHealingConditions(actor, options);
  else if (target) applyFinalHealthModifiers(actor, options, damageFiltersFor(target), { totalsOnly: true });
  else applyFinalHealthModifiers(actor, options);
}

// PF1 12.1 resolves DR, ER, immunity, vulnerability, hardness, ratio and
// the manual bonus in _refreshTarget. This is the point *before* those
// defenses where percentage rolls must be expanded for the individual actor.
function refreshTarget(wrapped, id) {
  const target = this.targets.get(id);
  if (!target) return wrapped(id);
  if (!initialized.has(target)) {
    target.ratio = initialRatio(this.options);
    initialized.add(target);
  }
  previews.delete(target);
  const entries = percentageEntries(this.options, target.actor);
  const original = entries && this.instances.slice();
  const originalValue = this.value;
  if (entries) {
    const parts = copyParts(entries);
    for (const part of parts) {
      part.typeIds = new Set(part.types);
      part.label = pf1.utils.i18n.join(part.names, "u", true);
    }
    this.instances.splice(0, this.instances.length, ...parts);
    this.value = parts.reduce((n, p) => n + p.value, 0);
  }
  // PF1 accumulates this field when refreshing an already displayed target.
  target.amplification.total = 0;
  let result;
  try {
    result = wrapped(id);
  } finally {
    if (original && this.options.targets.length > 1) {
      this.instances.splice(0, this.instances.length, ...original);
      this.value = originalValue;
    }
  }
  const amount = Math.max(0, target.value);
  const input = {
    ...this.options, ...this.damageOptions,
    instances: target.instances, value: this.isHealing ? -amount : amount,
    isHealing: this.isHealing, ratio: 1, reduction: 0,
  };
  modify(target.actor, input, target);
  previews.set(target, input);
  target.value = target.total = Math.abs(input.value);
  return result;
}

function configureTarget(app, target, options) {
  const input = previews.get(target);
  if (!input) return;
  // Preserve PF1's current dialog switches and other modules' settings.
  // Only forward context that PF1's per-target option builder omits.
  for (const key of ["item", "sourceActor", "isCritical", "material", "reference", "action", "message",
    "_pf1PhmSourceItem", "_pf1PhmFinalSourceActorUuid", "_pf1PhmFinalSourceItemUuid",
    "_pf1DamageRecorderSourceActorUuid", "_pf1DamageRecorderSourceItemUuid", "pf1PhmHealingCondition", "_pf1DsPeriodic"]) {
    if (input[key] != null) options[key] ??= input[key];
  }
  if (input.pf1PhmHealingCondition === "decaying") options.asNonlethal = false;
  // PF1 also uses ratio in ActorPF#applyDamage. All arithmetic above
  // has already been applied to the per-target totals, including rounding.
  options.ratio = 1;
  options.reduction = 0;
  options._pf1DsResolved = true;
}

function targetDamage(wrapped, target, ...args) {
  const preview = previews.get(target);
  // PF1 12.1's default getter adds the bonus to the summed instances again.
  return preview ? preview.value : wrapped(target, ...args);
}

/** Run the same system resolver as the visible dialog without rendering it.
 * Each construction gets new instances because PF1 merges them in place.
 */
export function resolveTypedDamage(actor, value, options = {}) {
  const app = new pf1.applications.ApplyDamage({
    ...options, targets: [actor], value, instances: copyParts(options.instances ?? []),
  });
  return resolvedTarget(app, actor);
}

function resolvedTarget(app, actor) {
  const target = app.targets.get(actor.uuid);
  const resolved = app._getTargetDamageOptions(target);
  const amount = app._getTargetDamage(target);
  return { value: amount, options: { ...resolved, dialog: false, interactive: app.options.interactive ?? false } };
}

function configureActor(actor, options) {
  if (options._pf1DsResolved) return;
  // Direct ActorPF#applyDamage calls may already be reduced by their caller.
  // Only resolve raw, valued damage parts, never totals supplied after defenses.
  if (options.value > 0 && !options.reduction && options.instances?.length &&
      options.instances.every(p => Number.isFinite(p.value) && p.total == null)) {
    const result = resolveTypedDamage(actor, options.value, options);
    Object.assign(options, result.options, { value: result.value });
    return;
  }
  modify(actor, options);
}

function applyToTargets(wrapped, value = 0, options = {}) {
  const typed = !!options.instances?.length;
  const php = options.message?.flags?.[FLAG_SCOPE]?.[FLAG_KEY];
  if ((!typed && !php) || !Number.isFinite(value)) return wrapped(value, options);
  const dialog = options.dialog ?? options.forceDialog ??
    !pf1.utils.internal.getSkipDialog("skipApplyDamageDialogs", options.event?.shiftKey);
  const config = { ...options, _pf1DsChatParts: typed, instances: copyParts(options.instances ?? []) };
  // The native half button can have a value of zero for a one-point placeholder.
  if (initialRatio(config) === 0.5) {
    const full = config.instances.reduce((total, part) => total + part.value, 0);
    if (full > 0) value = (value < 0 || Object.is(value, -0) || options.action?.isHealing) ? -full : full;
  }
  if (dialog || !value) return wrapped(value, config);
  const targets = config.targets?.length ? config.targets : canvas.tokens?.controlled;
  const actors = (targets?.length ? targets : [game.user.character])
    .map(t => t?.actor ?? t).filter(a => a instanceof Actor);
  if (!actors.length) return wrapped(value, config);
  config.asNonlethal ??= typed && config.instances.every(i => i.types.has("nonlethal"));
  // PF1's dialog already isolates defenses and percentage results per target.
  // Prepare the attack and its mutable parts only once, even when skipping it.
  const app = new pf1.applications.ApplyDamage({ ...config, targets: actors, value });
  return Promise.all(actors.map(actor => {
    const hit = resolvedTarget(app, actor);
    return actor.applyDamage(hit.value, hit.options);
  }));
}

function addTempHP(wrapped, value, options = {}) {
  // A set operation is an absolute edit. Reductions and consumption are not grants.
  if (!(value > 0) || options.set) return wrapped(value, options);
  const grant = prepareTemporaryHpInput(this, value, {
    sourceActor: options.sourceActor,
    sourceItem: options.sourceItem ?? options.item ?? options.action?.item,
  });
  return wrapped(grant.adjustedValue, options);
}

export function registerDamageIntegration() {
  const { WRAPPER, MIXED } = libWrapper;
  const app = "pf1.applications.ApplyDamage.prototype.";
  const actor = "pf1.documents.ActorPF.";
  libWrapper.register(SUITE_MODULE_ID, app + "_refreshTarget", refreshTarget, WRAPPER);
  libWrapper.register(SUITE_MODULE_ID, app + "_getTargetDamage", targetDamage, MIXED);
  libWrapper.register(SUITE_MODULE_ID, actor + "applyDamage", applyToTargets, MIXED);
  libWrapper.register(SUITE_MODULE_ID, actor + "prototype.addTempHP", addTempHP, WRAPPER);
  Hooks.on("pf1.damage.target.configure", configureTarget);
  Hooks.on("pf1.damage.configure", configureActor);
  Hooks.on("renderApplyDamage", renderDamageChoices);
}
