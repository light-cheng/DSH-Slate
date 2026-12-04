# Release notes

See the repository root [RELEASE.md](https://github.com/light-cheng/DSH-Slate/blob/main/RELEASE.md) for the complete bilingual changelog, or read below.

## Publishing

Creating a GitHub release in `light-cheng/DSH-Slate` publishes `plugin/` (`@lightcheng/dsh-slate`) to npm automatically via `.github/workflows/release.yml` (npm OIDC trusted publishing, no npm token). Tag the release `vX.Y.Z`, matching `version` in `package.json`.

## v0.2.1 (2026-12-04) — Got it, a clearer reminder log, plainer names

- **Got it:** open problems in the reminder log and `↑` rows under *Needs you* have a **Got it** button. The row moves under "Handled" as "Marked as seen", a queued reminder of it is withdrawn, and the session's `↑` and the status bar's count go too if that was the only reason. Slate never reminds you of that problem again, even after a restart. The click takes effect at once, even while the board holds still under the pointer.
- **Reminder log in three layers:** kind and file name; a status tag with one sentence (`↑ For you`, `◷ Waiting on model`, grey `✓ Handled` / `✓ Marked as seen` / `↩ You replied in the session`); how it clears by itself, then session and times. Ordered for you → waiting on the model → "Handled N".
- **Names:** the status bar says `{n} for you` (was `{n} unanswered`); a reminder the model let pass reads `○ Model didn't respond`. Four kinds renamed: Not retested after changes; No tests run; Retrying over and over; Same file, several sessions.
- **Replying counts:** writing in a session answers the problems you could see there. A reminder still queued stays open.
- **Handed over in the same turn:** if the model ignores the last reminder and ends its turn, the problem is handed to you in that turn.
- **Survives a restart:** reminders still waiting for an answer come back after DSH restarts and are reminded again or handed to you. A waiting reminder written by 0.2.0 is handed to you after the upgrade. Problems you closed stay closed.

## v0.2.0 — Work status across sessions, with short reminders

A rewrite: Slate watches sessions from the host side. Nothing is added to any request unless a session runs into a problem, and then only one short reminder.

- **Removed:** the `project_progress_report` / `project_progress_get` tools, the system-prompt section, the task / check / issue board, Quick Init and the editable project goal.
- **Reminders:** seven kinds judged from observed facts only, each one message of about 120 tokens at most appended to the end of the session and marked as not from the user; one per cause, at most 2 (3 on Active), then handed to you under *Needs you*; at most one plugin reminder per step. Levels Off / Light / Standard (default) / Active plus Custom; every level but Off holds a turn open once before it ends untested; only Active wakes stopped sessions (paced, 5 per session); `DSH_SLATE_REMINDERS=off` turns them off. Kind names: changed, not tested; changed after testing; going in circles; same file as another session; tests failing again; time to write a hand-off; time to tick the checklist. Time to write a hand-off fires 5 percentage points before DSH-Strata's auto-fold line for that session; it needs Strata's `strataBudget` v2 `lines()` and is hidden without it. Reminders are delivered once the session is idle.
- **Projects tab:** *This project* is a board (come-back summary, project card with the read-only progress checklist and **New session** / **Edit in this session** on its items, *Needs you* tags with in-place approval and answers on DSH 0.2.2-rc.5, Running, Slate reminders log with one row per problem, Recently done); *All* lists every project. Subagent sessions are left out.
- **DSH-Strata and DSH-Mem0:** optional. With Strata, other sessions show their context use: from the hand-off line and red at Strata's forced fold line when Strata provides `strataBudget` v2 `lines()`, otherwise from 65% and red at 75%. Project names match the Mem0 chip.
- **Status bar:** colors (foreground, red, ice blue; never yellow) and motion "D"; `{n} unanswered`.
- **Settings page:** *Remind the model* with the four-step level bar, *Board*, *Refresh*, *Status bar*, *Works with* (status only, no switches: Linked / Installed / Not installed, with one sentence on what linking adds or why it is not linked); hot-applied.
- **Updates:** host events within a second for this process; every session on the machine reconciled every 60 s by default while a window is visible.
- **Upgrade from 0.1.2:** old files stay unchanged. 0.1.x records are kept in `~/.dsh/storages/dsh-slate/projects/` (JSON files); 0.2.0 no longer shows them.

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
