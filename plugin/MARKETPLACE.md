# Marketplace Handoff

Package metadata for DSH Marketplace & npm publishing:

- npm package name: `@lightcheng/dsh-slate` (<https://www.npmjs.com/package/@lightcheng/dsh-slate>)
- Version: see [package.json](https://github.com/light-cheng/DSH-Slate/blob/main/plugin/package.json) (latest release `0.2.1`)
- Marketplace submission PR: <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21162> (entry `light-cheng/DSH-Slate`, describing 0.2.1)
- `private: false`, `license: "MIT"`, `publishConfig.access: "public"`
- `dsh.bundle.patch`: `./cordis.patch.yml` (`name: '@lightcheng/dsh-slate'`)
- `icon`: `./icon.png` (S1 scale-track icon, rendered from `./icon.svg`; dark & light variants in `./assets/`)
- `screenshots.json`: 6 PNG screenshots under `assets/screenshots/` (0.2.1, from test fixtures, English UI: the board in light and dark, the Slate reminders log, the come-back summary, the status-bar icon states and the reminder level bar on the settings page)

See the repository root [MARKETPLACE.md](https://github.com/light-cheng/DSH-Slate/blob/main/MARKETPLACE.md) for the OIDC Trusted Publishing setup and `awesome-dsh-plugin` submission manifest (`light-cheng__DSH-Slate--plugin.yml`).
