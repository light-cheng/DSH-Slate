# Release notes

See the repository root [RELEASE.md](https://github.com/light-cheng/DSH-Slate/blob/main/RELEASE.md) for the complete bilingual changelog, or read below.

## Publishing

Creating a GitHub release in `light-cheng/DSH-Slate` publishes `plugin/` (`@lightcheng/dsh-slate`) to npm automatically via `.github/workflows/release.yml` (npm OIDC trusted publishing, no npm token). Tag the release `vX.Y.Z`, matching `version` in `package.json`.

## v0.2.0 — Workspace Delivery Cockpit *(locally committed; awaiting user acceptance prior to remote push, GitHub Release, and npm publish)*

- **KV-Cache friendly static prompt + `project_progress_get`**: replaced dynamic state injection in `systemPrompt.section` with a 100% static prompt guidance block (zero prompt-cache prefix invalidation) paired with an on-demand `project_progress_get` tool returning authoritative `taskId`s, acceptance criteria, failing/todo checks, and open issues; all tool schemas conform to DSH `0.2.2-rc.5` single-type JSON Schema rules.
- **Full test output viewer (`outputRef`)**: added `getCheckOutput` RPC with workspace path-traversal protection and an on-demand monochrome scrollable log viewer featuring one-click copy and `64 KiB` truncation indicators.
- **Reverse-proxy subpath & zero-poll SSE**: switched client requests to relative `api/dsh-slate/*` URLs compatible with `/` and `/dsh/` subpaths; `0` extra `getState` polls while SSE is connected, with exponential backoff (`3s → 6s → 12s`) and hidden-tab pause when degraded.
- **Passive execution observation & live running state**: zero-token `session/event` capture of unlinked test/build/lint/failed shell commands under **Recent checks (unlinked)** with **Link to task** (`verifiedBy: 'evidence'`), **View output**, and **Dismiss**, plus live graphite **Running** status on active tasks.
- **Sidebar action cockpit**: one-click **Fix in new session** on failed checks and open issues, manual **+ New task** creation and inline title editing, **Active / All / Verified** filters, auto-collapse for 3 or more verified tasks, and **Archive / Unarchive**.
- **Full English / Chinese bilingual UI, Markdown export & hardened FR-05 verification**: 200-key aligned `en`/`zh` i18n (including structured bilingual activity logs and legacy v1 activity translation) with instant **中 / EN** toggle + host locale detection, one-click **Copy summary** separating exit-0 verified evidence from manual confirmation without overall project percentages or local home paths, `schemaVersion: 2` lossless upgrade, duplicate issue severity prefix cleanup (`sanitizeIssueTitle`), and quote-aware FR-05 shell evidence hardening blocking omitted commands, compound/subshell/pipe masking, comments, and info-only flags.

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
