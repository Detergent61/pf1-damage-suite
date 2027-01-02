# PF1 Damage Suite

Adds damage and healing formulas based on a target’s maximum, current, or missing hit points. Percentages are resolved for each target and displayed on the damage card, with a clickable formula breakdown.

---

## Requirements

- Pathfinder 1e 12.1 or later in v12 (verified with 12.2) on Foundry VTT 14 for the current release.
- [libWrapper](https://github.com/ruipin/fvtt-lib-wrapper).
- The PF1 v11 release also requires Nevela’s Automation Suite.

---

## Percentage Hit Point Damage

Adds damage and healing formulas based on a target’s maximum, current, or missing hit points. Percentages are resolved for each target and displayed on the damage card, with a clickable formula breakdown.

---

## Percentage Health Modifiers

Applies configured attacker, defender, and item modifiers to damage and healing. The damage dialog provides per-target controls for attacker and defender increases and decreases.

---

## Health Over Time

Processes periodic damage, fast healing, and regeneration through the PF1 damage workflow. It retains the predecessor’s saved flags and supports damage recording.

---

## Damage Recorder

Records applied damage for use in roll data and related automation. The suite preserves the original feature namespaces so existing actor and item configuration remains readable.

---

> The following usage reference describes the PF1 v12 release. For PF1 v11, see the [earlier documentation](docs/previous-readme.md).

## Percentage HP Formula Reference

Put a percentage HP term in a PF1 damage or healing formula as `NUMBER%hp.TYPE` or `(EXPRESSION)%hp.TYPE`. The percentage is calculated for each target when the effect is applied. The parenthesized expression supplies the **percentage**, and its actor roll-data references are evaluated against that target.

| Term | HP amount used as the base |
| --- | --- |
| `10%hp.max` | Maximum HP |
| `10%hp.value` | Current HP |
| `10%hp.missing` | Missing HP |
| `10%hp.offset` | Missing HP; legacy alias for `missing` |
| `10%hp.temp` | Temporary HP |
| `10%hp.nonlethal` | Accumulated nonlethal damage |

For an actor with 100 maximum HP and 60 current HP, the first three terms above resolve to 10, 6 and 4 HP respectively, before defenses and other modifiers. You can combine a term with ordinary damage, such as `10 + 10%hp.max`, or calculate the percentage itself, such as `(5 + @attributes.hd.total)%hp.missing`. Parentheses are required around an expression before `%hp.TYPE`.

`(@attributes.hp.max)%hp.max` is also valid: the target's maximum HP becomes the percentage, applied to that same maximum HP. For a target with 100 maximum HP, that is 100% of 100, or 100 before defenses. It does **not** mean a flat amount equal to maximum HP for every possible maximum; at 200 maximum HP it represents 200% of 200.

Positive percentage results have a minimum of 1 before scaling and defenses. Percentage terms are resolved separately for each target; the chat roll uses a placeholder for each term until damage is applied. A formula such as `10%hp.max + 10%hp.value` shows a separate button for each term on new chat cards. Click a percentage button to view its breakdown. Each percentage term rounds down individually, with a minimum of 1 for a positive result, and retains its damage type. When you select exactly one token, the GM or its owner sees the target-specific damage preview and rounded percentage contributions on new cards. Critical rows show additional rolls; the critical total includes normal damage and uses the full multiplier before rounding each percentage term. Totals are calculated before defenses and modifiers; clearing the selection or selecting several tokens restores the standard labels. Critical buttons on older cards also resolve when the saved roll indices identify them; an ambiguous card keeps its percentage labels.

### Modifiers and recording

Configure percentage health modifiers on items and active buffs. Incoming and outgoing damage, healing, and temporary HP modifiers use percentage-point formulas; positive values increase the amount and negative values decrease it. Actor-wide item modifiers require buffs to be active and equipment to be equipped; item-specific modifiers apply when that item causes the effect. Damage modifiers apply after defenses in item, outgoing, then incoming order; healing and temporary HP follow the same order when source context is available. In Apply Damage, the attacker and defender increase/decrease controls can be switched separately for each target. Item-specific modifiers remain independent.

Enable Damage Recorder on an item to record incoming or outgoing damage, configure filters and reset conditions, and use the recorded values in formulas. The displayed roll-data paths include `@damage.record.<item tag>` for incoming damage and `@damage.record.outgoing.<item tag>` for outgoing damage. Replace `<item tag>` with the item's actual roll-data tag. Incoming records can filter sources; outgoing records can filter target actors and the items or actions that caused the damage. Reset options include turn start, turn end, after damage over time, rest and a matching action, as well as manual reset or never resetting.

Health Over Time provides item formulas for damage over time, bleed, regeneration and fast healing, with damage types for damage and bleed. Its settings include chat-card visibility and style, automatic dying bleed, stabilization and defeated markers, equipment inclusion, and ignore patterns for regeneration or fast healing. Damage is processed before regeneration and fast healing. PF1 applies its normal damage defenses; direct HP edits by other modules can bypass the suite's damage hooks. The [PF1 v12 guide](pf1-v12/README.md) covers healing, temporary HP and the application order in more detail.

---

## Installation

- **PF1 v12:** version 0.2.12, source in [`pf1-v12/`](pf1-v12/).
- **PF1 v11:** version 0.1.0, source in the repository root.

To install through Foundry, open **Add-on Modules → Install Module** and paste the appropriate manifest URL:

- **PF1 v12 / Foundry 14:** `https://raw.githubusercontent.com/Detergent61/pf1-damage-suite/main/pf1-v12/module.json`
- **PF1 v11:** `https://raw.githubusercontent.com/Detergent61/pf1-damage-suite/main/module.json`

Enable the module and its required dependencies in the world. Foundry uses this manifest to check the corresponding release line for updates. Install only the distribution matching your PF1 and Foundry versions; the two lines use the same module ID. When moving to the other PF1 release line, install using its manifest URL.

Existing copies installed from an older ZIP may not have update metadata. To enable updates, install the appropriate manifest or replace the module once with the matching `-foundry.zip` from [Releases](../../releases). For manual installation, shut down Foundry and ensure the extracted files are in `Data/modules/pf1-damage-suite/` with `module.json` directly inside that folder.

For maintainers, see [Publishing Foundry releases](RELEASING.md) for the steps required when publishing a new version.

---

## Usage

Configure the suite’s features on actor and item sheets. Disable the four standalone predecessor modules when using the suite to avoid duplicate automation. See the [PF1 v12 guide](pf1-v12/README.md) for formulas, modifiers, and workflow details.

---

## License

The Health Over Time-derived component retains its original [MIT license](LICENSES/health-over-time-MIT.txt). No project-wide license is specified for the remaining suite code.

---

## Credits

Combines **PF1 Percentage Hit Point Damage**, **PF1 Percentage Health Modifiers**, **PF1 Health Over Time**, and **PF1 Damage Recorder**. The Health Over Time component derives from [Mana (MKAh)’s Health Over Time](https://gitlab.com/koboldworks/pf1/health-over-time); its original license and copyright notice are preserved.
