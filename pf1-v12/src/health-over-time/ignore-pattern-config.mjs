import { CFG } from "./config.mjs";
import { getSettings } from "./utility.mjs";
import { RegenConfig } from "./data/regen-config.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class IgnorePatternConfig extends HandlebarsApplicationMixin(ApplicationV2) {
	regen = getSettings();

	static PARTS = {
		form: {
			template: `modules/${CFG.packageId}/template/ignore-pattern-config.hbs`,
		},
		footer: {
			template: "templates/generic/form-footer.hbs",
		},
	};

	static DEFAULT_OPTIONS = {
		id: "pf1-regen-config",
		classes: ["pf1-regen-config"],
		tag: "form",
		window: {
			title: "HealthOverTime.Config.IgnorePatternTitle",
			icon: "fa-solid fa-filter-circle-xmark",
		},
		position: {
			width: 420,
			height: "auto",
		},
		form: {
			handler: this._onSubmit,
			closeOnSubmit: false,
			submitOnChange: true,
			submitOnClose: false,
		},
		actions: {
			save: this._onSave,
			reset: this._onReset,
			addPattern: this.addPattern,
			delPattern: this.delPattern,
		},
	};

	_preparePartContext(partId, context, options) {
		switch (partId) {
			case "form": {
				const regen = this.regen;

				if (regen.ignore.length === 0 || regen.ignore.at(-1)?.length > 0)
					regen.ignore.push("");

				return {
					regen,
				};
			}
			case "footer":
				return {
					buttons: [
						{
							action: "save",
							type: "submit",
							label: game.i18n.localize("SETTINGS.Save"),
							icon: "fa-solid fa-save fa-fw",
							default: true,
						},
						{
							action: "reset",
							type: "reset",
							icon: "fa-solid fa-sync fa-fw",
							label: "SETTINGS.Reset",
						},
					],
				};
		}

		return context;
	}

	refresh() {
		this.render({ parts: ["form"] });
	}

	/**
	 * @this {IgnorePatternConfig}
	 * @param {*} event
	 */
	static _onReset(event) {
		this.regen = new RegenConfig();

		ui.notifications.warn("HealthOverTime.Config.ResetFinalize", { localize: true, console: false });

		this.refresh();
	}

	/**
	 * @this {IgnorePatternConfig}
	 * @param {*} event
	 */
	static async _onSave(event) {
		// await this.submit({ preventClose: true, preventRender: true }); // submit pending changes

		let errors = 0;
		const saveData = this.regen.toObject();
		saveData.ignore = saveData.ignore
			.map(f => f.trim()) // trim
			.filter(f => f.length); // remove empty

		// Basic RE testing
		saveData.ignore.forEach(il => {
			try {
				"test".match(il);
			}
			catch (err) {
				console.error(CFG.label, "| Bad ignore pattern:", il, "\n", err);
				ui.notifications.error("Bad ignore pattern: " + il, { permanent: true, console: false });
				errors++;
			}
		});

		if (errors <= 0) {
			game.settings.set(CFG.packageId, "config", saveData);

			this.close();
		}
	}

	/**
	 * @this {IgnorePatternConfig}
	 * @param {*} event
	 * @param {HTMLFormElement} form
	 * @param {object} formData
	 */
	static _onSubmit(event, form, formData) {
		formData = foundry.utils.expandObject(formData.object);

		Object.entries(formData.ignore)
			.forEach(([idx, value]) => {
				if (value.length == 0) delete formData.ignore[idx];
			});

		this.regen = new RegenConfig(formData);

		this.refresh();
	}

	/**
	 * @this {IgnorePatternConfig}
	 * @param {PointerEvent} event
	 * @param {HTMLElement} button
	 */
	static delPattern(event, button) {
		const idx = parseInt(button.dataset.index);
		this.regen.ignore.splice(idx, 1);

		this.refresh();
	}

	/**
	 * @this {IgnorePatternConfig}
	 * @param {PointerEvent} event
	 * @param {HTMLElement} button
	 */
	static addPattern(event, button) {
		console.log(...arguments);

		/*
		if (this.regen.ignore.length == 0 || this.regen.ignore.at(-1).length > 0) {
			this.regen.ignore.push("");
		}
		else {
			ui.notifications.warn("Not adding more empty patterns.");
		}
		*/

		this.refresh();
	}
}
