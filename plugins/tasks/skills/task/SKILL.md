---
name: task
description: Working a task through Even Keel's tasks MCP server (any tracker of an Even Keel project) — recording decisions in the description, filing a blocker or a question, creating tasks, the closing comment and the merge. Load it when the prompt is a task id such as ABC-12 and the session has the tasks server's tools, or before creating such a task. Not when the session has only a tracker's own MCP server — that tracker's skills cover it.
---

# Working a task

The tracker is reached only through the `tasks` server: `tasks_list`, `task_read`, `tasks_create`, `task_update`, `task_comment`. There is no delete. Tools listed as deferred: load all five in one ToolSearch `select:` call before the first one. Labels, milestones and statuses go by name; an unknown one is refused with the list of existing ones — take a name from it, never invent one. Neighbour skill: `tasks:split`. A session with the tracker's own MCP server instead (such as `huly`) works by that plugin's skill (`huly:task`).

**The `chain:` line** names each tracker's roles, e.g. `chain: into it — Ready; skip — Manual; question — Question; bug — Bug; milestones v0.3; priority: yes; estimate: no`. "Into it" is the status that puts a task into the chain, "skip" the label the chain passes over, "question" the label of a question, "bug" the label of any defect (§5). The names differ from project to project and between a project's trackers, so this skill names none of them: take each from the line. It is in a chain session's prompt (one per tracker when the project has feeds), under the head of every `task_read` and at the end of every refused status, label or milestone. A role with `none` has no name in that tracker: leave it out. `priority: no` or `estimate: no` — that tracker keeps none; send the task without it. `blocking links: no` — no `blocks` or `blockedBy` there: name the order in the description.

**The `labels` line** gives the tracker's labels with their meanings: when to put each. It is in a chain session's prompt, at the end of `tasks_list` for a session started by hand, and in the refusal of an unknown label.

A project may read several trackers (its own and its feeds), each with its key prefix (`ABC-12`, `ABCGH-7`). A call on a key goes to that key's tracker; `tasks_list` searches all of them, `tracker: "<prefix>"` narrows it; `tasks_create` creates in your task's tracker unless `tracker` names another. Links and parents never cross trackers — name the other key in the description. A list line `<prefix>: unreachable, not searched` means that tracker was not searched: do not file a duplicate on its strength.

Even Keel runs the chain: it starts a session on the first open task, closes it when the branch lands in the main branch, cleans up and starts the next. The session does the task and merges; the rest is Even Keel's.

## 1. The task

- Started by Even Keel with the task's title and description in the prompt: do not `task_read` your own task. With only its key in the prompt: `task_read(key, comments: true)` first. Other tasks — `task_read(key)`, `comments: true` only when the discussion matters.
- Started by hand: `task_read(key)`. Calls without a project in the server's address name it: `project` is the key before the dash.
- **A task with a parent** (`parent <KEY>` in the `task_read` head, or the parents before the task in the prompt): its frame is in the parent, the task holds only its part and amendments to that frame — an amendment wins over the parent's text. The parent's `## Split` names the other children's parts: they are not yours. The parent is not in the prompt (a session by hand, the brief off) — `task_read(<parent>)` too, and up the chain while the head names one.
- Before any code: a blocking question (§3) and the size check of `tasks:split`.
- The task has no estimate and its tracker keeps one (`estimate: yes`) — set it now with `task_update(key, estimate: <minutes>)` (§5) before reading any code. Leave an existing estimate alone.

## 2. Where to work

- Started by Even Keel: the session already runs in the task's worktree on its branch. Do not create a worktree or switch branches. A handoff note named in the prompt is read first.
- Started by hand: the project's `CLAUDE.md` names the branch and the worktree.
- Commits follow the project's `CLAUDE.md`, otherwise `[ABC-12] Message`, naming only this task's id.
- **Do not move statuses.** Even Keel closes the task on the merge. Only when the user asks.

## 3. While working

