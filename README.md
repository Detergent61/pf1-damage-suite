# PF1 Damage Suite

Adds damage and healing formulas based on a target’s maximum, current, or missing hit points. Percentages are resolved for each target and displayed on the damage card, with a clickable formula breakdown.

---

## Requirements

- Pathfinder 1e 12.1 on Foundry VTT 14 for the current release.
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

## Installation

- **PF1 v12:** version 0.2.10, source in [`pf1-v12/`](pf1-v12/).
- **PF1 v11:** version 0.1.0, source in the repository root.

Download the appropriate ZIP from the repository’s [Releases](../../releases) page. Shut down Foundry and extract it. Place the extracted module folder in `Data/modules`; if the archive contains files at its root, place those files inside a `Data/modules/pf1-damage-suite` folder. Confirm that `Data/modules/pf1-damage-suite/module.json` exists. Enable the module and its required dependencies in the world. Install only the distribution matching your PF1 and Foundry versions; both release lines use the same module ID.

These repositories are private, so Foundry cannot use an unauthenticated GitHub release URL as an automatic installation or update manifest. Download the ZIP from GitHub when updating.

---

## Usage

Configure the suite’s features on actor and item sheets. Disable the four standalone predecessor modules when using the suite to avoid duplicate automation. See the [PF1 v12 guide](pf1-v12/README.md) for formulas, modifiers, and workflow details.

---

## License

The Health Over Time-derived component retains its original [MIT license](LICENSES/health-over-time-MIT.txt). No project-wide license is specified for the remaining suite code.

---

## Credits

Combines **PF1 Percentage Hit Point Damage**, **PF1 Percentage Health Modifiers**, **PF1 Health Over Time**, and **PF1 Damage Recorder**. The Health Over Time component derives from [Mana (MKAh)’s Health Over Time](https://gitlab.com/koboldworks/pf1/health-over-time); its original license and copyright notice are preserved.
