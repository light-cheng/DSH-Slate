# DSH-Slate

**English** | [简体中文](README.zh-CN.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="plugin/assets/icon-dark.png" />
    <img src="plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate icon" />
  </picture>
</p>

A workspace-isolated, evidence-backed **project progress cockpit** in the DeepSeek Harness (DSH) right sidebar (**Project Progress** / **项目进度**).

Repository: <https://github.com/light-cheng/DSH-Slate>

One project often spans multiple DSH sessions. Instead of opening past sessions one by one to check what is done, what failed, and what ships next, DSH-Slate keeps a persistent, workspace-scoped delivery board that survives session switches, browser reloads, and DSH restarts.

## Highlights in v0.2.0

- **KV-Cache friendly static prompt + `project_progress_get`**: the `dsh-slate:project-progress` system prompt section is 100% static across state revisions (zero prompt-cache prefix invalidation), paired with an on-demand `project_progress_get` tool that reads authoritative `taskId`s, acceptance criteria, failing checks, and open issues only when a session needs them.
- **Full test output viewer (`outputRef`)**: click **View output** on any recorded or observed check to inspect full captured logs inside a monochrome scrollable viewer with one-click copy, explicit `64 KiB` truncation indicators, and strict workspace path-traversal protection (`getCheckOutput`).
- **Passive execution observation & live running state**: zero-token observation of unlinked test, build, lint, or failed shell commands surfaces under **Recent checks (unlinked)** with exact exit codes, **Link to task** (promoted as `verifiedBy: 'evidence'`), **View output**, and **Dismiss** — while active tasks display a subtle graphite **Running** indicator driven by live session state.
- **Sidebar action cockpit**: launch **Fix in new session** directly from any failed check or open issue (pre-populated with real command, exit code, and log excerpt), create tasks manually with **+ New task** and edit task titles inline, filter by **Active** / **All** / **Verified**, auto-collapse groups of 3 or more verified tasks, and **Archive** / **Unarchive** finished work without losing history.
- **Full English / Chinese bilingual UI**: instant **中 / EN** toggle in the header with automatic locale resolution (`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`) across sidebar controls, tab titles, and guides.
- **Markdown delivery summary export**: one-click **Copy summary** exports a clean delivery report separating real exit-0 verified evidence from manual confirmation, listing open and resolved issues, with zero fake overall project percentage and zero local home-directory path leakage.
- **Reverse-proxy subpath & zero-poll SSE**: all client calls resolve relative `api/dsh-slate/*` routes compatible with both root `/` and subpath `/dsh/` reverse proxies (when running DSH `0.2.2-rc.5` behind a proxy, pass `--trusted-host <proxy-host:port>`). Steady SSE connections trigger `0` extra `getState` polls, falling back to exponential backoff (`3s → 6s → 12s`) and pausing in hidden tabs when degraded.

## Core Capabilities

- **Workspace-isolated persistent state (`schemaVersion: 2`)**: stores each project by canonicalized (`realpath`) workspace path under `${DSH_HOME}/storages/dsh-slate/projects/`, guarded by an in-process queue, `O_EXCL` cross-process file lock, stale-lock eviction, atomic temp+rename writes, and filesystem watchers. Concurrent Web and Headless sessions write without losing updates, and v1 state files upgrade losslessly.
- **Completion is not acceptance (`FR-05` evidence verification)**: `project_progress_report` resolves authoritative `sessionId` and `cwd` directly from DSH's `exec.agent` context (no spoofable `sessionId` argument). Reported `passed` checks are cross-checked against actual shell `tool/call` + `tool/result` records (`exitCode === 0`, supporting built-in `bash`/`pwsh`/`shell` as well as `dsh-ops` `ops_bash` with normalized Windows quote/slash matching): unexecuted claims downgrade to `todo`, failures/aborts/policy refusals record as `failed`, and long outputs spill safely to `outputs/<hash>/chk-<hash>.txt` (`64 KiB` cap).
- **Zero-token bootstrap hints & bounded Quick Init**: empty workspaces display read-only Git facts (`branch`, `latestTag`, uncommitted file count, latest commit) and an expandable vertical list of real sidebar sessions (filtering archived, blank, deleted, and subagent sessions) at 0 model tokens, plus a one-click **Quick Init** button (`typertGateway`) that reads at most 1–2 root overview files to establish a concise goal and baseline checks.
- **Manual overrides, task deletion & instant restore**: project goal, acceptance criteria, task title, priority, per-task progress estimate, and next deliverable can all be edited in-place inside a neutral grayscale editor. Locked fields resist subsequent session reports (while still collecting live test evidence) and unlock via **Restore session sync**. Obsolete tasks can be removed via inline two-step **Delete task** confirmation (preserving workspace issues).
- **Cross-session navigation guard & native monochrome UI**: clicking any session link validates live session availability (falling back to surviving sessions on multi-session tasks and marking deleted/archived entries inline without bouncing to the Home screen), keeps the right sidebar open, uses `--dsw-*` tokens with no green and no blue in controls/editors (red strictly for failures/severe issues, amber for waiting/blocked), and requests ~`420px` initial width without overwriting user-dragged widths.

## Interface

Empty workspaces show zero-token Git status, historical session shortcuts, and one-click Quick Init or manual goal editing:

![Empty workspace bootstrap hints](plugin/assets/screenshots/03-empty-bootstrap.png)

English light mode presents the concise workspace goal, action counters (without overall project percentages), vertical task axis, evidence-verified checks, open issues, bilingual `中 / EN` toggle, and **Copy summary** action:

![DSH-Slate English light mode overview](plugin/assets/screenshots/01-light-overview.png)

Dark mode switches both `--dsw-*` surfaces and the mineral slate `16px` sidebar tab icon automatically:

![DSH-Slate English dark mode overview](plugin/assets/screenshots/02-dark-overview.png)

Passive execution observation surfaces unlinked test, build, or failed shell commands under **Recent checks (unlinked)** with exact exit codes and one-click **Link to task**, **View output**, and **Dismiss** controls alongside the task cockpit:

![Passive execution observation and task cockpit](plugin/assets/screenshots/04-edit-neutral.png)

Expanding a failed check reveals the real command, exit code, one-click **Fix in new session**, and a monochrome scrollable full output viewer with copy and truncation indicators:

![Failed check detail and full output viewer](plugin/assets/screenshots/05-evidence-detail.png)

Chinese light mode after **Fix in new session** resolves the defect, showing filter tabs (**进行中** / **全部** / **已验收**), manual task creation, and auto-collapsed verified tasks:

![Chinese light mode with filters and collapsed verified tasks](plugin/assets/screenshots/06-navigation.png)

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
                       ${DSH_HOME}/storages/dsh-slate/projects/<hash>.json
                       ${DSH_HOME}/storages/dsh-slate/outputs/<hash>/<id>.txt
                                        │
                                        ├──► Authenticated Relative RPC (api/dsh-slate/rpc)
                                        └──► Zero-Poll Authenticated SSE (api/dsh-slate/events)
                                                 │
                                                 ▼
                       Right Sidebar Cockpit (src/client.js + src/styles.css)
                       ~420px initial width · 中/EN i18n · output viewer · Fix in new session · Markdown export
```

## Installation

### `desktop` vs `web` Profile Comparison

DeepSeek Harness keeps separate plugin profiles for the Desktop app and `dsh web`. Install DSH-Slate into the profile you actually launch:

| Target runtime | Profile name | Install from npm | Install from local checkout (`./plugin`) |
|---|---|---|---|
| **DeepSeek Harness Desktop app** | `desktop` | `dsh plugin --profile desktop add @lightcheng/dsh-slate` | `dsh plugin --profile desktop add link:"$(pwd)/plugin"` |
| **Standalone browser server (`dsh web`)** | `web` | `dsh plugin --profile web add @lightcheng/dsh-slate` | `dsh plugin --profile web add link:"$(pwd)/plugin"` |
| **Both Desktop and `dsh web`** | `desktop` & `web` | Run both commands above | Run both commands above |

If `dsh` is not yet in your shell `PATH`, invoke the bundled CLI directly:

- **macOS**:
  ```sh
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add @lightcheng/dsh-slate
  ```
- **Windows (PowerShell / cmd)** — or use `dsh` directly if the bundled CLI is in `PATH`:
  ```cmd
  "%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add @lightcheng/dsh-slate
  ```

For a local checkout build + link:

```sh
git clone https://github.com/light-cheng/DSH-Slate.git
cd DSH-Slate
cd plugin && npm run build && cd ..
dsh plugin --profile desktop add link:"$(pwd)/plugin"
```

When serving `dsh web` behind a reverse proxy subpath (such as `/dsh/`), pass `--trusted-host <proxy-host:port>` on DSH `0.2.2-rc.5` so authenticated `api/dsh-slate/*` RPC and SSE requests pass host validation.

### 30-Second Self-Check: Installed DSH-Slate, why don't I see the Project Progress tab?

1. **Check the target profile (`desktop` vs `web`)**: if you use the Desktop app, you must install into `--profile desktop`; if you launch `dsh web`, install into `--profile web`.
2. **Confirm the package is registered in that profile**: check `~/.dsh/profiles/<desktop|web>/package.json` (on Windows: `%USERPROFILE%\.dsh\profiles\<desktop|web>\package.json`) and confirm `@lightcheng/dsh-slate` is listed under `dependencies`.
3. **Restart DSH / refresh the browser tab**: if `dsh plugin add` reported `restart-required`, fully quit and relaunch DeepSeek Harness (or restart `dsh web`) and reload the browser tab.
4. **Verify the DSH host version**: run `dsh --version` and ensure you are on DeepSeek Harness `>= 0.2.2-rc.5` (compatible with `0.2.x`), then open any workspace session and expand the right sidebar.

> The formal publishable plugin package lives under [`plugin/`](plugin/). `prototype-plugin/` is preserved strictly as a historical reference and is never loaded or published.

## Security & Boundaries

- **Authenticated transport only**: sidebar RPC and live SSE routes register via `ctx.connection.fetch` behind DSH's `/api` `BrowserAuth`, Host/Origin checks, and `owner` Peer verification (`401` on unauthenticated calls).
- **Authoritative identity & path containment**: `project_progress_get` and `project_progress_report` never accept spoofable `sessionId` or `workspacePath` arguments; `getCheckOutput` enforces strict canonicalized path containment under the active workspace's `outputs/<hash>/` directory and rejects traversal or cross-workspace probes.
- **No external network calls**: zero telemetry, zero remote fonts or CDN assets, and zero background model polling.

## Development & Verification

```sh
cd plugin
npm run verify      # Build client bundle, validate i18n (185 keys), icons/monochrome rules, and run 49 unit/concurrency tests (6 suites)
npm pack --dry-run  # Inspect publishable tarball contents
```

Full isolated real-DSH end-to-end verification (spawns throwaway `DSH_HOME`, profiles, and temp repos while verifying `~/.dsh/profiles/{desktop,web}` checksums remain unchanged):

```sh
node plugin/scripts/e2e-v02.mjs       # Full v0.2.0 AC-01..AC-15 acceptance suite (incl. /dsh/ subpath proxy & SSE checks)
node plugin/scripts/e2e-dsh.mjs       # v0.1 baseline AC-01..AC-08 suite
node plugin/scripts/e2e-autoflow.mjs  # Proactive auto-report & Quick Init suite
```

See [SPEC.md](SPEC.md), [TESTING.md](TESTING.md), [RELEASE.md](RELEASE.md), and [MARKETPLACE.md](MARKETPLACE.md) for detailed specifications, isolated verification evidence, and release workflow docs.

## License

[MIT](LICENSE)