- **Decisions go into the description** as soon as they are settled: `task_update(key, append: "## Decisions\n…")`, or `replace: [{old, new}]` for a section already there. `old` must occur exactly once — take a longer piece when it is refused. Never resend the whole description to add a line; a whole `description` needs `rev` from `task_read`. Keep the user's text as it is.
- **A blocking question** — no sensible way on without the answer: ask it before any code, with options, and fold the answer into the description. Ask with your question tool (`AskUserQuestion`, or `ask_user` of the tasks server) if you have one, otherwise as the last message of the turn: the question first, its options under it, then end the turn. The user is notified either way, and the notification shows how that message begins.
- **A question found mid-work** — do not stop: take the option cheapest to undo, finish, and file a question task (`tasks_create` with the "into it" status and the "question" label of the `chain:` line) with what was done and the alternatives. This task is merged either way.
- **Blocked by other work** — find or create the blocker (the "into it" status of the `chain:` line), link it in the same call (`blocks: ["<this task>"]`), comment here why it stopped, end the turn. Even Keel runs the blocker first.
- **An unrelated bug or idea** — a new task (§5), not a change in this one.

## 4. Finishing

1. Check that the task's labels still hold by their meanings: a question or an idea may have become ordinary work. Take off one that no longer does (`labels: {remove: [...]}`), never a "skip" label the user put on.
2. Commit to the task branch once the project's checks pass. A test that was already red before this session's changes does not hold the merge, but it is someone else's bug: find the task about it or file a new one (§5) and name it in the closing comment. Do not fix it in this task.
3. `task_comment(key, text)` — what was done, in a few lines. What is left undone becomes its own task, not a line in the comment. So does a check this system cannot make (§5, Machines), filed before the merge: `relates` to this task, never a child or `blocks` — they would wait for a machine that may not exist — and without asking the user. An attachment (`attach`) is optional: only when the result has to be seen and text is not enough. A picture first, a video only when the point is motion; only the final result, never every run, intermediate shots or logs. A refused file: send the comment again without it.
4. Copy what is worth keeping out of the worktree's `.temp/`, stop every background process this session started.
5. Merge in the main checkout: `git merge --no-edit <branch>`. Local changes there or another branch checked out — stop and report, never stash or reset. In PR mode the prompt's rule wins.
6. Started by Even Keel: leave the worktree, the branch and the push to it. A task that needs no change in the repository: no commits, clean `git status`, last line `NO CHANGES: <why>`.
7. Started by hand: `git worktree remove <path>` (never `--force`), `git branch -d <branch>`.

## 5. Creating tasks

One `tasks_create` call per batch, every field at once: `title`, `description`, `status`, `priority`, `milestone`, `labels`, `parent`, `blocks`/`blockedBy`/`relates`, `estimate`. Inside the call refer to another task of it as `#1`, `#2`; a parent must come earlier. Pass `retry` (any unique string): a repeat after a lost answer returns the tasks already created instead of duplicates.

The same change to several tasks (a milestone, a status, a priority, labels, links) is one `task_update(keys: [...], …)` call, never a call a task. It answers a line a task; a task that fails gets its own line and the rest go on. `title` and the description edits stay one task a call. When the call breaks off, repeat it as it was: a task already changed answers `already so`.

