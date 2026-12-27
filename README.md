# Agent Workspace

🇬🇧 English · 🇷🇺 [Русский](README_ru.md)

## Set it up with an agent

You don't need to download anything by hand or know what git is. All you need is an AI agent that can work on your computer — Claude Code, Codex, Cursor, or another one.

Open the agent, and paste this text in as your first message:

```text
I want a workspace for my tasks and notes in Obsidian, based on this project:
https://github.com/popstas/obsidian-agent-workspace

I don't know git and I'm not comfortable with the command line. Do the technical
parts yourself and explain in plain words what is happening and what I need to
click.

1. Download this project into a separate folder on my computer. Ask me where to
   put it and suggest a sensible default.
2. From there on, follow the INTEGRATION.md file inside that folder — it is
   written for you, not for me. Go through it in order.
3. Check that Obsidian is installed, install the Obsidian plugins with the
   script in the scripts folder, and walk me step by step through opening the
   folder as a vault.
4. If there are commands only I can run, give them to me one at a time and wait
   until I confirm each one.
5. Ask me the setup questions from INTEGRATION.md — about my projects, tasks,
   notes and the tools I work with — and adapt the workspace to my answers.
6. At the very end, remove the demo content with the demo-content-delete skill.

Ask me before deleting or overwriting anything. If a step can't be verified,
stop and tell me instead of assuming it worked.
```

The agent downloads the project, asks its questions, saves your answers into the workspace settings, and tells you what it changed. Setup usually fits in one session.

Already comfortable with git? `git clone https://github.com/popstas/obsidian-agent-workspace my-workspace`, start the agent inside the folder, and paste the same prompt from step 2 on. Windows, connecting to an existing vault, and the "skills only" mode are covered in [INTEGRATION.md](INTEGRATION.md).

## Update

For a workspace already set up on version 0.2 or newer. **Never copy the new version over the folder**: it would overwrite your tasks, settings and skill changes.

Open the agent in your workspace folder and paste this text:

