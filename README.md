# DSH-Slate

**English** | [简体中文](README.zh-CN.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="plugin/assets/icon-dark.png" />
    <img src="plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate icon" />
  </picture>
</p>

Session status for DeepSeek Harness (DSH), grouped by project: which sessions need you, which are running, and which just finished. It lives in the right sidebar's **Projects** tab and as one gray line next to the composer.

Repository: <https://github.com/light-cheng/DSH-Slate> · npm: [`@lightcheng/dsh-slate`](https://www.npmjs.com/package/@lightcheng/dsh-slate)

Slate makes no model calls. It registers no tools and adds nothing to the system prompt or the conversation, so the prompt cache is untouched. It reads host events and the session logs already on this machine.

## What it shows

- **This project:** the goal and acceptance criteria you set (kept per project, editable in place), the sessions that need you, then the project's other sessions (running, recently done, idle).
- **All:** every project's sessions in three groups: *Needs you*, *Running*, *Recently done*.
- **Two lines per session:** the title, then what matters now: a command waiting for approval, a question, an error, a failing check (`exit 1 · npm test`), the current to-do, a context fold, or the last progress line.
- **Details:** recent checks with their full output (copyable, at most 64 KiB, secrets masked), changed files, to-dos, and folds. **Fix in new session** on a failing session; **Send to this session…** on an idle or finished one. Clicking a session opens it and keeps the Projects tab open.
- **Status bar:** a short status such as `1 to approve` or `2 running`. A new notice stays for 8 seconds, then moves into the hover card's recent list. A session that finishes while you watch makes the icon flash ice blue once.

Sessions from every workspace are included, as well as other DSH processes and `dsh headless` runs. Worktrees of one repository count as one project, named the same way as the DSH-Mem0 project chip. Sessions in your home folder or the DSH default workspace go under *No project*. Machine-maintained sessions (such as `[dsh-mem0:delegated review]`), subagents, blank drafts and archived sessions are left out.

![This project, English, light](plugin/assets/screenshots/01-project-en-light.png)

![All, with a failing session's details, English, dark](plugin/assets/screenshots/02-all-en-dark.png)

![当前项目，中文，浅色](plugin/assets/screenshots/03-project-zh-light.png)

![全部，中文，深色](plugin/assets/screenshots/04-all-zh-dark.png)

![Status bar hover card](plugin/assets/screenshots/05-dock-card-en-light.png)

![设置页，中文，浅色](plugin/assets/screenshots/06-settings-zh-light.png)

## How it stays current

- Approvals, questions, errors and turn ends of sessions in this DSH process update within a second.
- All sessions are checked every 60 seconds by default (10 s / 30 s / 60 s / 5 min / manual), only while a DSH window is in the foreground. The refresh button checks now.
- A failing check means a real test or build command exited non-zero. A command that hides its exit code (`npm test || true`) or a failed `ls` does not count.
- Nothing is sent to a model; there is no setting to turn this on.

## Works with DSH-Strata and DSH-Mem0

Both are optional; Slate on its own is fully usable.

| Installed | What changes in Slate |
|---|---|
| [DSH-Strata](https://github.com/light-cheng/dsh-strata) | Another live session's row shows its context use from 65% (amber) and 75% (red). Context folds appear in its details (topic only, never the summary text). |
| [DSH-Mem0](https://github.com/light-cheng/DSH-Mem0) | Project identity uses the same rules (vendored `project-scope.js`), so names match the Mem0 project chip. Project background and *Save to memory* come in a later release. |
| Neither | Those parts do not appear; there are no empty placeholders. |

## Install

| DSH runtime | Command |
|---|---|
| Desktop app | `dsh plugin --profile desktop add @lightcheng/dsh-slate` |
| `dsh web` | `dsh plugin --profile web add @lightcheng/dsh-slate` |

To try a local build, install its tarball:

```sh
cd plugin
npm pack
dsh plugin --profile web add ./lightcheng-dsh-slate-0.2.0.tgz
```

A `link:` install cannot load the settings page's schema (the optional `@deepseek-ai/schemastery` peer is not resolved from a linked folder), so settings fall back to the defaults. Use the tarball or the npm package.

If `dsh` is not on your `PATH`: macOS `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`, Windows `"%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"`. Requires DSH `0.2.2-rc.5` or later. Restart DSH after installing. Behind a reverse proxy under a sub-path such as `/dsh/`, start `dsh web` with `--trusted-host <proxy-host:port>`.

**Tab not showing?** Check that you installed into the profile you run (`desktop` for the app, `web` for `dsh web`), that `~/.dsh/profiles/<profile>/package.json` lists `@lightcheng/dsh-slate`, then restart DSH and open the right sidebar.

## Settings

In DSH, **Plugins → Slate**:

| Setting | Values | Default |
|---|---|---|
| Refresh | 10 s / 30 s / 60 s / 5 min / Manual | 60 s |
| Keep done for | 2 hours / 24 hours / 3 days | 24 hours |
| Show in status bar | on / off | on |
| Show details in the status bar | on / off | off |
| Show context usage (DSH-Strata) | on / off, shown only with Strata | on |

Changes apply after **Save**, without a restart. **Restore defaults** asks once more before it resets.

## Upgrading from 0.1.x

0.2.0 removes the `project_progress_*` tools, the system-prompt section and the task board. The first time Slate sees a project, it copies the goal and acceptance criteria you typed in 0.1.x into its new state (marked as coming from the old version). The old files under `$DSH_HOME/storages/dsh-slate/projects/` are never changed, and **Plugins → Slate → Legacy records** copies any of them as Markdown, without local paths.

## How it works

```text
DSH host (this process)                     Other processes / earlier sessions
  session/event (approvals, turns, tools)     session list · projcache · session logs (zstd)
            │ live, < 1 s                                   │ checked every 60 s (visible windows only)
            └──────────────┬────────────────────────────────┘
                           ▼
              Session index → state machine → project identity (same rules as Mem0)
                           │
                           ▼
              Snapshot (≤ 64 KiB, no paths) ── SSE api/dsh-slate/events ─┐
              RPC api/dsh-slate/rpc (goal, details, output, fix, send) ──┤
                                                                         ▼
                                    Projects tab · status bar · settings page (one stream per window)
```

State lives in `$DSH_HOME/storages/dsh-slate/v3/` (per-project goals, a project-name index and a session cache). RPC and SSE go through DSH's authenticated `/api` routes; unauthenticated requests get 401.

## Development

```sh
cd plugin
npm run build            # src/ → lib/client.js
npm run verify           # build, i18n key parity, gates X1–X15 (static), unit tests
npm run test:ui-stress   # headless Chromium on a real DSH web: 360/420/600 px × zh/en × light/dark
node scripts/dock-ui-test.mjs   # status bar and settings page on a temporary DSH
node scripts/e2e-020.mjs        # live acceptance on a temporary DSH_HOME (uses a model)
node scripts/trio-020.mjs       # joint tests with DSH-Strata and DSH-Mem0 (uses a model)
npm pack --dry-run
```

The browser scripts need Playwright: install it in `plugin/` or set `PLAYWRIGHT_ENTRY` to a `playwright/index.mjs`. The live scripts create a temporary `DSH_HOME`, `HOME` and profiles under `.test-runtime/`, bind `127.0.0.1` on a random port, and delete everything afterwards; they never touch `~/.dsh`. See [TESTING.md](TESTING.md) for the latest results, [SPEC.md](SPEC.md) for the requirements, and [RELEASE.md](RELEASE.md) / [MARKETPLACE.md](MARKETPLACE.md) for publishing.

## License

[MIT](LICENSE)
