# PF1 Damage Suite 0.2.13

This distribution targets Foundry VTT 14.370 or later in v14 and Pathfinder 1e 12.1 or later in v12. It requires libWrapper. The v11 release stays in the project root with its original distribution.

Version 0.2.7 matched the outline, alignment and text of percentage buttons to regular damage rolls. Click a percentage to see the breakdown in PF1's standard roll view. Click again or press Escape to close it. Opening the breakdown leaves the roll and the target's HP unchanged.

## Installation

1. Back up your world and test on a copy first. Shut down Foundry before replacing module files.
2. Move any existing `pf1-damage-suite` directory out of the Foundry modules directory. Both releases use the same module ID.
3. Extract this ZIP into `Data/modules`. Check that `Data/modules/pf1-damage-suite/module.json` exists.
4. Enable libWrapper and PF1 Damage Suite. Leave the four standalone predecessor modules disabled. The suite works with Nevela's Automation Suite (NAS) absent. Disable overlapping third-party damage automation for the initial test.

The four features still read the original flag scopes `pf1-php`, `pf1-phm`, `pf1-health-over-time` and `pf1-damage-recorder`. No automatic bulk conversion runs when the module starts. The suite still exposes its feature APIs through `game.modules.get("pf1-damage-suite").api`.

## What changed

- Selecting one token previews percentage HP damage against that token on the chat card, including normal and critical totals. The preview is available to the GM or the actor's owner and refreshes when relevant actor data changes. Clearing the selection or selecting multiple tokens restores the percentage labels and original totals.
- Preview totals combine ordinary damage and percentage terms before defenses, ratios and health modifiers. Each percentage term is rounded down individually, with a minimum of 1 for a positive result, in both the preview and damage application. Critical rows show additional rolls; the critical total includes normal damage and uses the full multiplier before rounding each percentage term. Click a button for its percentage breakdown. For older chat cards, critical buttons also resolve when saved roll indices identify them; ambiguous cards retain their percentage labels.
- Percentage HP formulas such as `10%hp.max`, `5%hp.value` and `(5+@attributes.hd.total)%hp.missing` resolve separately for each target. Without a selected-token preview, each percentage term contributes a placeholder of 1 to the chat total. For `10+10%hp.max`, the header shows 11 and the detailed rows show 10 and 10% Maximum Hit Points. Against a target with 200 maximum HP, this gives 30 before defenses. The one-point minimum for a positive percentage applies before scaling and defenses.
- Percentage buttons use the standard roll outline. Enabling Little Helper's **Inline Roll Grading** gives them the same blue outline as a flat damage roll, including on cards with only percentage damage.
- With **Meld Damage & Type** off, square percentage buttons align to the right and use the regular damage font. With melding on, buttons stay rounded and bold beside the damage type. Both melded critical columns stay equal even with card restyling off.
- On action sheets, Little Helper's resolved formula shows the percentage a damage formula uses, such as `10%` or `1d6+4+10%`, in place of the placeholder and its syntax warning. Hover over it for the hit point source. Other formula fields do not support percentage HP damage and keep the warning.
- The expanded roll shows one row per HP term, such as **Maximum Hit Points +10%**. Little Helper's **Inline Roll Formula** setting controls whether the source formula appears above those rows.
- When one damage formula contains multiple percentage HP terms, each term has its own button on new chat cards, including critical rolls. The terms retain their shared damage type and round individually.
- New cards retain scaling expressions such as `(5+@attributes.hd.total)%hp.max`. Older cards show the percentage or label saved with the message. The same formatting applies during chat history loading and on new rolls.
- Unlinked attackers record outgoing damage on their own token. Source filters can still reference the base actor. Unconfigured items skip modifier and recorder setup, and skipped dialogs prepare a multi-target attack once.
- Each target in Apply Damage has controls for the applicable Attacker Increase, Attacker Decrease, Defender Increase and Defender Decrease percentages. Each button combines active actor modifiers of the same direction and starts enabled. Switching one off changes only that target in the current dialog. Item-specific modifiers remain independent. Skipping the dialog keeps all actor modifiers active.
- The suite uses PF1's Apply Damage calculation for typed attacks, skipped dialogs and each periodic damage source. It applies the selected ratio and manual bonus once. The attack item's damage modifier, outgoing modifier and incoming modifier apply to the amount remaining after PF1 defenses.
- Healing supports item, outgoing and incoming modifiers plus maimed, haemorrhaged and decaying. Positive `actor.addTempHP` grants accept optional `sourceActor` and `sourceItem` context. Absolute edits and spending temporary HP bypass grant modifiers.
- Health Over Time processes damage sources separately, then regeneration and fast healing. It batches normal HP changes by actor and round. Wounds and Vigor uses the system's document methods. Damage Recorder counts applied losses even if the same turn also heals the actor.
- Configure suite features from the item sheet. Changes preserve unrelated PF1 boolean flags. The legacy bleed and current damage-over-time flags can coexist without ticking the same item twice.

## Checking a pause after Apply

In PF1 Damage Suite on the affected client, turn on **Enable debug logging** and open the console. Look for **PF1 Damage Suite | Apply** after a hit or heal. Compare the same action against a linked and an unlinked token.

- `actorApplyMs` measures elapsed time inside the wrapped PF1 actor call, including the HP update, server wait and other modules that run during the call.
- `suiteRollDataCalls` and `suiteRollDataMsWithinApply` count and time the suite's recorder roll-data hook on that actor during the call. This time is included in `actorApplyMs`.
- `recorderAfterApplyMs` measures the suite's recorder work after PF1 returns. The timings exclude subsequent canvas drawing.

Turn off debug logging after testing.

## Compatibility notes

PF1 decides which defenses apply. In 12.1 a resistance listed against miscellaneous force damage and a free-text Bleed vulnerability did not automatically modify the test hit. Use registered types and check the dialog when relying on custom defenses. NAS-specific absorption pools, grouped hits and temporary HP pool automation are outside this distribution. Other modules that set HP directly bypass the action and damage hooks.

This version uses PF1's internal Apply Damage methods, checked against PF1 12.2. Rerun the integration checks after a system update. In a test world check the item picker, percentage chat labels, full and half buttons, modifier previews, linked effects, player-owned turns and recorder synchronization between a GM and a player.

## Development

From the source directory `pf1-v12` with Node 24 and PowerShell, run the following commands.

```powershell
node tests/run.mjs
node tests/native.test.mjs
.\build-dist.ps1
```

The native checks load the local PF1 source map and exercise the system's damage application and roll methods with simulated Foundry services. The default location is `%LOCALAPPDATA%/FoundryVTT/Data/systems/pf1`. Set `PF1_V12_SYSTEM` to your trusted system directory for a different installation. The build writes the installable ZIP and manifest to `dist/pf1-v12`. The package excludes developer tests, system sources and LevelDB lock and diagnostic files.