```text
Update this workspace to 0.7.0 of the project
https://github.com/popstas/obsidian-agent-workspace
Explain in plain words. My tasks, notes and settings must survive.
Do not use git pull and do not copy the new version over the folder.

0. Change nothing yet and tell me: the OS; where the folder lives; which agent you
   are; whether there is .git; where you see the built-in skills from and where their
   files are; the installed version (from .claude-plugin/plugin.json or from the
   plugin; ask if you cannot tell); whether there is a copy of vault-connect in my home
   folder. Name the version you are updating to and where this text came from. Ask what
   I changed myself. Start only after I explicitly agree.
   Stop and tell me if the installed version is newer (never downgrade) or the same
   (nothing to update). If the push URL of origin points to
   popstas/obsidian-agent-workspace, ask whether this is my workspace or the
   development checkout of the base. In a development checkout do nothing; in a
   workspace offer to detach origin as the section about remotes in INTEGRATION.md of
   the new version says, and go on.
   If the built-in skills come from the plugin on GitHub and are not in this folder:
   the same plugin version is no reason to stop here;
   do steps 1 and 2; update the plugin and check that its version is not lower than the
   new one; update by step 4 the base files that were copied into this folder by hand
   (tasks-mover, snippets, hooks and the counter in .claude/), add no new ones; do
   steps 5, 7 and 10 (without the manifests) and, from step 6, the renames: sections in
   .workspace/skill-overrides.md and old names in my own skills. Steps 3, 8, 9 and the
   rest of step 6 are not needed.
   If the built-in skills live in another folder (for example a real .claude/skills
   directory), compare and update them there, do not create a second copy in skills/.
1. Ask me to close Obsidian. Copy the whole folder next to it, with the date and time
   in the name, and check the copy. The copy is only for rollback, do not change it:
   everything else happens in my folder.
2. Download the zip archives of my old version and of the new one into a temporary
   folder outside the vault (on GitHub they are tags like v0.5.0).
3. Do not take from the new archive: tasks*.md, ideas.md, projects.md, index.md, Log/,
   Notes/, files/, .workspace/, CLAUDE.md, .obsidian settings (except tasks-mover and
   snippets), .claude/settings.json, demo-content-delete, demo-manifest.json, tests/,
   .github/, README*, INTEGRATION.md, CONTRIBUTING.md, CHANGELOG.md.
4. Compare the rest (ignoring CRLF and BOM): neither I nor the old archive has it -
   add it; I don't have it but the old archive does - I may have deleted it, ask; same
   as the new one - skip; same as the old one - replace. Compare a skill as a whole
   folder.
   The old archive and I have it but the new one does not - the base dropped it: ask
   whether to delete it (except .claude/vault-config.md: step 5 handles it, and files in
   the folders of the renamed skills task-prepare, new-task, first-task-do: step 6
   handles them).
   Replace without asking, even if different, only these: main.js and manifest.json of
   tasks-mover, skills/Skills list.md (add my own skills back to it and remove the ones
   I do not have after the update), and the manifests in the *-plugin folders (the ones named obsidian-agent-workspace)
   together with package.json. Replace those
   manifests last, in step 10: while they carry the old version, an interrupted update
   can be started over.
   Show me everything else that differs and ask (skills: see step 6). A skill or
   snippet that is not in the old archive but that I already have may be mine.
5. Do this after step 6. If .claude/vault-config.md exists, move it to
   .workspace/vault-config.md without changing values. If there is already a file
   there, show me both and ask. No old file, or any built-in skill stayed old (step 6) -
   skip this step: old skills read only .claude/, new ones read both places.
6. Prepare my changes to built-in skills for .workspace/skill-overrides.md, one section
   ## <skill> each.
   My change is how my file differs from the old archive; describe in the section how
   it is in mine. Compare the whole SKILL.md, including the description in its
   header. Swapped examples alone (names, projects, services) are not a rule, do not
   record them. The version number does not pin down the exact old base: a difference
   that the new version already has is a change of the base itself, do not record it;
   if you are not sure a change is mine, ask. Show me these sections and, as a separate
   list, the differences you did not record, each with its reason. After I agree, add
   to the file the sections of the skills I allowed to replace, and only then replace
   them.
   No file yet - create it: the first line says what the file is, then only sections.
   Do not delete files in a skill folder that are in neither archive (my templates,
   scripts). Do not erase existing sections. Leave my own skills alone; if one of mine
   has the name of a built-in one, offer to rename both the folder of mine and name:
   in its SKILL.md, and only then install the built-in. If I refuse, keep mine, do not
   install the built-in and tell me so.
   If I refuse to replace a built-in skill that has my changes (except renamed ones, see
   below), keep it, do not write
   a new section for it (my changes work from the skill itself), add to its folder the
   files of the new version that neither I nor the old archive have, and tell me so.
   Renames in this version: task-prepare -> prepare-task, new-task -> create-task
   (new-task stays as a short name for create-task), first-task-do -> do-task. Look for
   my changes in an old skill against its old name in the old archive, and record them
   in the section of the new name: ## prepare-task, ## create-task, ## do-task.
   first-task-do goes into ## do-task as a whole, do not split it by meaning: do-task
   now both picks the task and takes it to the work; show me anything doubtful and ask.
   Sections ## task-prepare, ## new-task and ## first-task-do that already exist in
   .workspace/skill-overrides.md rename the same way without changing their text. If a
   section with the new name already exists, append both the changes and the renamed
   section to its end, do not create a second such section, and do not append again
   what it already has. This is not erasing sections. Compare the other files of an old folder the same way: changes in
   new-task/references/ go to ## create-task, and my files that are in neither archive
   move to the folder of the new name (from new-task to create-task). Delete the old
   task-prepare and first-task-do folders only after that; replace the new-task folder
   with the new one. If I refuse to replace a renamed skill that has my changes, keep
   the old folder and the section of the old name as they are, but still record the
   changes and a copy of that section in the section of the new name; install the new
   skill (other skills and the tasks-mover menu call it) and tell me that both are
   visible and that the old one counts as not updated (steps 5 and 10). Show me old
   names in my own skills and offer to replace them.
7. Add to my CLAUDE.md, from the new version, the sections "Переопределения встроенных
   скиллов" and "Обновление workspace" and the new skills in the list, and replace the
   old names from step 6 in it with the new ones. If such a section already exists and
   differs, show me both and ask.
8. Offer to delete (they stay in the copy from step 1): demo-content-delete,
   demo-manifest.json, tests/, .github/, .githooks/, README*, INTEGRATION.md,
   CONTRIBUTING.md. Anything that differs from both archives, show me first: it may
   be mine. Warn me: once README and INTEGRATION.md are deleted, the links to them in
   my tasks.md stop opening.
9. Ask me to open a new session, keep this one open, and come back here to say whether
   prepare-task is visible. If not: in
   Codex create a link .agents/skills to the built-in skills folder found in step 0 (usually
   skills/), in Claude .claude/skills to the same folder
   (symlink on Mac and Linux, junction on Windows, local disk only). If that folder
   already exists, do not delete or replace it, show me and ask. If skills show up
   twice, remove the link you added: only the link itself, without rm -r or
   Remove-Item -Recurse, or the skills themselves may be erased.
10. Compare tasks*.md, Log/, Notes/ with the copy: there must be no changes, otherwise
    stop and show me. If there is a copy of vault-connect in my home folder, offer to
    install it again with the same name and vault path: updating the vault does not
    reach it. If any built-in skill is not updated (I refused to replace it or to
    rename my own skill with the same name), do not touch the manifests, name those
    skills and tell me the update can be repeated once I decide, and that until then
    .claude/vault-config.md must not be moved, even if the agent suggests it.
    Otherwise, as the very last action replace the manifests from step 4,
    .claude-plugin/plugin.json after all the others. Tell me what changed and how to
    roll back.
```

