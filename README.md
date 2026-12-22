# PF1 Damage Suite

## Project versions

| System | Source | Version |
| --- | --- | --- |
| PF1 v11 | repository root | 0.1.0 |
| PF1 v12 | `pf1-v12/` | 0.2.0-alpha.10 |

The versioned distributions are in `dist/`. Pre-release versions are marked `alpha`.


PF1 Damage Suite combines these PF1 v11 / Foundry v13 damage automation modules into one installable module:

- `pf1-php`
- `pf1-phm`
- `pf1-health-over-time`
- `pf1-damage-recorder`

The suite module id is `pf1-damage-suite`.

## Namespace Notes

The copied features still use their legacy flag scopes for saved actor, item, and chat data:

- `flags.pf1-php.*`
- `flags.pf1-phm.*`
- `flags.pf1-health-over-time.*`
- `flags.pf1-damage-recorder.*`

That is intentional so existing configured items and actors remain readable when the standalone modules are disabled and this suite is enabled. Package-level operations such as settings, template URLs, sockets, libWrapper registrations, and public APIs use `pf1-damage-suite`.

Feature APIs are exposed under:

```js
game.modules.get("pf1-damage-suite").api.php
game.modules.get("pf1-damage-suite").api.phm
game.modules.get("pf1-damage-suite").api.healthOverTime
game.modules.get("pf1-damage-suite").api.damageRecorder
```

The original standalone projects are still useful as references, but they should not be enabled alongside the suite unless you are deliberately testing duplicate-hook behavior.
