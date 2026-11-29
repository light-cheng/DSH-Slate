# DSH-Slate

**English** | [简体中文](https://github.com/light-cheng/DSH-Slate/blob/main/README.zh-CN.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-dark.png" />
    <img src="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate icon" />
  </picture>
</p>

Session status for DeepSeek Harness (DSH), grouped by project: which sessions need you, which are running, and which just finished. It lives in the right sidebar's **Projects** tab and as one gray line next to the composer.

Slate makes no model calls. It registers no tools and adds nothing to the system prompt or the conversation; it only reads host events and the session logs on this machine.

## What it shows

- **This project:** the goal and acceptance criteria you set (kept per project, editable in place), the sessions that need you, then the project's other sessions (running, recently done, idle).
- **All:** every project's sessions in three groups: *Needs you*, *Running*, *Recently done*.
- **Two lines per session:** the title, then what matters now: a command waiting for approval, a question, an error, a failing check (`exit 1 · npm test`), the current to-do, a context fold, or the last progress line.
- **Details:** recent checks with their full output (copyable, at most 64 KiB, secrets masked), changed files, to-dos, and folds. **Fix in new session** on a failing session; **Send to this session…** on an idle or finished one.
- **Status bar:** a short status such as `1 to approve` or `2 running`. A new notice stays for 8 seconds, then moves into the hover card's recent list. A session that finishes while you watch makes the icon flash ice blue once.

Sessions from every workspace are included, as well as other DSH processes and `dsh headless` runs. Worktrees of one repository count as one project, named the same way as the DSH-Mem0 project chip. Sessions in your home folder or the DSH default workspace go under *No project*.

## How it stays current

- Approvals, questions, errors and turn ends of sessions in this DSH process update within a second.
- All sessions are checked every 60 seconds by default (10 s / 30 s / 60 s / 5 min / manual), only while a DSH window is in the foreground. The refresh button checks now.
- Nothing is sent to a model; there is no setting to turn this on.

## Works with DSH-Strata and DSH-Mem0

Both are optional. With [DSH-Strata](https://github.com/light-cheng/dsh-strata) installed, another live session's row shows its context use from 65% (amber) and 75% (red), and context folds appear in its details. Project names follow the same rules as [DSH-Mem0](https://github.com/light-cheng/DSH-Mem0). When either is missing, its parts do not appear at all.

## Install

| DSH runtime | Command |
|---|---|
| Desktop app | `dsh plugin --profile desktop add @lightcheng/dsh-slate` |
| `dsh web` | `dsh plugin --profile web add @lightcheng/dsh-slate` |

To try a local build, install its tarball (`npm pack` in `plugin/`, then `dsh plugin --profile <name> add ./lightcheng-dsh-slate-<version>.tgz`). A `link:` install cannot load the settings page's schema, so settings fall back to the defaults.

If `dsh` is not on your `PATH`: macOS `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`, Windows `"%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"`. Requires DSH `0.2.2-rc.5` or later. Restart DSH after installing.

## Settings

In DSH, **Plugins → Slate**: refresh interval, how long finished sessions stay in *Recently done*, the status-bar line and its details, and the Strata context display. Changes apply after **Save**, without a restart.

## Upgrading from 0.1.x

0.2.0 removes the `project_progress_*` tools and the task board. The goal and acceptance criteria you typed are migrated once per project. The old files under `storages/dsh-slate/projects/` are left untouched, and **Plugins → Slate → Legacy records** copies any of them as Markdown.

Source, issues and release notes: <https://github.com/light-cheng/DSH-Slate> · [MIT](https://github.com/light-cheng/DSH-Slate/blob/main/LICENSE)
