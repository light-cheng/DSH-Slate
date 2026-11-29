# DSH Slate

Slate watches the sessions on this machine and tells you three things: which ones need you, which are running, and which just finished. Sessions are grouped by project, across workspaces and worktrees.

- **Projects tab (right sidebar):** *This project* shows the goal you set, the sessions that need you, and the project's other sessions; *All* groups every project's sessions into Needs you, Running and Recently done. Each row is two lines: the title, then what matters now (a command waiting for approval, an error, a failing check, the current to-do, or the last progress line).
- **Details on click:** recent checks with their full output (copyable, at most 64 KiB), changed files, to-dos and context folds. A failing session offers **Fix in new session**; an idle or finished one can take a new task.
- **Status bar:** a short gray status next to the composer, for example `1 to approve`. New notices stay for 8 seconds and then move into the hover card's recent list; a session that finishes while you watch makes the icon flash once.
- **No model calls:** Slate registers no tools and adds nothing to the system prompt or the conversation. Approvals, errors and turn ends update right away; all sessions, including ones from other processes and `dsh headless`, are checked every 60 seconds by default, and only while a window is in the foreground.
- **Works with DSH-Strata and DSH-Mem0:** with Strata installed, another session's row shows its context use above 65%; project names match the Mem0 project chip. Without them, those parts simply do not appear.
- **Upgrading from 0.1.x:** the goal and acceptance criteria you typed are kept. Old task records stay on disk untouched and can be copied as Markdown below.

Settings are below on this page and apply without a restart. Source, issues and release notes: https://github.com/light-cheng/DSH-Slate