- **Status** — without `status` a task gets the tracker's default, and in the built-in tracker that is already the "into it" status: the chain may start it at once. A task too early to work on (an idea, a check by hand, an open question) gets its status named: one before "into it", such as the backlog; one no machine of the project fits (Machines) goes there by itself. The user says it goes into the chain now — the "into it" status of the `chain:` line. The answer gives each task's status, `(in the chain)` where the chain takes it: tell the user that one, never a guess, and never offer to move a task to where it already is.
- **Labels** — by their meaning, from the `labels` line. None fits — no label: ordinary development goes without one. A defect gets the "bug" label whether the broken work is finished or not. Where the tools have `newLabels`, a session may make a label together with its meaning, `newLabels: [{name, meaning}]` with the name in the task's `labels` too: only for a kind of task that will come again, never for one task.
- **Priority** — `high` for a bug that breaks current work or stops the chain; `medium` ordinary; `low` ideas and polish. Never `urgent` yourself.
- **Order** — `blocks` links, not prose. A blocker must not sit in a later milestone than the task it blocks.
- **Milestone** — the one of the task in hand for a bug or leftover found on the way; a later one for an idea. In another tracker than your task's, a milestone from that tracker's list (a refusal names it) or none.
- **Estimate** — minutes of your own active work: reading the area, the code, the checks, the merge — not a person's time and not the waits. One step of a doubling scale: **5** — a line or a config value; **10** — the usual task, one area with tests; **20** — several layers, or real digging first; **40** — rare: a new subsystem, a migration with several moving parts; **80** — run the size check of `tasks:split`. Agent minutes are not a developer's hours: a task a person needs half a day for is usually 10 or 20. Torn between two steps — take the lower. It is a guess; do not round it toward a safe number. Only where the `chain:` line says `estimate: yes`; the tools convert it into the tracker's unit.
- **Component** — only where the tracker's components are listed or the `chain:` line says `components: none`. Every task gets one when one fits by its description; where `tasks_create` requires `component`, send `null` for a task none fits. A component is a part of the project, not a kind of work (a label) or a version (a milestone). Where the tools have `newComponent`, make one, with its description, only for a part more tasks will come to, never for one task.
- **Files** — `attach` (also on `task_update` and `task_comment`) takes paths of files in your working folder, such as a screenshot in `.temp/`; it is absent or refused where the line says `attachments: no` — then name the file in the text.
- **Where to look** — a `## Where to look` section with files and symbols when you can name them honestly; a guessed pointer is worse than none.
- **Model** — the `run` field, only when the user named a model, a launch profile or an account: Even Keel keeps it, the tracker gets no label. Either `run: {profile: "<name>"}`, or the fields of one for this task alone, `run: {provider, model, effort, window, prompt}`, never both; `saveAs: "<name>"` beside the fields keeps them as a new launch profile, only when the user asked for one. The user named only a model and there is a launch profile for it — name the profile: it brings its window and prompt, bare fields have none. `run: {provider, model}` alone takes the model's one profile by itself; with several the answer lists them: pick the one the user meant. `account` names the account that pays. A model needs its provider; on `task_update` a `null` field clears it. An answer that says the task will wait means no session starts on that pair: fix it or tell the user. **Run by hand** — the "skip" label of the `chain:` line.
- **Machines** — set nothing when the work can be done and checked on any system. When it seems to need one (yours too), first see whether it can be checked without it: a container, CI, an emulator. If not, yourself, without being asked, by the first that fits:
  1. a component whose `(machines: …)` name that system — set the component, no `run.machines`;
  2. such tasks will come again and the tools have `newComponent` — make one with its `machines`, the system at the end of its name (`Server Linux`);
  3. else `run: {machines: ["Linux"]}` (`Windows`, `Linux`, `macOS`). A component worth making that you may not make — tell the user its name.

  Shared code checked on several systems is one task for the code and a check task for each system you cannot check here, never the code in copies. A phone, a bench or a video card is a machine, not a system: a component described so, else ask the user. No machine of that system in the project (the `machines:` line by the `labels` line) — set it all the same and tell the user. A machine by name — only when the user ties the task to it; `["any"]` is any machine over the component's, `[]` goes back to them.
- Write in the language the project's tasks are written in.

### A task on top of a finished one

A done task is not reopened: a defect in it, or work that is not what was asked, is a new task tied to it. Even Keel's stats count the defects against the original task.

1. **Find the original first** — the task whose work brought the broken or wrong thing: `git log -S '<code>'` or `git log -- <file>` at the defect and the task key in the commit, or `tasks_list` over the area. File only after that.
2. **Label** — the "bug" label of the `chain:` line on a defect; when everything works but it is not what was asked, a label only if one fits by its meaning.
3. **Link** — `relates` to the original in the same call; the original in another tracker — its key in the description.
4. **Not a follow-up** — a new feature on top of a finished task, or a gap in the rules (the task was done as it was written): never the "bug" label, a link only if useful.
5. **Original not found for sure** — the "bug" label on a defect all the same, no link; the candidates in a line of the description.
