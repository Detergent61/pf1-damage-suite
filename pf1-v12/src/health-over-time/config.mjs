export const CFG = /** @type {const} */ ({
	label: '+- Health over Time',
	id: 'pf1-health-over-time',
	packageId: 'pf1-damage-suite',
	SETTINGS: {

	},
	FLAGS: {
		combatState: 'combatState',
		tick: 'tick',
		dot: 'dot',
		bleed: 'dot',
		regen: 'regen',
		fastHeal: 'fastHeal',
		dying: 'dying',
	},
	LEGACY_FLAGS: {
		bleed: 'bleed',
	},
	cardTemplate: undefined,
	stabilizationTemplate: undefined,
});
