# The built-in tracker: the copy and the switch

## The copy into another tracker (BTN-1073)

`src/tracker/export.ts` over `src/builtin/export.ts`. One neutral code on the target's `TaskEditor` alone, so GitHub, Huly, Linear, Jira, GitLab and Forgejo need nothing of their own. The target is opened by `connectExportTarget` (`src/tracker/export-target.ts`) from a profile, a place and a key, as the wizard's tracker step names them. After the copy the project moves to the target by [the switch](#the-switch-to-the-copys-target-btn-1074) below; the page's window is in `docs/web/transfers.md`. `ExportState` and `ExportTargetFields` live in `src/tracker/export.ts`, which the page may import; `src/builtin/export.ts` re-exports them.

### What is copied

- Every open task of the project (status category not `Won`/`Lost`). Closed ones stay in the built-in tracker; the launch log keeps their title and address.
- A task copied once stays in the copy, even when it is closed before a repeat.
- Run labels are not written: a task's run is Even Keel's (`task_runs`).
- **Status:** the target's status of the same `StatusCategory` — of the same name ignoring case, else the first of it (`statusFor`); In Review is `Active`. A target without the category gets the task with no status (its default), and the plan says so.

### The closed tasks too (BTN-1289)

With `ExportTargetFields.closed` (the window's switch "Move the closed tasks too", off by default, kept in `tracker_exports.closed_tasks` and fixed for a started copy, as the history switch) the copy takes every task, Done, Canceled and Duplicate ones too (`takes`, `ExportSource.closed`).

- A closed task goes by the same stages, parents first, and gets the target's status of its category, so the target creates and closes it on the day of the copy: no tracker takes a back-dated task.
- Its journal starts with Even Keel's entry `Created <YYYY-MM-DD HH:MM> UTC, closed <YYYY-MM-DD HH:MM> UTC in the built-in tracker.` (`datesEntry`; the closing time is the task's last status change, else its last update), counted in the plan's journal entries.
- The plan counts them in every tile and status row, so its `parent` and `links` losses keep only links to other projects, and their labels and milestones enter the vocabulary losses.
- The old task gets "Moved to" and its `tracker_export_tasks` row like an open one, so the moved links and Tally's key map cover it.

### The plan (`exportPlan`)

It writes nothing and gives:

- the tasks with their new status;
- `counts` of what moves (BTN-1290): tasks, journal entries (`ExportTask.comments`), attachments, `blocks`, `relates` (a pair once) and subtasks between the copied tasks, the distinct milestones and labels the target has. Each counts only where the target keeps it, so a kind it loses counts 0 here and stands in the losses;
- `statuses`: a row per status of the copied tasks, in the order of the categories, with how many have it and the target's status they get (`null` — its default);
- the losses by kind, below;
- `earlier` (BTN-1294): the tasks an earlier move left in the same place, absent with none ([`return.md`](return.md#another-copy-to-the-same-place)).

The losses:

- `priority` — the editor's `priorities` says no (e.g. no `priority: …` labels in a GitHub repository);
- `estimate`;
- `blocks` — `blockingLinks()` is `false` or no `blocks` in `linkTypes`;
- `relates`, `files`;
- `labels` and `milestones` the target's vocabulary (`src/tracker/vocabulary.ts`) does not have, named one by one: Even Keel never creates them, they are to be made in the tracker before the copy;
- `labelMeanings` (BTN-2279) — labels with a meaning that go to a target whose labels have no description (Jira), named one by one;
- `status`;
- `parent` — a closed parent is not copied;
- `links` — to closed tasks or other built-in projects; they stay on the old tasks;
- `markers` — the target finds no task by a marker, so a repeat after a failure mid-create may make a second copy;
- `history` (BTN-1112) — tasks with a change history, which no target takes as its own events.

### The history summary (BTN-1112)

With `ExportTargetFields.history` (the window's switch, kept in `tracker_exports.history_summary` and fixed for a started copy) each task with a history gets one more journal entry: Even Keel's comment "Change history" with a table of when (UTC), who, field, before → after (`historySummary`, `src/tracker/history-export.ts`), counted in the plan's journal entries. It is written from the token's account as every comment is: no tracker lets a personal token write as a bot, so a copy by a bot is a profile on the bot's token.

### The stages (`runExport`)

Each task's last stage is kept in `tracker_export_tasks` (step 49, `docs/storage.md`):

1. `pending` — the marker saved, the create may have happened.
2. `created` — parents first; a child's parent is the new key. `editor.markers.find` turns a `pending` row into its task instead of a second create, and that task gets every field of its draft again through `restoreFields`, as a `tasks_create` retry does, since the create may have stopped before its labels, priority, estimate or status (BTN-1192).
3. `linked` — `blocks`, `relates` between copied tasks; a repeat writes them again, a link already there is no error.
4. `attached` — `files.attach`, one by one.
5. `journaled` — each comment in order, starting "<who>, <YYYY-MM-DD HH:MM> UTC:" (`Person`, `Agent (<model>)` or `Even Keel`), because the target names the token's account as its author (`journalEntry`).
6. `marked` — Even Keel's `service` comment `Moved to [KEY](url).` in the old task, not written twice.

After `created` the copied tasks' labels get their meanings as descriptions where the target's are empty (`describeLabels`, [`layer.md`](layer.md#vocabulary)). A refusal is only logged; a rate limit is waited out as any other.

`done` counts the files or comments already written of the next stage, so a repeat goes on after the last one; only the window between a post and its save can repeat one comment or file. A finished copy to the same target creates nothing, unless an open task was filed since: then only that one is copied. Another target is refused once a row exists (`export.otherTarget`).

### A failed write

A failure that does not pass by itself, or one still there after the tries below, stops the copy; the project stays on the built-in tracker, the log gets the English line, the state the code `export.failed`, kept in `tracker_exports.failed` (step 73) until the next run, over a restart too. A start repeats it from where it stopped. The notice says where it stopped as the import's does ([`import.md`](import.md#where-a-transfer-stopped-btn-1455)): `runExport` wraps each stage (`read`, `create`, `links`, `attach` with the file, `journal` with the comment, `mark`) and the copy's check (`check`, no task). A copy out has no link to the task: its source is the built-in tracker.

### The tracker's rate limit (BTN-1190)

A rate limit is no failure.

- The adapters throw a refusal of it as `TrackerRateLimited` (`src/tracker/rate-limit.ts`, which also lists the headers read) with the time it names: GitHub, GitLab, Forgejo and Jira on HTTP 429 and on 403 that says the limit is spent, GitHub's GraphQL `RATE_LIMITED` and Linear's `RATELIMITED` too. Huly has no known limit. A `CreatedThenRefused` keeps the refusal as its `cause`, so `rateLimitOf` finds it.
- The run (`throughRefusals` in `src/builtin/export.ts`, for the start and "Repeat" alike) waits until that time and a second, or, without one, a minute, doubled at each refusal in a row that moved nothing on, up to 30 minutes, and runs again. The stages are saved, so it goes on from the same place, a `pending` task found by its marker.
- Meanwhile the copy counts as running, the lock holds and `ExportState.waiting` is the time it waits until (in memory; the window says "waits until HH:MM").
- **The pace.** An editor with `writes` (`WriteWindow[]`, `src/tracker/pace.ts`) gets each of the copy's writes held by `WritePace` so that no window gets more than its count. GitHub's `GITHUB_WRITES` are 60 a minute and 400 an hour, under the 80 and 500 of its secondary limits, so a large copy runs hours without a refusal. The other trackers have no pace and only wait out a refusal.
- **The count of the pace** is the profile's, since the limit is the token's: one `WritePace` per profile, its writes of the last hour kept in `tracker_writes` (step 112), so "Continue", "Repeat", a restart and another project's copy count them too (BTN-2827).
- **A wait of the pace** longer than a minute is said like a refusal: `ExportState.waiting` with `paced`, the window's words, a line in the log. A shorter one — all the minute window makes — is not.
- **Why the hour's window stays** (BTN-2827). The live copy of 2027-01-02 made some 750 writes in 21 minutes, its count then starting anew at each restart, and GitHub refused none. That is one run, not a promise: GitHub documents 500 an hour, and the token is the person's own, whose other writes count there too. The price is time, which the window now explains. Without the window the copy would still wait out a refusal, so dropping it is one line of `GITHUB_WRITES`.

### A passing failure (BTN-2826)

A timeout, the network, a 5xx or GitHub's internal failure of a GraphQL query ("Something went wrong while executing your query", HTTP 200) does not stop the copy either.

- Each editor says which of its refusals pass by themselves (`TaskEditor.transient`), by the same rule as its tracker's import ([`import.md`](import.md#a-transient-refusal-btn-1460)); without it every refusal stops the copy. No access, a wrong token and an archived repository stop at once.
- `throughRefusals` runs the copy again after 5 s, 30 s, 2 min and 5 min (`PASSING_PAUSES_MS`); the count starts anew once a row moved on, which a `pending` row saved again before a new create does not. After the last pause the failure stops the copy as above.
- The check and "Repeat" read every copied task, so such a read is asked again by itself, with the same pauses (`readingAgain`); its last refusal is a `SourceBusy`, not tried again by the run.
- `ExportState.retrying` marks such a wait, and the window says the copy tries again at HH:MM.
- A comment or file the tracker took while its answer was lost is written a second time, as after "Continue"; a task is found by its marker.

### A restart

A restart of the service breaks a run off. At the start `BuiltinExports.resume` (called from `wireServer`) starts again each copy that is unfinished and has no `failed`, as "Continue" would; one stopped by a failure waits for "Continue". A "Repeat" broken off goes on as a plain run, its check then counted again. A copy of a database before step 73 has no `failed`, so a copy stopped then goes on once at the first start.

### The lock (`exporting.ts`)

While a copy runs, every write of the project's tasks — the page's `builtin/*` commands (`answered` too) and the tasks server's (`builtinEditor`) — is refused with `builtin.exporting`. It holds only while the run goes on, in the service's memory: between a stopped run and its repeat edits are allowed, and an edit of a task already copied is not carried over.

### Routes

For the page (`routes.ts`, body `project`, `profile`, `place`, `key`, the switches `history` and `closed`):

- `builtin/export/plan` answers the plan;
- `builtin/export/start` answers the state at once, and the copy runs on in the service, whatever the tab does;
- `builtin/export/state` (`project`) answers `target` (with the copy's switches), `running`, `startedAt`, `finishedAt`, `progress` (tasks per stage), `total` (the open tasks, every task with `closed`, and those copied and closed since: the page's "N of M"), `failed` and `waiting`;
- `builtin/export/retry` (`project`) is "Repeat" (below).

### The old task's links (BTN-1075)

A card's parent, related and blocking refs and the page's task search (`builtin/search`) carry `moved` (`TaskRef.moved`: the new key and its address) for a task whose copy is through (`marked`), read from `tracker_export_tasks` by `movedTasks` (`export-store.ts`). The card shows "Moved to <key>" under such a link; the search adds it to the title.

### The prefix (`checkPrefix`, `src/builtin/switch.ts`)

The plan and the start refuse a target whose tasks would be named as the project's are now (`switch.samePrefix`) or as another project's or feed's (`switch.prefixTaken`), case aside, before anything is created, since the copy goes on only with the target it began with. Otherwise the old `ABC-5` and the new `ABC-5` would be one task in the launch log, the archive, the branches and Tally. On GitHub, GitLab and Forgejo the prefix is the key; on Huly it is the Huly project. The rest of the config's checks run on the moved project too.

### The check and the report (BTN-1291)

`checkExport`, `repairExport`, `checkMatched` in `src/tracker/transfer-check.ts`.

- **The count.** At the end of each run and after "Repeat" the service counts both sides again, a row per kind the target keeps: tasks, comments, attachments, links (with the parent), milestones, labels, components. A loss the plan named is not counted.
- **The sides.** "Here" is what the copy was to take (copied tasks and open ones not yet copied; the journal without the "Moved to" notes); "there" is read from the target's cards (`ExportTarget.read` = the adapter's `TaskSource.card`). A task counts no more there than it was to get, and a label or milestone only when all its tasks have it, so an extra comment or label hides no missing one; each row names the source's tasks short of it.
- **Kept.** The check is kept in `tracker_exports.checked` with the plan (`plan`, saved at the start), both in `ExportState.check`. A check that cannot read the target keeps the copy finished with `export.checkFailed` and no check.
- **"Repeat"** (`builtin/export/retry`): a task the target lacks goes back to `pending` and is created again; the rest get their missing links and parent, attachments and comments from where the target's end, labels, milestone and component.
- **The report.** At the switch the plan and the check are frozen into a `tracker_transfers` report (`TransferReports`, `src/builtin/transfer-store.ts`) while the source still lives. The event log gets `eventLog.transferMatched` or `transferMismatched` with a place on the Tracker tab and the report open. `builtin/transfers` (`project`) answers the project's reports, `builtin/transfer` (`id`) one report (`null` when gone).

## The switch to the copy's target (BTN-1074)

`switchTracker` in `src/builtin/switch.ts`, route `builtin/export/switch` with `project`; it answers `tracker`, `key` and `renamed`. It is the only way off the built-in tracker: `config.builtinLocked` and `config.trackerLocked` still refuse a change of the tracker in the settings.

### What it needs

- a finished copy (`switch.noCopy`) with every open task at `marked`, every task when the copy takes the closed ones (`switch.notCopied` names the rest; a repeat of the copy brings them);
- a check of it (`switch.noCheck`) that matched, or `anyway` — the page's "Switch without them" (`switch.mismatch`);
- a project the chain does not work on: no running or queued chain, no task the chain holds, no released or shelved task, no open pull request (`switch.held`, each as an item). The copy gives its tasks new ids, so their branches, worktrees and records would name tasks the new tracker does not have. The window links each task id it names to the task's card (`web/src/pages/heldTasks.ts`).

What a switch does with a live session is not decided yet.

### What it writes

The project's tracker, place (`trackerProject`) and key become the copy's target, through `ConfigStore.moveTracker` (`withTrackerMove`), and the project is linked to the copy's profile.

### What follows the tasks

- The dispatcher's saved order and skips (`Dispatcher.rename`) and the tasks' runs (`TaskRuns.rename`) follow by `tracker_export_tasks`: old id → new key.
- The history — launches, `closed_tasks`, `merge_closes`, handoffs, questions, mail — stays under the old ids; the same table links them.
- No worktree or branch is live then; folders of `left_folders` keep their old names and go as before.

### The old tasks and the order

The old tasks stay in the database with their "Moved to" note; the project reads them no more. The chain reads the new tracker in the same order: `blocks` and milestones came with the copy, the saved order with the switch (`src/e2e/builtin.test.ts`).

- A project without a saved order gets its computed one saved at the switch (BTN-1195): the target may keep no priority, and the copy numbers subtasks after their parents, so the same rules would order the new tasks otherwise.
- The saved order ranks the backlog too, by the same rules and after a hand-saved order (BTN-1199). A target without a Backlog status, such as GitHub, puts the former backlog into the chain, and unranked it would stand before the milestone as new tasks; a task the target keeps out of the chain drops out of the order at the next read.
