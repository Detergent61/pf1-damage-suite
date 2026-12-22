import { CFG } from "./config.mjs";
import { RegenConfig } from "./data/regen-config.mjs";
import { IgnorePatternConfig } from "./ignore-pattern-config.mjs";

const migrateSettings = async () => {
	const s = game.settings.get(CFG.packageId, "config");
	if (s.migrated == 0) {
		game.settings.set(CFG.packageId, "chatcard", s.chatcard);
		game.settings.set(CFG.packageId, "transparency", s.transparency);
		game.settings.set(CFG.packageId, "autoBleed", s.autoBleed);
		game.settings.set(CFG.packageId, "autoDefeat", s.autoDefeat);
		game.settings.set(CFG.packageId, "autoStabilize", s.autoStabilize);
		game.settings.set(CFG.packageId, "stabilizeCard", s.stabilizeCard);

		const ms = s.toObject();
		ms.migrated = 1;
		game.settings.set(CFG.packageId, "config", ms);
		ui.notifications.info("Health Over Time Configuration Migrated");
	}
	else {
		console.log("Health Over Time Configuration already migrated");
	}
};

Hooks.once("init", () => {
	game.settings.register(CFG.packageId, "config", {
		scope: "world",
		type: RegenConfig,
		config: false,
		default: new RegenConfig(),
	});

	game.settings.register(CFG.packageId, "chatcard", {
		name: "HealthOverTime.Config.ChatCardLabel",
		hint: "HealthOverTime.Config.ChatCardHint",
		type: Boolean,
		default: true,
		scope: "world",
		config: true,
	});

	game.settings.register(CFG.packageId, "style", {
		name: "HealthOverTime.Config.ChatCardStyleLabel",
		hint: "HealthOverTime.Config.ChatCardStyleHint",
		type: String,
		default: "full",
		choices: {
			full: "HealthOverTime.Config.ChatCardStyleFull",
			delta: "HealthOverTime.Config.ChatCardStyleDelta",
			explicit: "HealthOverTime.Config.ChatCardStyleExplicit",
		},
		scope: "world",
		config: true,
		requiresReload: true,
	});

	game.settings.register(CFG.packageId, "transparency", {
		name: "HealthOverTime.Config.TransparencyLabel",
		hint: "HealthOverTime.Config.TransparencyHint",
		type: Boolean,
		default: false,
		scope: "world",
		config: true,
	});

	game.settings.register(CFG.packageId, "autoBleed", {
		name: "HealthOverTime.Config.AutoBleedLabel",
		hint: "HealthOverTime.Config.AutoBleedHint",
		type: Boolean,
		default: true,
		scope: "world",
		config: true,
	});

	game.settings.register(CFG.packageId, "autoDefeat", {
		name: "HealthOverTime.Config.AutoDefeatLabel",
		hint: "HealthOverTime.Config.AutoDefeatHint",
		type: Boolean,
		default: false,
		scope: "world",
		config: true,
	});

	game.settings.register(CFG.packageId, "autoStabilize", {
		name: "HealthOverTime.Config.AutoStabilizeLabel",
		hint: "HealthOverTime.Config.AutoStabilizeHint",
		type: Boolean,
		default: true,
		scope: "world",
		config: true,
	});

	game.settings.register(CFG.packageId, "stabilizeCard", {
		name: "HealthOverTime.Config.StabilizeCardLabel",
		hint: "HealthOverTime.Config.StabilizeCardHint",
		type: Boolean,
		default: true,
		scope: "world",
		config: true,
	});

	game.settings.registerMenu(CFG.packageId, "config", {
		id: "pf1-health-over-time-config",
		label: "HealthOverTime.Config.IgnorePatternButton",
		name: "HealthOverTime.Config.IgnorePatternTitle",
		hint: "HealthOverTime.Config.IgnorePatternHint",
		scope: "world",
		icon: "fa-solid fa-tint",
		type: IgnorePatternConfig,
		config: true,
		restricted: true,
	});

	game.settings.register(CFG.packageId, "debug", {
		name: "HealthOverTime.Config.DebugLabel",
		hint: "HealthOverTime.Config.DebugHint",
		type: Boolean,
		default: false,
		scope: "world",
		config: true,
	});

	game.settings.register(CFG.packageId, "migration", {
		type: String,
		default: "0.6.0",
		scope: "world",
		config: false,
	});
});

Hooks.once("ready", () => {
	if (game.user.activeGM?.isSelf)
		migrateSettings();
});
