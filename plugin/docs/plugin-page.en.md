# Slate Project Progress

A workspace-isolated, evidence-backed **project progress cockpit** in the DeepSeek Harness right sidebar (**Project Progress** / **项目进度**). It keeps workspace goals, acceptance criteria, cross-session tasks, shell-verified check outputs, passive execution observations, and open issues in one persistent monochrome view.

## What's New in v0.2.0

- **KV-Cache friendly static prompt + `project_progress_get`**: keeps the system prompt section 100% static across state changes (zero prompt-cache invalidation) while exposing an on-demand `project_progress_get` tool for authoritative IDs and status.
- **Full test output viewer (`outputRef`)**: inspect full captured check logs in a monochrome scrollable viewer with one-click copy, explicit `64 KiB` truncation indicators, and strict workspace path-traversal protection.
- **Passive execution observation & live running state**: zero-token capture of unlinked test, build, or failed shell commands under **Recent checks (unlinked)** with one-click **Link to task** (`verifiedBy: 'evidence'`), **View output**, and **Dismiss**, plus live graphite **Running** status on active tasks.
- **Sidebar action cockpit**: one-click **Fix in new session** from failed checks and open issues, manual **+ New task** creation and inline title editing, **Active / All / Verified** filters, auto-collapse for 3 or more verified tasks, and **Archive / Unarchive**.
- **Full English / Chinese bilingual UI & Markdown export**: instant **中 / EN** toggle with host locale detection (`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`), plus one-click **Copy summary** separating exit-0 real evidence from manual confirmation without overall project completion percentages or local home paths.
- **Reverse-proxy subpath & zero-poll SSE**: relative `api/dsh-slate/*` routes compatible with `/` and `/dsh/` (pass `--trusted-host <proxy-host:port>` on DSH `0.2.2-rc.5`), with `0` extra `getState` polls while SSE stays connected.

## Profile Installation (`desktop` vs `web`)

| Target runtime | Profile | Command |
|---|---|---|
| DeepSeek Harness Desktop app | `desktop` | `dsh plugin --profile desktop add @lightcheng/dsh-slate` |
| Standalone `dsh web` server | `web` | `dsh plugin --profile web add @lightcheng/dsh-slate` |

CLI executable paths when `dsh` is not in `PATH`:
- **macOS**: `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`
- **Windows**: `"%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"` (or `dsh` in `PATH`)

## 30-Second Self-Check (Tab Not Visible After Install)

1. Confirm you installed into the matching profile (`desktop` for Desktop app, `web` for `dsh web`).
2. Check `~/.dsh/profiles/<desktop|web>/package.json` for `@lightcheng/dsh-slate`.
3. Restart DeepSeek Harness (or `dsh web`) and refresh the browser tab if prompted `restart-required`.
4. Confirm DSH version `>= 0.2.2-rc.5` and open any workspace session right sidebar.

Full documentation, screenshots, issues, and release notes: https://github.com/light-cheng/DSH-Slate