After this update (and in a workspace installed from 0.5.0 or newer) the phrase "update the workspace" is enough: the agent takes the instructions from the latest release and asks before changing anything.

## What this is

A ready-made core workflow for keeping an Obsidian vault with an agent — **any** agent: Claude Code, Codex, Cursor, and others — with nobody's personal details baked in. Tasks live in `tasks.md`, your working journal in `Log/`, notes in `Notes/`, reports in `Log/Reports/`.

Agent Workspace is the main workspace an AI agent looks at to see your tasks, projects, notes, and work history. Think of it as a **superproject**: it knows about your other projects and helps you carry out complex work, even when that means gathering information or making changes in several places at once.

You talk to the agent in plain language. There are no commands to memorize, no file names to learn, no internals to understand: just ask it to show your tasks, add a new one, start working, record what happened, or put together a report.

Memorizing the commands is optional, but it pays off: `/cre` + Tab is faster to type than "Add a task". Every section below names the command that does the same thing — use whichever form is quicker in the moment.

## How to use it

### Start your day

Ask the agent:

```text
What's on my plate?
```

or:

```text
Help me pick what to work on today.
```

The agent reviews your active tasks, your current projects, and today's log, points out anything old or stalled, and helps you commit to a realistic amount of work.

Command: `/list-tasks`

### Add a task

Just say it in a sentence:

```text
Add a task: draft the client proposal.
```

You can attach a link, the original message, a ticket number, or any other context right away:

```text
Add a task: check the budget calculation.
https://example.com/task/123
```

By default a new active task goes to the end of the current week. Say where it belongs if you already know:

```text
Put it at the top of the week.
Put it in Week+.
Put it in future tasks.
Snooze it until September.
```

Commands: `/create-task` (`/new-task` works too; worth following with `/prepare-task`, which researches the task while it waits its turn), or `/snoozed-task` for one that waits until a given date

### Work on a task

The agent doesn't just keep the list — you can hand it the work itself:

```text
Take the first task and start working on it.
```

```text
Break this task down and tell me what you can do on your own.
```

```text
Draft the deliverable for this task using the related projects.
```

The agent gathers whatever context it can find, proposes a plan, and separates what it can finish by itself from the steps that need a human.

Commands: `/prepare-task` to research one task and write the findings into a note, `/do-task` to take a task (the first on the list if none is named) through research to the work itself, `/decompose` to break one down into steps, `/shared-data` to connect a read-only folder of shared data that lives outside the vault (for example a shared Google drive)

### Record progress

As you work, tell the agent what matters:

```text
Log this: agreed on the document structure, waiting on numbers from sales.
```

Worth putting in the daily log:

* what got done;
* what was decided;
* what you found out;
* which questions or risks came up;
* what the next step is;
* who or what the work is waiting on right now.

The log is not a mandatory detailed diary. Capturing the facts you'll need to resume the task or write a report is enough.

Command: `/worklog`

### Close a task

When the work is finished, say:

```text
Close the task: draft the client proposal.
```

The agent marks it done, stamps the completion date, checks the related project, and records the outcome in the daily log.

Command: `/close-task`

## Working rhythm

### Every day

1. Look through your active tasks.
2. Pick a small, realistic plan.
3. Work down the list from the top.
4. Write meaningful progress into the daily log.
5. Close finished tasks with a short summary.

As commands: `/list-tasks` → `/prepare-task` (or `/do-task`) → `/worklog` → `/close-task`

