# Marketplace Handoff

This document is the release & DSH Marketplace submission checklist for **DSH-Slate**.

## Package

- npm package name: `@lightcheng/dsh-slate` (<https://www.npmjs.com/package/@lightcheng/dsh-slate>)
- Publishable root: `plugin/` (`private: false`)
- Latest published version: `0.2.7` (see `plugin/package.json`)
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
   - `.github/workflows/release.yml` verifies `TAG#v == version`, runs `npm run verify` inside `plugin/`, and executes `npm publish --access public --tag latest` with automatic provenance via OIDC (`v0.1.0`–`v0.2.6` already published; `v0.2.7` pending release).

## awesome-dsh-plugin Submission

The entry `data/plugins/light-cheng__DSH-Slate--plugin.yml` was added in [awesome-dsh-plugin/awesome-dsh-plugin#17699](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/17699) (0.1.x). The update [awesome-dsh-plugin/awesome-dsh-plugin#21162](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21162) is still open, so the entry merged upstream still carries the 0.1.x description and the name `light-cheng/DSH-Slate#plugin`. Recommended entry text updated for `0.2.5` (still matches `0.2.7`):

```yaml
url: https://github.com/light-cheng/DSH-Slate/tree/main/plugin
name: light-cheng/DSH-Slate
category: workflow
description:
  en: "Session work status for DeepSeek Harness, grouped by project: what needs you, what is running, what just finished, and the progress checklist. Adapts automatically to general-task and code projects, with zero tokens when nothing is wrong. Sends short reminders for problems like missed tests, failed checks, or repeated retries, with Fix in this session, Got it, and one-click This is wrong quick rules backed by declarative project rules. Includes optional out-of-session rule learning (off by default, 0 tokens when off) and works with DSH-Strata and DSH-Mem0 (including mem0Recall v1)."
  zh: "为 DeepSeek Harness 提供按项目归并的会话工作状态：哪些需要你、哪些在运行、哪些刚完成，以及项目的进度清单。自动区分通用任务与代码开发项目，没有问题时 0 Token；出现没跑测试、测试未通过或反复重试时发一条短提醒，支持「在原会话修复」「知道了」以及基于声明式规则的「这条不对」一键快捷规则。内置可选的会话外规则学习（默认关闭，关闭时 0 Token），可与 DSH-Strata、DSH-Mem0（含 mem0Recall v1）联动。"
icon: https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/icon.png
```

Notes verified against `dshmarket` and `awesome-dsh-plugin`:
- Using `/tree/main/plugin` in `url` sets `subpath = "plugin"` (filename slug `light-cheng__DSH-Slate--plugin.yml`) so `dshmarket` resolves `plugin/package.json`, `plugin/screenshots.json`, and `repository.directory = "plugin"`.
- `screenshots.json` is kept in sync at both repository root (`plugin/assets/screenshots/...`) and `plugin/screenshots.json` (`assets/screenshots/...`) with 6 PNGs (`<= MAX_SCREENSHOTS = 6`), all from the English UI: the board in light and dark, the project-mode switcher + rules drawer + **This is wrong** quick rules, the status-bar icon states, the reminder level bar, and the opt-in **Rule learning** settings card (off by default, 0 tokens). The set was refreshed for 0.2.5 from neutral test fixtures. The README shows 12 screenshots per language (the English README only `-en-` shots, the Chinese README only `-zh-` shots, same scenes in the same order); `npm run verify` checks this.
- Because npm publishing ships `@lightcheng/dsh-slate`, users can install directly via `dsh plugin --profile desktop add @lightcheng/dsh-slate` or from DSH Plugin Marketplace.
