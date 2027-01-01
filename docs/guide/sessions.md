# Sessions

A session is one run of an agent on one task, in the task's own folder. This page covers what a session runs on, the instructions it gets, how a long or interrupted session is handed over to a fresh one, and what Even Keel does — and does not do — with a session that has stopped.

- [What a session runs on](#what-a-session-runs-on)
- [Prompts](#prompts)
- [The project's instructions and skills](#the-projects-instructions-and-skills)
- [Rules files](#rules-files)
- [Standards](#standards)
- [Handoffs](#handoffs)
- [A turn that writes nothing](#a-turn-that-writes-nothing)
- [Hands off a stopped session](#hands-off-a-stopped-session)
- [Keeping a waiting session warm](#keeping-a-waiting-session-warm)
- [Lean sessions](#lean-sessions)

## What a session runs on

A session runs on two things: a launch profile, which says how it runs, and an account, which pays for it. They are picked together in one field, **Profile and account**: in **Settings** → **Launch profiles** for every project, on a project's **Sessions** tab for that project, and on a task's card for that task. The narrowest choice wins. Another machine of the hub can have [its own choice](hub-machine.md#what-sessions-run-on-there), for itself or for one project on it.

The list shows each profile with the accounts that can run its model under it. An account that is signed out or has its limit used up can still be picked: the list says so, and the tasks wait until it is ready. In a project's settings and on a task's card, the list also has the accounts that only another machine of the project is signed in to, with the machine's name beside each.

### Launch profiles

A launch profile is a name for a set of:

- **Model** — one list of the models of all your accounts, each once, with the icons of the agents that have it. Search by name or by id. One profile works on every agent with that model: Even Keel gives each the name it knows. **Latest …** (Latest Opus, Latest GPT Sol) moves to a new version by itself, so the profile needs no edit after a release. A name that is not in the list can be typed: where an agent does not list all its models, as Claude Code or an API key, it is saved with a warning, otherwise it is refused. Empty — the model comes from the level above, then the agent's default.
- **Effort** — Claude Code's `low`, `medium`, `high`, `xhigh` or `max` and Codex's `minimal`, `low`, `medium`, `high` or `xhigh`. OpenCode and Copilot have `none` to `max`. The field offers only the levels the chosen model takes, where that is known. **default** leaves it to the level above, then to the CLI.
- **Auto-compaction window** — the context size, in tokens, the agent compacts its context against; Claude Code, Codex and OpenCode compact about 32k before it (Codex at 90% of it where that comes first, past 320k). Empty — the model's own window. Your hand sessions are left alone, and Copilot takes none.
- **Model prompt** — instructions for this model, added after the other [prompts](#prompts) to every new session, a handoff and **New session** included. Chat replies and automatic resumes continue the same conversation without it.

**Routes**, at the bottom of the window, shows where the profile would run among your accounts: green — all of it works, yellow — a part does not reach the session, such as the window in Copilot (point at the dot for which), grey — the account does not have the model.

Which names are one model, and what efforts and window it takes, comes from the public [models.dev](https://models.dev) catalogue: Even Keel downloads it once a day, and the request says nothing about you or your projects.

A new install has a profile for each agent it found. Add your own with **+ Profile** in **Settings** → **Launch profiles**, or with **New profile…** at the end of any **Profile and account** list. A profile is saved as soon as you press **Save** in its window, and a change reaches the next sessions of everything that runs on it. Deleting one that is in use asks what to put in its place.

An account without the profile's model is marked **no model** in the list. When the account does not have the model, or the agent has no account, the chain waits and says why; **Choose the launch** beside the reason opens the place to pick another, and the chain goes on by itself once the pair fits.

### A task's own run

One task can run on something else: pick it under **Launch** on the task's card. A pick saves by itself about a second later, and "saved" shows beside the title. Even Keel keeps the choice, not the tracker. A session already at work stays on what it started on; the card then says what the next one will run on.

- **As the project** leaves both to the project; picking just another account keeps the project's profile.
- **Own setup for the task…** opens the same window without a name: a model, an effort, a window or a prompt for this task alone.
- In a project with several [machines](hub-projects.md#a-task-only-on-some-machines), **Machines** under it says where the task runs: any of them, a system or the ones ticked.

![Launch on a task card: the launch profile with its account, and under Machines the buttons of the systems with "any" picked and the project's machines, one of them turned off](images/task-card-runs-on.webp)

For a task with a session at work, the card says that the change takes effect from its next session. A session that files tasks through the tasks server can set the run too.

A chain row, the chats and a session's **Model** fact show the run as the provider, the model's short name and the effort as five bars, from one for low to five for max: `claude-opus-5-5` with high effort reads `Claude | Opus 5.5` with three bars filled, an OpenCode model goes by its name in OpenCode's catalogue, and a free OpenRouter model (`:free`) gets a `free` badge. Where space is tight, only the model is cut with an ellipsis; the tip has the full name, the id and the effort's word.

## Prompts

Instructions for every session go into the **Prompt** of **Settings** → **Providers and models**, whatever project and agent it runs: Claude Code, Codex, OpenCode and Copilot each read their own global rules file, and Even Keel does not copy one into another.

A project's own **Prompt** comes after it and adds to it rather than replaces it. Both are off until you write something, are passed as written (Markdown is fine) and go into every new session — the first start and every handoff; a resumed session already has them.

Instructions for one model go into the **Model prompt** of its [launch profile](#launch-profiles).

## The project's instructions and skills

A project written for one agent keeps its rules when its tasks move to another: Even Keel gives an agent the instruction file it would not read by itself.

| Agent | Only `CLAUDE.md` | Only `AGENTS.md` | Both | Skill folders |
| --- | --- | --- | --- | --- |
| Claude Code | `CLAUDE.md` | `AGENTS.md` (given by Even Keel when a folder above holds a `CLAUDE.md`, `~/.claude/CLAUDE.md` included) | `CLAUDE.md` | `.claude/skills` |
| Codex | `CLAUDE.md`, given by Even Keel | `AGENTS.md` | `AGENTS.md` | `.agents/skills`, `.codex/skills` |
| OpenCode | `CLAUDE.md` | `AGENTS.md` | `AGENTS.md` | `.opencode/skills`, and `.claude/skills`, `.agents/skills` given by Even Keel |
| Copilot | `CLAUDE.md` | `AGENTS.md` | both | `.github/skills`, `.agents/skills`, `.claude/skills` |

To keep one set of rules for every agent, write them in `AGENTS.md` and make `CLAUDE.md` the single line `@AGENTS.md`: Claude Code reads the file it names, the others read `AGENTS.md`. Codex cannot see skills in `.claude/skills`; keep the ones it should see in `.agents/skills`, which Claude Code in turn does not read. Only what is committed on the main branch reaches a session.

A project's **Settings** → **Sessions** starts with a summary of what a session of its agent gets: the instruction file, the shared and the project's prompt, the project's skills (and the ones the agent misses because of their folder), the skills of the project's packages, and the [rules files](#rules-files) in force. When none of it is there, it says the project has no rules. The project's session settings follow below it.

## Rules files

Rules files are Markdown files in Claude Code's format: from `~/.claude/rules` for every project and from `.claude/rules` in the repository for one. Claude Code loads them by itself; Codex, Copilot and OpenCode sessions get from Even Keel the ones their agent does not read. A file that names masks in its `paths` comes when the session first reads or edits a file they fit, one without masks comes with every session.

Even Keel shows these files and holds a few switches for each. The shared ones are in the general **Settings** → **Sessions** → **Rules files**; a project's **Sessions** tab lists the same files, where it can change any switch for itself, and then its own ones. A changed switch is marked **own**, and a press of the mark takes the shared value back. Changes apply at once.

- **In force** — off, the sessions do not get the rule.
- **Strict** — the first edit of a file under the masks is refused with the rule when the session has not had it yet; the next one goes through.
- **Shots and answers before the merge** — the same check as a [standard's](#standards), with the questions of the rule's own section "The check".
- **Except** — masks of the files **Strict** and the check pass over, such as tests.

A rule without masks has only **In force**. The text and the masks are changed in the file itself; to add a rule, put a file into one of the two folders, and commit it to the main branch when it is the project's.

The switches act only on the sessions Even Keel starts, of any agent; a session you start by hand gets what its agent reads by itself. The shared rules come from the machine the session runs on. After a compaction of the context no rule is lost: those without masks stay, the others come again with the next such file.

One exception: a project's own rule turned off still reaches Copilot, which reads `.claude/rules` by itself and cannot leave out a single file. To keep it from Copilot, move the file out of that folder.

## Standards

A standard does for any document of the repository what a [rules file](#rules-files) does for a file in the `rules` folders.

A rule that matters only for some files — how the screens look, how the API is written — need not sit in every session's instructions. Make it a standard: **Settings** → **Sessions** → **Standards** of a project ties a document of the repository to the files it guards, as masks from the repository's root (`**/*.tsx, web/**/*.css`), with exceptions (`**/*.test.*`).

The document is picked from the Markdown files on the project's main branch; one that is not committed there is flagged, since sessions would not get it. **Add "Interface"** fills in the files a screen is made of — `.tsx`, `.jsx`, `.vue`, `.svelte`, `.css`, `.scss`, `.html`, tests excepted.

A session gets the document the first time it reads a guarded file. If it goes to edit one before that, the edit is refused once with the document, and the next one goes through. After a compaction of the context the document comes again.

**Shots and answers before the merge** holds the merge of a task branch that changed the standard's files (in pull request mode, the handover to its pull request) until both are there:

1. screenshots in `.temp/shot/`, taken after the last change;
2. answers written after them in `.temp/<name>-check.md`, where the name is the document's file name without `.md` (`design-check.md` for `docs/design.md`), to each question of the document's section "The check" — a list of questions under a heading of that name. A document without such questions needs the screenshots only.

The session is told what is missing and goes on.

Standards work through Even Keel's own plugin for sessions, [agent-bridge](../../plugins/agent-bridge), which every chain session gets, and reach Claude Code, Codex, Copilot and OpenCode sessions; on OpenCode the pull request is not held back. A project has none until you add them.

## Handoffs

A handoff replaces a session with a fresh one in the same folder: the old session leaves a note, and the new one starts from it. It happens on a usage limit, on a full context and when you ask for it.

### On a usage limit

A session that hit the usage limit is resumed a minute after the reset if its prompt cache is still warm and it runs in the same account folder. Otherwise it is stopped and a new session in the same folder takes the task over with a handoff prompt. An account that is signed out waits until it is ready again.

What you see:

- The session panel groups the limit messages, newest first, with earlier ones folded below; it names the account and the provider and shows the reset in your local time.
- When the included limit of a subscription is used up in the middle of a turn, Even Keel stops the session itself, so that it does not go on at extra cost. The chat then ends with a line that says so and when the limit resets; once another session has taken the task over, the line links to it. **Log** has an entry of the stop too.
- While the task's account has its limit used up, **New session** cannot be pressed: its tooltip names the account and the reset. The chain hands the task to a new session by itself once the limit frees up, and the button comes back as soon as a limits poll sees a free window.

What you can do:

- **Skip** the task: it works all along.
- Press the panel's settings button: it opens the project's **Settings** → **Sessions**, where **Profile and account** takes another account for the whole project. Or pick another profile or account for this task alone, under **Launch** on its card.

Switching the account in the header does not move a task that runs on another provider than the header's one.

### On a full context, or when you ask

The same handoff happens when you press **New session** on the page, and when a session ends its turn with a handoff note and a `CHECKPOINT:` line: the note is the session's last message, headed `# Handoff note`, and the fresh session gets it whole in its prompt. Even Keel's plugin asks for that note once the session has read 8M tokens in all: every request reads the whole context again, and by then a fresh session is cheaper. A session whose context is still under 150k is not asked, one that has not changed a file of the project yet is not asked by what it has read, and one whose context nears its window is asked earlier. The ring in the chat shows how much the session has read once it has changed a file. To go by the context's size instead, set **Checkpoint threshold, tokens** in the settings, for all projects or for one. A task already handed over three times is asked only from 300k of context.

**Checkpoint thresholds, % of the window** say how near its window a session's context may come: the first ask comes at most at 72% of the window, later asks at 85%, the hard limit of a task with many handoffs at 95%. A share only lowers a threshold, never raises it. Every ask also comes well before the agent would compact its context by itself: for Claude Code, which compacts about 32k tokens short of the window, at 173k at the latest with a 250k window and at 126k with a 200k one. The same holds for OpenCode with its own **Auto-compaction window** set, and for Codex: without one it compacts at 90% of the model's window, so on a 272k GPT model every ask comes at 199k at the latest. Where this brings a share down for Claude Code, the settings show the number in force under its field, such as "at most 173k". A threshold set in tokens by hand ignores the shares.

To leave a long session to the agent's own compaction instead, turn off **Handoffs by context size** in **Settings** → **Sessions**, for every project or in one project's settings: the plugin then never asks for a note because of the context, while the handoffs on a usage limit, **New session** and a note the session writes by itself work as before.

If the session writes `.temp/handoff.md` near the end of its turn but forgets the line, the plugin asks it to add it. In a project without git, whose tasks share one folder, each task's note is its own `.temp/handoff-<task>.md`.

When the project's sessions have Even Keel's tasks package, the note is not a file: Even Keel keeps it in its database and puts it straight into the next session's prompt, and a late note from a session already replaced never overrides the newer one. A handoff without a note (a usage limit, **New session**, a crashed session) carries the last steps of the old session.

## A turn that writes nothing

While a working turn writes nothing, the session card and the **New session** tooltip show its last write and when you can replace it:

- after five quiet minutes, you can interrupt it, with a confirmation;
- after thirty, it is taken for hung: **New session** needs no confirmation, and a chat reply stops the hung turn before going on.

New output resets the timer and drops an open confirmation. Nothing stops a silent turn by itself. This holds for Claude Code, Codex, OpenCode and Copilot; a session waiting for your answer is not a silent turn.

A Claude session whose turn has ended while a command it started in the background still runs says so instead of "working": the card's line and the chat's turn line read "Waiting for its background command" with the command. The drawer's status, **waiting on background**, has a tooltip with the command and the time it will be taken for hung: an hour after the transcript's last line.

## Hands off a stopped session

A session that asks a question or has a permanent failure is left alone: you answer it or move the task in the tracker yourself.

A temporary model overload is retried in the same session after 15 minutes, the wait doubling up to four hours while it keeps failing and starting over after a successful answer. The page shows "waiting to retry" and the next attempt's time. A chat answer or **New session** cancels that attempt; pausing the chain holds the retries.

You can skip a task, and a session that files a blocker for its task gets the task postponed until the blocker is done. When the blocker closes, or you undo **Skip**, a resting session is replaced with a new one carrying its handoff, and the prompt names the closed blockers. A session that meanwhile went back to work, is waiting on its own question or got a message from you is left to go on.

## Keeping a waiting session warm

A session waiting for your answer keeps its prompt cache only for a while: a Claude Code chain session for an hour on a subscription and five minutes on an API key (**Settings** → **Sessions** → **Prompt cache lifetime**, see [Which cache lifetime](#which-cache-lifetime)), a Codex session for half an hour. An answer after that pays for reading the whole context again, and the chain hands the session over to a new one rather than resume it cold.

**Keep the cache of a waiting session warm, hours** in **Settings** → **Sessions**, 2 by default, avoids that: shortly before the cache would expire, Even Keel asks a copy of the session for one word, so the next real turn reads the cache. 0 turns it off.

The copy writes nothing: the session, its transcript and its question stay as they were. The statistics count what the pings spent as part of the task's cost. The tip of the session's **Cache** shows until when it is warm, how many times it was renewed since the session's last answer and when last.

It covers the current session of each running chain that is not paused and not on a limit:

- a session waiting on a question, with answer buttons too;
- a session waiting to retry a temporary model error;
- the new session that took a task over after a usage limit;
- in pull-request mode, sessions waiting on their open pull requests;
- a Claude Code session mid-turn while it waits on a long command, or whose turn ended while a background command or agent still runs.

Never while the model is answering, never one whose cache has already gone cold, and never an OpenCode or Copilot session.

The pings stop after the hours you set, counted from the session's last answer, or once they would cost more than a cold start: after 20 pings on an hour cache, 12 on a half-hour or a five-minute one. A ping that misses the cache stops them for that session until the service restarts, and so do three failed pings in a row; an overloaded ping is just skipped. A restart picks the series up from the pings it recorded, so a session waiting across one stays warm. Each ping spends the account's limits.

### Which cache lifetime

**Prompt cache lifetime** is left to Claude Code by default: an hour on a subscription, five minutes on an API key, chosen again at every launch, so a chain that moves between the two gets the right one without a setting. On an hour, keep-warm pings only after about 55 minutes of quiet, at most twice in its 2 hours, and each ping only reads the cache.

Five minutes with keep-warm is cheaper than an hour at API prices, which is what an API key pays. Most of the saving is the price of the cache write: on Opus a five-minute write costs $5 per million tokens, an hour-long one $8, and writes are about a third of what a chain session costs. Over 10,300 answers of chain sessions, five minutes with keep-warm cost $432 at API prices; the same answers on an hour-long cache would have cost about $490, some 12% more. The pings among them cost about $2, and the cold rebuilds after a pause the pings did not cover $6.

The hour-long cache costs about $0.58 more per task on average even when the chain asks nothing. On top of that, a late answer to a question costs, at about 108k tokens of context on Opus:

| You answer after | 5 minutes with keep-warm | 1 hour |
| --- | --- | --- |
| up to 3½ minutes | nothing | nothing |
| 3½–47 minutes | the pings, up to about $0.26 | nothing |
| 47–60 minutes | about $0.80: the 12 pings ran out and the cache is written again | nothing |
| over an hour | about $0.80 | about $0.86: it went cold too |

A ping goes out every 3½ minutes; the 12th leaves about 42 minutes after the question, and the cache it read lives 5 minutes more. So five minutes loses only on an answer 47–60 minutes after the question; an answer the next morning costs about the same either way. Pick an hour when keep-warm is off, or when you usually answer 47–60 minutes later.

Five minutes saves money on an API key only. On a subscription it saves none of the usage limit: Anthropic does not publish how the limit counts a cache, but in [our month-long measure](../posts/cache-ttl-limits.md) it counted a five-minute write like an hour-long one, and with the pings a task on five minutes took about 5% more of the limit. That is why the default leaves a subscription on the hour.

The setting is for chain sessions only: a project chat always writes its cache for an hour, since nothing keeps a chat warm while you are away.

## Lean sessions

**Trim the tools** in **Settings** → **Sessions** starts chain sessions without claude.ai skills and plugins, and gives the rarely used skills that come with Claude Code only through `/name` (the list is **Hidden skills**), so their skill listing does not eat the context. The project's own settings still win, and the settings files stay untouched.

**Tools**, in the gear menu of the header, shows what sessions get, for one project or several side by side: what will not reach them, settings by level, and the skills and tools the last session actually saw.

A chain session works in a worktree made from the project's branch, so it gets the `.claude/settings.json` committed there, and the page shows that version. A file kept in `.gitignore`, never committed, or edited without a commit in the main checkout does not reach the sessions; the page lists it among the problems with what to commit. A project without git runs its sessions in its own folder and reads the files there.
