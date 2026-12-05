# DSH Slate

Slate watches the sessions on this machine and tells you which ones need you, which are running and which just finished, grouped by project across workspaces and worktrees. When a working session runs into a problem Slate can see, it leaves that session one short reminder.

- **Zero tokens when nothing is wrong:** Slate registers no tools, adds nothing to the system prompt and never calls a model. When something is off (code changed after the tests passed, a check that never ran, the same failure over and over, two sessions editing one file), it appends one short reminder (about 120 tokens at most) to the end of that session, marked as not from you, stating only what it saw. By default, Slate reminds the model at most twice about the same problem before handing it to you under *Needs you*. For a failed check, Slate tries to remind the model before the turn ends. While Slate is still handling the failure, the session appears under *Recently done* with a ✕.
- **Four levels:** Off, Light, Standard (default) and Active, plus Custom. Light includes **Tests not passing**. To turn reminders off, pick **Off** below, turn off *Remind the model*, or start DSH with `DSH_SLATE_REMINDERS=off`. The hand-off reminder appears only with a DSH-Strata release that supports fold lines.
- **Projects tab:** a come-back summary after you have been away; the project's progress checklist (read-only, checkboxes only) with the next item highlighted and **New session** on open items. The board also lists running sessions, the Slate reminders log and recently done sessions. *All* lists every project.
- **Needs you:** open a tag to approve or answer in place (DSH 0.2.2-rc.5), or resume an interrupted run. Failing and error rows offer **Got it**, **Fix in this session** and **Fix in new session**. Other ↑ reminders offer **Got it** and **Handle in this session**.
- **Status bar:** a short status next to the composer, for example `1 to approve`; the icon turns red on errors and failing checks that need your attention, ice blue when a session finishes, and never yellow.
- **Works with DSH-Strata and DSH-Mem0:** context use above 65% on other sessions' rows with Strata, and project names that match the Mem0 project chip. Without them, those parts simply do not appear.
- **Upgrading from 0.1.x:** 0.1.x records are kept in `~/.dsh/storages/dsh-slate/projects/` (JSON files); 0.2.0 no longer shows them.

Settings are below on this page and apply without a restart. Source, issues and release notes: https://github.com/light-cheng/DSH-Slate
