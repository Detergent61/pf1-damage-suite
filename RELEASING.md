# Publishing Foundry releases

Foundry checks a stable channel manifest and downloads the ZIP named in that manifest. The ZIP's own `module.json` must contain the same version and update links. Older GitHub-generated source archives are not necessarily installable module packages.

## Update channels

- PF1 v12: `https://raw.githubusercontent.com/Detergent61/pf1-damage-suite/main/pf1-v12/module.json`
- PF1 v11: `https://raw.githubusercontent.com/Detergent61/pf1-damage-suite/main/module.json`

Each channel is independent. Keep the PF1 v11 and v12 compatibility ranges and manifests separate.

## Release checklist

1. Prepare the relevant version on a branch. Update `module.json` with the new `version`, retain the channel's stable `manifest` URL, and set `url` to this repository.
2. Set `download` to the exact versioned release ZIP URL, for example `https://github.com/Detergent61/pf1-damage-suite/releases/download/v<version>/pf1-damage-suite-<version>-pf1-v12-foundry.zip`. For a PF1 v11 release use `pf1-v11` in the ZIP name instead. Keep the existing author and contributor credits.
3. Build the module ZIP from that version's source using the repository's build process, and name it to match `download`. Confirm the ZIP's `module.json` includes the same version, compatibility, `manifest` and `download` fields. Do not substitute GitHub's automatically generated source-code ZIP for the module package.
4. Create the GitHub release for `v<version>`, and attach both the ZIP and a copy of that version's manifest named `module.json`.
5. After both assets are available, merge the branch or update the appropriate channel manifest on `main`. Foundry will then detect the new version from that channel. Updating a manifest before uploading its ZIP can temporarily leave the update unavailable.

If an existing installation was made from an older ZIP that has no `manifest` field, install the update-ready package once using the appropriate manifest URL. Later updates can use Foundry's normal update check.
