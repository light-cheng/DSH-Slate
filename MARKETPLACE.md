# Marketplace Handoff

This document is the release & DSH Marketplace submission checklist for **DSH-Slate**.

## Package

- npm package name: `@lightcheng/dsh-slate` (<https://www.npmjs.com/package/@lightcheng/dsh-slate>)
- Publishable root: `plugin/` (`private: false`)
- Latest published version: `0.2.1` (see `plugin/package.json`)
- License: `MIT` ([LICENSE](LICENSE))
- Keywords include `dsh-plugin`
- `dsh.bundle.patch` points to `./cordis.patch.yml` (`name: '@lightcheng/dsh-slate'`)

## Publishing Checklist (npm + GitHub Release — Live via OIDC)

1. **Public GitHub repository**: <https://github.com/light-cheng/DSH-Slate>
   - Topics: `dsh-plugin`, `dsh`, `deepseek`, `session-status`, `sidebar`; default branch `main`.
2. **npm Trusted Publisher (OIDC)** configured on [npmjs.com](https://www.npmjs.com/) for `@lightcheng/dsh-slate`:
   - **Organization / Owner**: `light-cheng`
   - **Repository**: `DSH-Slate`
   - **Workflow filename**: `release.yml`
   - **Environment**: *(empty)*
3. **Verify before tagging a new release**:
   ```sh
   cd plugin
   npm run verify
   npm pack --dry-run
   ```
4. **Push & publish GitHub Release**:
   - Update `plugin/package.json` `version`, `RELEASE.md`, and `plugin/RELEASE.md`, then push `main` to `origin`.
   - Publish a GitHub Release tagged `vX.Y.Z` matching `plugin/package.json`'s `version`.
   - `.github/workflows/release.yml` verifies `TAG#v == version`, runs `npm run verify` inside `plugin/`, and executes `npm publish --access public --tag latest` with automatic provenance via OIDC (`v0.1.0`–`v0.2.1` already published).

## awesome-dsh-plugin Submission

Submitted via [awesome-dsh-plugin/awesome-dsh-plugin#21162](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21162) (`data/plugins/light-cheng__DSH-Slate--plugin.yml`). The entry describes 0.2.1:

```yaml
url: https://github.com/light-cheng/DSH-Slate/tree/main/plugin
name: light-cheng/DSH-Slate
category: workflow
description:
  en: "Session work status for DeepSeek Harness, grouped by project: what needs you, what is running, what just finished, and the project's progress checklist. Zero tokens when nothing is wrong; when a working session hits a problem (such as No tests run; Not retested after changes; Retrying over and over; Same file, several sessions), one short reminder is appended to that session, an unanswered one is handed to you, and Got it stops further reminders about it. Four reminder levels, off with one switch. Works with DSH-Strata and DSH-Mem0."
  zh: "为 DeepSeek Harness 提供按项目归并的会话工作状态：哪些需要你、哪些在运行、哪些刚完成，以及项目的进度清单。没有问题时 0 Token；正在工作的会话出问题时（如没跑测试、改后没重测、反复重试、多个会话改同一文件），往该会话追加一条短提醒，没有回应就转给你，点「知道了」后不再提醒这个问题。4 档提醒强度，一处即可关闭。可与 DSH-Strata、DSH-Mem0 联动。"
icon: https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/icon.png
```

Notes verified against `dshmarket` and `awesome-dsh-plugin`:
- Using `/tree/main/plugin` in `url` sets `subpath = "plugin"` (filename slug `light-cheng__DSH-Slate--plugin.yml`) so `dshmarket` resolves `plugin/package.json`, `plugin/screenshots.json`, and `repository.directory = "plugin"`.
- `screenshots.json` is kept in sync at both repository root (`plugin/assets/screenshots/...`) and `plugin/screenshots.json` (`assets/screenshots/...`) with 6 PNGs (`<= MAX_SCREENSHOTS = 6`), all from the English UI: the board in light and dark, the reminder log, the come-back summary, the status-bar icon states and the reminder level bar. They are generated from test fixtures (no real paths or personal data). The README shows 9 screenshots per language (the English README only `-en-` shots, the Chinese README only `-zh-` shots, same scenes in the same order); `npm run verify` checks this.
- Because npm publishing ships `@lightcheng/dsh-slate`, users can install directly via `dsh plugin --profile desktop add @lightcheng/dsh-slate` or from DSH Plugin Marketplace.
