# Marketplace Handoff

Package metadata for DSH Marketplace & npm publishing:

- npm package name: `@lightcheng/dsh-slate` (<https://www.npmjs.com/package/@lightcheng/dsh-slate>)
- Version: see [package.json](https://github.com/light-cheng/DSH-Slate/blob/main/plugin/package.json) (latest release `0.2.4`)
- Marketplace submission PR: <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21162> (entry `light-cheng/DSH-Slate`; still open as of 2026-12-06, last updated for 0.2.2, and its description also fits 0.2.4)
- `private: false`, `license: "MIT"`, `publishConfig.access: "public"`
- `dsh.bundle.patch`: `./cordis.patch.yml` (`name: '@lightcheng/dsh-slate'`)
- `icon`: `./icon.png` (S1 scale-track icon, rendered from `./icon.svg`; dark & light variants in `./assets/`)
- `screenshots.json`: 6 PNG screenshots under `assets/screenshots/` (captured on 0.2.2 from test fixtures and unchanged in 0.2.3, whose only UI addition, **View output** in an expanded reminder, is not in the shots, and 0.2.4 changes no UI; English UI: the board in light and dark, the Slate reminders log, the come-back summary, the status-bar icon states and the reminder level bar on the settings page)

## Recent versions

- **0.2.4:** A test that passed is now recorded as passed when npm notices or DSH's notes follow the exit code the model printed, so the session no longer stays at “Test failed again”.
- **0.2.3:** Host temp-file paths are hidden everywhere Slate shows or sends them. **View output** works from the Slate reminder log and for earlier turns, also after DSH restarts.
- **0.2.2:** Slate reminds the model about failed checks in the same turn and asks you to step in if the failure stays unresolved. Use **Fix in this session** to follow up from the board.
- **0.2.1:** **Got it** for open reminders, a clearer reminder log, plainer names, and waiting reminders restored after DSH restarts.

See the repository root [MARKETPLACE.md](https://github.com/light-cheng/DSH-Slate/blob/main/MARKETPLACE.md) for the OIDC Trusted Publishing setup and `awesome-dsh-plugin` submission manifest (`light-cheng__DSH-Slate--plugin.yml`).
