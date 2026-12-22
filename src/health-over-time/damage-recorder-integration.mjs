import { CFG } from './config.mjs';
import { SUITE_MODULE_ID } from '../../scripts/shared/module-ids.js';

const DAMAGE_RECORDER_STATE_PATH = `modules/${SUITE_MODULE_ID}/scripts/damage-recorder/state.js`;

let recorderModulePromise = null;
let warnedFailure = false;

function moduleRoute(path) {
	const normalized = String(path ?? '').replace(/^\/+/, '');
	const route = foundry.utils.getRoute?.(normalized) ?? `/${normalized}`;
	return route.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(route) ? route : `/${route}`;
}

function isDamageRecorderActive() {
	return game.modules.get(SUITE_MODULE_ID)?.active === true;
}

async function getDamageRecorderApi() {
	if (!isDamageRecorderActive()) return null;

	const api = game.modules.get(SUITE_MODULE_ID)?.api?.damageRecorder;
	if (typeof api?.recordDamageForActor === 'function') return api;

	recorderModulePromise ??= import(moduleRoute(DAMAGE_RECORDER_STATE_PATH));

	try {
		const module = await recorderModulePromise;
		return typeof module?.recordDamageForActor === 'function' ? module : null;
	}
	catch (err) {
		recorderModulePromise = null;
		if (!warnedFailure) {
			console.warn(`${CFG.label} | PF1 Damage Recorder could not be notified about deferred damage.`, err);
			warnedFailure = true;
		}
		return null;
	}
}

export function getDamageTaken(before, after) {
	return Math.max(0, Number(before?.temp ?? 0) - Number(after?.temp ?? 0)) +
		Math.max(0, Number(before?.value ?? 0) - Number(after?.value ?? 0)) +
		Math.max(0, Number(after?.nonlethal ?? 0) - Number(before?.nonlethal ?? 0));
}

export async function recordDeferredDamage(actor, before, after, options = {}) {
	const damageTaken = getDamageTaken(before, after);
	if (damageTaken <= 0) return [];

	const api = await getDamageRecorderApi();
	if (!api) return [];

	return api.recordDamageForActor(actor, damageTaken, options);
}

export function preloadDamageRecorderIntegration() {
	return getDamageRecorderApi();
}
