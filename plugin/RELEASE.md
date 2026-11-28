# Release notes

See the repository root [RELEASE.md](https://github.com/light-cheng/DSH-Slate/blob/main/RELEASE.md) for the complete bilingual changelog, or read below.

## Publishing

Creating a GitHub release in `light-cheng/DSH-Slate` publishes `plugin/` (`@lightcheng/dsh-slate`) to npm automatically via `.github/workflows/release.yml` (npm OIDC trusted publishing, no npm token). Tag the release `vX.Y.Z`, matching `version` in `package.json`.

## v0.2.0 — Session status across projects *(not released yet: local commits only, waiting for the owner's own test and go-ahead)*

A rewrite: Slate now watches sessions from the host side and makes no model calls.

- **Removed:** the `project_progress_report` / `project_progress_get` tools, the system-prompt section, the task / check / issue board and Quick Init.
- **Projects tab:** *This project* (goal, sessions that need you, other sessions) and *All* (Needs you / Running / Recently done); two-line rows; details with checks, full output, changed files, to-dos and folds; **Fix in new session** and **Send to this session…**.
- **Updates:** host events within a second for this process; every session on the machine (other processes, `dsh headless`, cold logs) reconciled every 60 s by default while a window is visible.
- **Status bar** next to the composer and a **settings page** under Plugins → Slate (hot-applied).
- **DSH-Strata / DSH-Mem0:** optional; Strata context use from 65% on other sessions' rows, fold topics in details, project names matching the Mem0 chip.
- **Upgrade from 0.1.2:** goals and acceptance criteria migrate once per project; old files stay unchanged and can be copied as Markdown from the settings page.

## v0.1.2 — `ops_bash` Evidence Verification & Windows Command Matching

- **Verify `dsh-ops` shell executions (`ops_bash`)**: extended `evidence.js` to match `ops_bash` (`ops_pwsh`, `ops_shell`, `powershell`, `cmd`) and `script_path` invocations rather than dropping `dsh-ops` tool calls as unexecuted.
- **Strict `dsh-ops` failure/background markers & Windows matching**: detect `[cancelled]`, `[signal: ...]`, `[error: ...]`, `[CODE; effects: ...; retry: ...]`, `[POLICY_DENIED: ...]`, and promoted background jobs (`[still running after ...ms; moved to background job ...]`), plus normalized quote/slash command matching for Windows paths (`icacls`).

## v0.1.1 — Missing-Session Guard, Task Deletion & Windows Fixes

- **Missing / archived session navigation guard**: checks live `useSessions` and `archivedSessionIds` before opening sessions, falls back to another surviving live session on multi-session tasks, prevents bouncing back to the DSH Home screen when a session is gone, and marks unavailable entries inline (`会话已删除` / `会话已归档`).
- **Inline two-step task deletion**: added `deleteTask` RPC and `删除任务` → `确认删除` / `取消` UI to remove obsolete or orphaned tasks and their bound checks while preserving workspace issues.
- **Windows workspace & queue fixes**: fixed `\` path parsing in header display names, Windows drive-letter casing matching in Quick Init / client workspace snapshots, auto-clearing transient `Failed to fetch` polling notices, and `store.mutate` rejection cleanup without `unhandledRejection`.

## v0.1.0 — Initial Release Candidate

- **Workspace-isolated project store**: per-workspace persistent state under `${DSH_HOME}/storages/dsh-slate/projects/` protected by in-process queues, `O_EXCL` cross-process locks, and atomic writes.
- **Authoritative identity & shell evidence verification (`project_progress_report`)**: binds real `sessionId` and `cwd` from `exec.agent`, verifies `passed` checks against actual `exitCode === 0` shell runs, clears stale `todo` placeholders and superseded `failed` checks across sessions, reuses the unverified session task on same-session TDD renames, and drops priority alerts for user-verified tasks while preserving honest historical records.
- **Automatic reporting & compact guidance (`systemPrompt.section`)**: keeps project reporting guidance active in coding/testing sessions without spamming read-only turns.
- **Zero-token bootstrap hints & Quick Init**: displays Git state and an expandable full-width vertical list of real sidebar sessions (excluding archived, blank, deleted, and subagent sessions) with 0 model tokens, plus bounded one-click **Quick Init** via `typertGateway`.
- **Manual overrides & native monochrome DSH sidebar**: protects manual edits with **Restore session sync**, supports click-through cross-session navigation, preserves dragged rightbar widths, ships paired light/dark mineral slate icons, and provides localized en/zh plugin-manager pages.