### Every week

At the end of the week, or at the start of the next one, do two separate things:

```text
Put together the weekly report.
```

The weekly report looks **backward**: what got done, what changed, which questions and risks came up.

Then:

```text
Run the weekly review.
```

The weekly review looks **forward**: it builds a realistic plan, checks your active projects, and moves stale tasks down the ladder.

The weekly review always walks through `tasks-future.md`. Go over that list **at least once a week** so live tasks don't get forgotten in the backlog.

Commands: `/weekly-report`, then `/weekly-review`. Separately, check the snoozed tasks whose date has come up: `/snoozed-review`

### Every month

In the first week of a new month, ask for:

```text
Run the monthly review.
```

The monthly review:

* collects the month's main results;
* checks active and finished projects;
* looks for projects with no next action;
* walks the deep backlog;
* promotes tasks that have become relevant;
* offers to delete or write off tasks that no longer make sense;
* produces the monthly report.

Go through `ideas.md` **at least once a month**. An idea can grow into a future task, stay a note, or be deleted once it no longer has any value.

Command: `/monthly-review`

## What the workspace looks like

```text
tasks.md
projects.md
tasks-future.md
tasks-snoozed.md
tasks-recurring.md
ideas.md

Log/
  YYYY/
    MM/
      YYYY-MM-DD.md
  Reports/
    YYYY-MM-DD.md
    YYYY-MM.md

Notes/
  YYYY/
    MM/
```

### `tasks.md` — active tasks

The main task list, the one you work with every day.

It has two parts:

* `# Week:` — tasks you genuinely plan to do this week;
* `# Week+` — near-horizon tasks that aren't part of this week's commitment yet.

Inside `# Week:`, completed tasks stay at the top and open ones sit below in the order you expect to do them. New tasks go to the end of the open list unless you explicitly ask for them higher up.

`tasks.md` should not turn into a warehouse of everything you might ever do. Only active and reasonably near-term tasks belong there.

### `projects.md` — active projects

A project is an outcome that takes more than one action to reach.

`projects.md` holds the project plan: stages, subtasks, and reference material. `tasks.md` holds only the **next concrete action** for that project.

For example, a project like:

```text
Launch the new website
```

does not belong in the weekly list as a whole. What lands in `tasks.md` is the next step:

```text
Agree on the structure of the home page
```

Once it's done, the agent proposes the project's next action.

### `tasks-future.md` — future tasks

The backlog of tasks that make sense but don't fit the near-term horizon yet.

Tasks here are grouped by topic or area. The weekly review goes through the list, promotes anything that has become relevant into `Week+` or `Week`, and may demote what has lost priority into `ideas.md` or delete it.

Go through this file **at least once a week**.

### `tasks-snoozed.md` — snoozed tasks

Tasks you need to come back to on a known date or after a certain period.

This is not a parking lot for low-priority work — it's for tasks that are too early or impossible to do right now:

* wait for a reply;
* revisit after the next release ships;
* check back in a month;
* discuss again next quarter.

When the activation date arrives, the agent offers to return the task to the active list, or to delete it if it no longer matters.

Commands: `/snoozed-task` to snooze a task, `/snoozed-review` to go through the ones whose date has arrived

### `tasks-recurring.md` — recurring chores

Things that repeat:

* monthly checks;
* regular reports;
* keeping an eye on subscriptions and payments;
* periodic admin work.

They are never closed for good. Once done, the date is updated or the next occurrence is created for the next period.

### `ideas.md` — ideas

The bottom rung of the ladder.

This is where thoughts, opportunities, and wishes go before they become tasks. An idea may have no deadline, no commitment, and no obvious next action.

The monthly review revisits them:

* a relevant idea is promoted to `tasks-future.md`;
* one that has matured enough becomes an active task or a project;
* one that no longer makes sense is deleted.

Go through `ideas.md` **at least once a month**.

### `Log/` — daily logs

`Log/YYYY/MM/YYYY-MM-DD.md` holds the history of a single day's work.

Logs are how the agent rebuilds context:

* what you were working on;
* where you stopped;
* what was decided;
* what needs to be continued;
* why a task was put off;
* which results belong in the report.

### `Log/Reports/` — reports

Weekly and monthly summaries live here.

A weekly report usually covers:

* what got done;
* the main changes;
* questions and risks;
* next actions.

The monthly report pulls the weeks together with the state of your projects, movement on the bigger themes, and changes in the backlog.

