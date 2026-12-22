import { CFG } from "./config.mjs";
import * as chat from "./chat.mjs";
import { exposeSuiteApi } from "../../scripts/shared/module-ids.js";

import "./item-config-ui.mjs";
import { onCombatUpdate } from "./update-combat.mjs";
import "./modules/_init.mjs";
import "./settings.mjs";
import * as migration from "./migration/_module.mjs";

// TODO: Staggered condition at effective 0 HP.
// TODO: Unstagger at effective >0 HP.

CFG.cardTemplate = `modules/${CFG.packageId}/template/chatcard.hbs`;
CFG.stabilizationTemplate = `modules/${CFG.packageId}/template/stabilization.hbs`;

Hooks.on("renderChatMessageHTML", chat.compactMessage);
Hooks.on("updateCombat", onCombatUpdate);

Hooks.once("ready", () => {
	exposeSuiteApi("healthOverTime", {
		featureId: CFG.id,
		migration: {
			item: migration.migrateItem,
			actor: migration.migrateActor,
			world: migration.migrateWorld,
		},
		debug: {
			time: false,
		},
	});
});
