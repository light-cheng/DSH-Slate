# DSH-Slate

**English** | [简体中文](https://github.com/light-cheng/DSH-Slate/blob/main/README.zh-CN.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-dark.png" />
    <img src="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate icon" />
  </picture>
</p>

A workspace-isolated, evidence-backed **project progress cockpit** in the DeepSeek Harness (DSH) right sidebar (**Project Progress** / **项目进度**).

Repository: <https://github.com/light-cheng/DSH-Slate>

One project often spans multiple DSH sessions. Instead of opening past sessions one by one to figure out what is done, what failed, and what ships next, DSH-Slate maintains a persistent, workspace-scoped project board that survives session switches, browser reloads, and DSH restarts.

## Highlights in v0.2.0

- **KV-Cache friendly static prompt + `project_progress_get`**: the `dsh-slate:project-progress` system prompt section stays 100% static across state updates (zero prompt-cache prefix invalidation), paired with an on-demand `project_progress_get` tool for authoritative `taskId`s, acceptance criteria, failing checks, and open issues.
- **Full test output viewer (`outputRef`)**: click **View output** on any recorded or observed check to inspect full logs in a monochrome scrollable viewer with one-click copy, explicit `64 KiB` truncation indicators, and strict workspace path-traversal protection (`getCheckOutput`).
- **Passive execution observation & live running state**: zero-token observation of unlinked test, build, lint, or failed shell commands surfaces under **Recent checks (unlinked)** with exact exit codes, **Link to task** (`verifiedBy: 'evidence'`), **View output**, and **Dismiss**, while active tasks show a graphite **Running** indicator driven by live session state.
- **Sidebar action cockpit**: one-click **Fix in new session** on failed checks and open issues, manual **+ New task** creation and inline title editing, **Active / All / Verified** filter tabs, auto-collapse for 3 or more verified tasks, and **Archive / Unarchive** without losing history.
- **Full English / Chinese bilingual UI**: instant **中 / EN** header toggle plus automatic locale resolution (`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`).
- **Markdown delivery summary export**: one-click **Copy summary** separating exit-0 verified evidence from manual confirmation and listing open/resolved issues, with zero overall project completion percentage and zero local home-path leakage.
- **Reverse-proxy subpath & zero-poll SSE**: relative `api/dsh-slate/*` routes work seamlessly under both `/` and `/dsh/` reverse-proxy subpaths (pass `--trusted-host <proxy-host:port>` on DSH `0.2.2-rc.5`); steady SSE connections emit `0` extra `getState` polls and degrade with exponential backoff (`3s → 6s → 12s`) plus hidden-tab pause.

## Core Capabilities

- **Workspace-isolated persistent state (`schemaVersion: 2`)**: stores each project by canonicalized (`realpath`) workspace path under `${DSH_HOME}/storages/dsh-slate/projects/`, guarded by an in-process queue, `O_EXCL` cross-process file lock, stale-lock eviction, atomic temp+rename writes, and filesystem watchers.
- **Completion is not acceptance (`FR-05` evidence verification)**: `project_progress_report` resolves authoritative `sessionId` and `cwd` directly from DSH's `exec.agent` context (no spoofable `sessionId` parameter) and cross-checks reported `passed` checks against actual shell `exitCode === 0` executions (built-in `bash`/`pwsh`/`shell` and `dsh-ops` `ops_bash`, with normalized Windows quote/slash matching).
- **Zero-token bootstrap hints & bounded Quick Init**: empty workspaces display read-only Git facts and an expandable list of real sidebar sessions at 0 model tokens, plus one-click **Quick Init** via `typertGateway`.
- **Manual overrides, task deletion & cross-session guard**: edit goal, acceptance criteria, task title, priority, per-task estimate, and next deliverable in a neutral grayscale editor with **Restore session sync**, remove obsolete tasks with two-step **Delete task** confirmation, and guard session navigation against deleted or archived sessions while preserving user-dragged rightbar widths (~`420px` initial).

## Interface

![Empty workspace bootstrap hints](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/03-empty-bootstrap.png)

![DSH-Slate English light mode overview](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/01-light-overview.png)

![DSH-Slate English dark mode overview](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/02-dark-overview.png)

![Passive execution observation and task cockpit](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/04-edit-neutral.png)

![Failed check detail and full output viewer](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/05-evidence-detail.png)

![Chinese light mode with filters and collapsed verified tasks](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/06-navigation.png)

## Installation

### `desktop` vs `web` Profile Comparison

DeepSeek Harness maintains separate profiles for the Desktop app and `dsh web`. Install DSH-Slate into the profile you run:

| Target runtime | Profile name | Install from npm | Install from local directory |
|---|---|---|---|
| **DeepSeek Harness Desktop app** | `desktop` | `dsh plugin --profile desktop add @lightcheng/dsh-slate` | `dsh plugin --profile desktop add link:"$(pwd)"` |
| **Standalone browser server (`dsh web`)** | `web` | `dsh plugin --profile web add @lightcheng/dsh-slate` | `dsh plugin --profile web add link:"$(pwd)"` |
| **Both Desktop and `dsh web`** | `desktop` & `web` | Run both commands above | Run both commands above |

Direct executable paths when `dsh` is not in `PATH`:

- **macOS**:
  ```sh
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add @lightcheng/dsh-slate
  ```
- **Windows (PowerShell / cmd)** (or use `dsh` directly if bundled CLI is in `PATH`):
  ```cmd
  "%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add @lightcheng/dsh-slate
  ```

When serving `dsh web` under a reverse-proxy subpath (such as `/dsh/`), pass `--trusted-host <proxy-host:port>` on DSH `0.2.2-rc.5`.

### 30-Second Self-Check: Installed DSH-Slate, why don't I see the Project Progress tab?

1. **Confirm the active profile (`desktop` vs `web`)**: DSH Desktop loads `--profile desktop`; `dsh web` loads `--profile web`.
2. **Verify `package.json`**: check `~/.dsh/profiles/<desktop|web>/package.json` (Windows: `%USERPROFILE%\.dsh\profiles\<desktop|web>\package.json`) and confirm `@lightcheng/dsh-slate` is installed.
3. **Restart DSH / refresh the browser tab**: if installation printed `restart-required`, fully restart DeepSeek Harness (or `dsh web`) and reload the tab.
4. **Check DSH version**: run `dsh --version` and ensure DeepSeek Harness `>= 0.2.2-rc.5`, then open a workspace session and expand the right sidebar.

## Architecture

```text
DSH Sessions (Web / Desktop / Headless)
  ├─ systemPrompt.section  ──► 100% static guidance (zero KV-cache invalidation)
  ├─ project_progress_get  ──► On-demand authoritative state + IDs
  ├─ project_progress_report ─► Real exec.agent sessionId + cwd; shell exitCode === 0 verification
  └─ session/event observer ─► Zero-token capture of unlinked test/build/failed shell runs
                                        │
                                        ▼
                       Workspace Store (src/store.js, schemaVersion: 2)
                       realpath key · O_EXCL cross-process lock · atomic rename
                                        │
                                        ├──► Authenticated Relative RPC (api/dsh-slate/rpc)
                                        └──► Zero-Poll Authenticated SSE (api/dsh-slate/events)
                                                 │
                                                 ▼
                       Right Sidebar Cockpit (lib/client.js)
                       ~420px initial width · 中/EN i18n · output viewer · Fix in new session · Markdown export
```

## Verification & Development

```sh
npm run build       # Bundle src/client.js + src/styles.css + i18n + export + tab icons -> lib/client.js
npm run verify      # Build + verify manifest, i18n (185 keys), icons, monochrome rules, and 49 tests (6 suites)
npm pack --dry-run  # Preview tarball contents
```

See [RELEASE.md](https://github.com/light-cheng/DSH-Slate/blob/main/RELEASE.md) and [MARKETPLACE.md](https://github.com/light-cheng/DSH-Slate/blob/main/MARKETPLACE.md) for npm trusted publishing and marketplace submission details.

## License

[MIT](https://github.com/light-cheng/DSH-Slate/blob/main/LICENSE)