### `Notes/` — notes and working material

`Notes/YYYY/MM/` holds documents, research, decisions, drafts, and project material.

A one-off note can be a single file. Once several related documents gather around a topic, it gets its own project or topic folder.

## The task ladder

A task's usual path looks like this:

```text
Week → Week+ → tasks-future → ideas
```

The further left a task sits, the stronger the commitment to do it soon.

* **Week** — doing it this week.
* **Week+** — planned for the foreseeable future.
* **tasks-future** — want to do it, not promising anything yet.
* **ideas** — considering it, but it's not a commitment.

Reviews move tasks in both directions. A task that has become relevant goes up. One that has stalled or lost priority goes down.

`tasks-snoozed.md` sits off to the side of this ladder: a task lands there not because its priority is low, but because there is nothing to do about it until a specific date.

## Task format

```md
# Week:

- [x] Completed task ➕ 2026-06-01 ✅ 2026-06-03
- [ ] Open task this week ➕ 2026-06-04
	- Project: [[projects]] (Project name)
	- https://example.com/task/12345
	- [ ] Check the source data
	- [ ] Prepare the deliverable

# Week+

- [ ] Longer-horizon task ➕ 2026-06-02

> Active tasks. Future ones: [[tasks-future]]. Snoozed: [[tasks-snoozed]]. Projects: [[projects]].
```

The notation:

* `➕ YYYY-MM-DD` — the date the task was created;
* `✅ YYYY-MM-DD` — the date it was completed;
* `📅 YYYY-MM-DD` — the date to come back to a snoozed task;
* the top-level checkbox — a task in its own right;
* nested checkboxes — the steps to complete it;
* plain nested bullets — links, facts, and reference context;
* the quoted line at the end of the file — the legend, linking to the rest of the ladder. It is part of the file's structure: the skills keep it in place, so don't delete it as clutter.

A task's title should describe a concrete action: a verb and an object.

Good:

```text
Check the budget calculation.
Agree on the document structure.
Request access from the administrator.
```

Too broad:

```text
Budget.
New website.
Client stuff.
```

If the outcome needs several independent actions, it's a project. Its plan moves to `projects.md`, and only the next step stays in your active tasks.

<details>
<summary>What agent skills are</summary>

A skill is a set of instructions that tells the agent how to carry out a repeated workflow in this workspace.

Every skill is a slash command named after itself:

* `/create-task` to add a task (`/new-task` works too), `/close-task` to close one;
* `/worklog` to record progress in the daily log;
* `/list-tasks` to sort out the day's work;
* `/prepare-task` to research a task before doing it, `/prepare-task all` for every task not researched yet;
* `/do-task` to do a task in this session, the first on the list if none is named;
* `/decompose` to break a large task into steps;
* `/tasks-list` for commands over `tasks.md`: find, add, close or move a task; the agent calls them on its own;
* `/snoozed-task` and `/snoozed-review` to snooze a task and to go through the ones that came due;
* `/weekly-report` and `/weekly-review` for the weekly report and the weekly review;
* `/monthly-review` for the monthly review;
* `/askme` to have the agent interview you about the open questions in its last answer.

You don't have to know these names. An ordinary request is enough, and the agent picks the right instructions on its own:

```text
Add a task.
Log my progress.
Run the weekly review.
```

But when you do remember the name, the slash command is faster: `/cre` + Tab completes it, and the task text can follow right after — `/create-task draft the client proposal`.

Skills can be adapted to how a particular person or company works: folder names, project types, the services you use, and your reporting format.

</details>

## First run

> **Nothing installed yet?** The setup prompt is at the [top of this README](#set-it-up-with-an-agent).

If you're reading this README inside Obsidian, an agent is most likely already setting the workspace up by following `INTEGRATION.md`.

`INTEGRATION.md` is written first and foremost for the agent. It will ask you about your projects, tasks, notes, and working tools, then adapt the system to them.

Once setup is done:

1. Ask: `What's on my plate?` (`/list-tasks`)
2. Add one real task from your actual work (`/create-task`).
3. Have the agent start working on it (`/do-task`).
4. Capture the first result in the daily log (`/worklog`).
5. At the end of the week, put together the report and run the weekly review (`/weekly-report`, `/weekly-review`).

There's no need to migrate everything at once. Start with one real task and add context as you go.

Want to improve the base itself — its skills, tests, or release flow? The repository anatomy and the conventions are in [CONTRIBUTING.md](CONTRIBUTING.md).
