function getDualHealSetting() {
	try {
		return game.settings.get('pf1', 'dualHeal');
	}
	catch (_err) {
		return false;
	}
}

/**
 * Apply ordinary PF1 damage to an in-memory HealthState. The caller commits
 * the state through its existing batched actor update.
 *
 * This mirrors ActorPF#applyDamage for actors using normal hit points. Wounds
 * and Vigor actors are excluded before this function is called.
 */
export function applyDirectHealthDamage(actor, state, value, options = {}) {
	const resolved = {
		...options,
		value,
		asWounds: options.asWounds ?? false,
		asNonlethal: options.asNonlethal ?? false,
		dualHeal: options.dualHeal ?? getDualHealSetting(),
		reduction: options.reduction ?? 0,
		ratio: options.ratio ?? 1,
	};

	Hooks.callAll('pf1ApplyDamage', actor, resolved);

	value = Number(resolved.value);
	if (!Number.isFinite(value) || value <= 0) return false;

	value = Math.floor(value * resolved.ratio);
	value -= Math.min(value, resolved.reduction);
	value = Math.floor(value);
	if (value <= 0) return false;

	if (resolved.asNonlethal) {
		const nonlethal = Math.min(state.max - state.nonlethal, value);
		if (nonlethal > 0) {
			state.nonlethal += nonlethal;
			value -= nonlethal;
		}
	}

	const temporary = Math.min(state.temp, value);
	if (temporary > 0) {
		state.temp -= temporary;
		value -= temporary;
	}

	if (value > 0) state.value = Math.min(state.value - value, state.max);
	return true;
}
