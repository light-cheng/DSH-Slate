# Marketplace Handoff

This document is the release & DSH Marketplace submission checklist for **DSH-Slate**.

## Package

- npm package name: `@lightcheng/dsh-slate` (<https://www.npmjs.com/package/@lightcheng/dsh-slate>)
- Publishable root: `plugin/` (`private: false`)
- Latest published version: `0.2.4` (see `plugin/package.json`)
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
   - Update `plugin/package.json` `version`, `RELEASE.md`, and `plugin/RELEASE.md`, and merge them into `main` through a release PR (no direct pushes to `main`).
   - Publish a GitHub Release tagged `vX.Y.Z` matching `plugin/package.json`'s `version`.
   - `.github/workflows/release.yml` verifies `TAG#v == version`, runs `npm run verify` inside `plugin/`, and executes `npm publish --access public --tag latest` with automatic provenance via OIDC (`v0.1.0`–`v0.2.4` already published).

## awesome-dsh-plugin Submission

The entry `data/plugins/light-cheng__DSH-Slate--plugin.yml` was added in [awesome-dsh-plugin/awesome-dsh-plugin#17699](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/17699) (0.1.x). The update [awesome-dsh-plugin/awesome-dsh-plugin#21162](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21162) is still open (checked 2026-12-06), so the entry merged upstream still carries the 0.1.x description and the name `light-cheng/DSH-Slate#plugin`. The PR was last updated for 0.2.2 (2026-12-05); 0.2.3 and 0.2.4 change nothing the description mentions, so the text below also fits 0.2.4. This is the entry as proposed in #21162:

```yaml
url: https://github.com/light-cheng/DSH-Slate/tree/main/plugin
name: light-cheng/DSH-Slate
category: workflow
description:
  en: "Session work status for DeepSeek Harness, grouped by project: what needs you, what is running, what just finished, and the progress checklist. Zero tokens when nothing is wrong. Slate sends short reminders for problems like missed tests or repeated retries. If a check fails, Slate reminds the model in the same turn and asks you to step in if it stays unresolved. Choose Fix in this session to send a follow-up there, or Got it to clear the issue. Four reminder levels, including off. Works with DSH-Strata and DSH-Mem0."
  zh: "为 DeepSeek Harness 提供按项目归并的会话工作状态：哪些需要你、哪些在运行、哪些刚完成，以及项目的进度清单。没有问题时 0 Token，遇到没跑测试或反复重试等问题时发一条短提醒。测试未通过时，Slate 会在当轮提醒模型，仍未解决才转给你。点「在原会话修复」可把修复请求发回该会话，点「知道了」可清除这条待处理事项。4 档提醒强度，可关闭。可与 DSH-Strata、DSH-Mem0 联动。"
icon: https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/icon.png
```

Notes verified against `dshmarket` and `awesome-dsh-plugin`:
- Using `/tree/main/plugin` in `url` sets `subpath = "plugin"` (filename slug `light-cheng__DSH-Slate--plugin.yml`) so `dshmarket` resolves `plugin/package.json`, `plugin/screenshots.json`, and `repository.directory = "plugin"`.
- `screenshots.json` is kept in sync at both repository root (`plugin/assets/screenshots/...`) and `plugin/screenshots.json` (`assets/screenshots/...`) with 6 PNGs (`<= MAX_SCREENSHOTS = 6`), all from the English UI: the board in light and dark, the reminder log, the come-back summary, the status-bar icon states and the reminder level bar. The set was captured on 0.2.2 with test fixtures; 0.2.3 only adds **View output** inside an expanded reminder's **Details**, which the shots show collapsed, and 0.2.4 changes no UI, so they still match 0.2.4. The README shows 9 screenshots per language (the English README only `-en-` shots, the Chinese README only `-zh-` shots, same scenes in the same order); `npm run verify` checks this.
- Because npm publishing ships `@lightcheng/dsh-slate`, users can install directly via `dsh plugin --profile desktop add @lightcheng/dsh-slate` or from DSH Plugin Marketplace.
