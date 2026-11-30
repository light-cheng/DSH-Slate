# DSH Slate

Slate watches the sessions on this machine and tells you which ones need you, which are running and which just finished, grouped by project across workspaces and worktrees. When a working session runs into a problem Slate can see, it leaves that session one short reminder.

- **Zero tokens when nothing is wrong:** Slate registers no tools, adds nothing to the system prompt and never calls a model. When something is off (code changed after the tests passed, a check that never ran, the same failure over and over, two sessions editing one file), it appends one short reminder (about 120 tokens at most) to the end of that session, marked as not from you, stating only what it saw. The same problem is reminded at most twice, then handed to you under *Needs you*.
- **Four levels:** Off, Light (default), Standard and Active, plus Custom. To turn reminders off, pick **Off** below, turn off *Remind the model*, or start DSH with `DSH_SLATE_REMINDERS=off`. The hand-off reminder appears only with a DSH-Strata release that supports fold lines.
- **Projects tab:** a come-back summary after you have been away; the project's progress checklist (read-only, checkboxes only) with the next item highlighted and **New session** on open items; *Needs you* tags that open into the full row, where you can allow or reject an approval and answer a question in place (DSH 0.2.2-rc.5; otherwise **Open session**), fix a failing session in a new one, or resume an interrupted run; running sessions; the Slate reminders log; recently done. *All* lists every project.
- **Status bar:** a short status next to the composer, for example `1 to approve`; the icon turns red on errors, ice blue when a session finishes, and never yellow.
- **Works with DSH-Strata and DSH-Mem0:** context use above 65% on other sessions' rows with Strata, and project names that match the Mem0 project chip. Without them, those parts simply do not appear.
- **Upgrading from 0.1.x:** your old goal and acceptance criteria are kept read-only; old records stay on disk untouched and can be copied as Markdown below.

Settings are below on this page and apply without a restart. Source, issues and release notes: https://github.com/light-cheng/DSH-Slate
