import { CFG } from "./config.mjs";

let compiledIgnoreKey = null;
let compiledIgnoreRE = [];

function compileIgnorePatterns(ignore) {
	const values = Array.isArray(ignore) ? ignore : [];
	const key = values.join("\0");
	if (key === compiledIgnoreKey) return compiledIgnoreRE;

	try {
		compiledIgnoreRE = values.map(re => new RegExp(re, "i"));
		compiledIgnoreKey = key;
	}
	catch (err) {
		console.error("Health Over Time | Failure to compile regular expressions:\n", values);
		ui.notifications.error("Failed to compile regular expressions for regeneration.");
		compiledIgnoreRE = [];
		compiledIgnoreKey = null;
	}

	return compiledIgnoreRE;
}

/**
 * @returns {import("./data/regen-config.mjs").RegenConfig}
 */
export function getSettings() {
	const config = game.settings.get(CFG.packageId, "config");
	const cfg = { ignore: [...(config.ignore ?? [])] };
	// Shim to simplify things and "override" the above datamodel.
	cfg.chatcard = game.settings.get(CFG.packageId, "chatcard");
	if (cfg.chatcard)
		cfg.style = game.settings.get(CFG.packageId, "style");
	cfg.transparency = game.settings.get(CFG.packageId, "transparency");
	cfg.autoBleed = game.settings.get(CFG.packageId, "autoBleed");
	cfg.autoDefeat = game.settings.get(CFG.packageId, "autoDefeat");
	cfg.autoStabilize = game.settings.get(CFG.packageId, "autoStabilize");
	cfg.stabilizeCard = game.settings.get(CFG.packageId, "stabilizeCard");
	cfg.debug = game.settings.get(CFG.packageId, "debug");

	cfg.ignoreRE = compileIgnorePatterns(cfg.ignore);

	return cfg;
}
