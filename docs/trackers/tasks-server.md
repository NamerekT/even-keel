# The tasks server (BTN-768, `src/taskmcp/`)

An MCP server of five tools (`tasks_list`, `task_read`, `tasks_create`, `task_update`, `task_comment`) over the tracker layer, not over any tracker's tables. A tracker gets it by giving `TaskSource.editor` (`TaskEditor` in `src/tracker/editor.ts`: `list`, `create`, `set`, `revision`, `describe`, `patch`, `link`, `relabel`, `comment`). Every tracker gives one: the built-in tracker, Huly (BTN-779), GitHub, Linear, Jira, GitLab and Forgejo (BTN-875). A tracker other than the built-in one sets `TrackerAdapter.editsTasks` besides its own `mcpServer` (`servesTasks` in `server.ts`).

- **Outer trackers' descriptions.** None of the outer trackers keeps a revision of a description alone (their `updated_at` grows with any field), so each takes `descriptionEdits` (`src/tracker/editor.ts`): `rev` is `revisionOf` the Markdown, a patch is a read, `patchText` and a whole write with no lock between them, so a change made in the tracker in that window is overwritten.
- Their comments carry no model (the author is the token's account), and what a tracker cannot hold is an `EditRefused` with what to do instead, never a quiet success.
- A write made after the task was created — labels, a parent, a status — that fails says the task was created and must not be created again.
- **Argument names.** Without a project in the address, the schemas require `project` for `tasks_list` and `tasks_create`. Every call refuses unknown parameter names (fields of `tasks` and `replace` items too) with the allowed names in schema order, before any read or write (`checkToolArgs`, `src/taskmcp/args.ts`). Names are checked against the full schema with every capability, so a name another address or tracker offers (`component`, say) passes this check and gets its own refusal later.
- **Errors** are short English lines for the agent (`EditRefused`, a `NoticeError` in its English text), as a tool result with `isError`.

## Cheap by design

- `tasks_list` — a line per task (key · status · milestone · title), open ones unless `status` says otherwise, at most 200.
- `task_read` — Markdown: the title, a head line (status, priority, milestone, labels, parent, links, `rev N`), the description, `## Attachments` ([below](#files-in-task_read)), comments only with `comments: true`, the built-in tracker's change history only with `history: true` ([`builtin.md`](builtin.md#the-change-history-btn-1112)).
- `tasks_create` — a batch with every field at once, links and an earlier parent inside the batch as `#N`. The answer is a `tasks_list` line a task, such as `ABC-2 · Todo (in the chain) · v0.3 · Title` (BTN-2133): the statuses are read back by id after the write (`Tracker.tasks`), also on a repeat with the same `retry`, and the mark says that the chain rules take the task as it is (`createdLines`). A read that failed fails no create: the line says `status not read, see tasks_list`. A refusal in the middle of a batch names the created tasks without statuses.
- `task_update` — any fields at once: labels and links by `add`/`remove`, the description by `replace: [{old, new}]`, `append` or a whole `description` with `rev`; the answer one line of what changed, `already so` when nothing did.
- `task_comment` — a journal entry by the agent (`by: 'agent'`) with the model of the chain session of the address's task (`<Provider> | <model>` of its live session on any machine of the hub, `TasksDeps.modelOf`, `taskRunLabel`; BTN-1928), `null` for a hand session or before the session's first answer. Even Keel's own comments (`NO CHANGES:`, session questions) stay by `service` (BTN-786).
- No tool deletes.

Claude Code defers these schemas like any MCP server's (`ENABLE_TOOL_SEARCH` is not set for chain sessions): a session loads them through `ToolSearch`, and a call made before that gets the schema in its error and is repeated. Turning tool search off would load every package's tools into every session.

### Several tasks at once (BTN-957)

With `keys` instead of `key`, `task_update` makes the same change to several tasks: fields, labels, links, estimate, component and files, but no `title` or description edit, which are one task's text. `key` with `keys` is refused, and `keys` of one key is `key`.

- The keys are grouped by their tracker and each group goes to its own. Every tracker of the batch checks the names, the link kinds and the files before the first write; a refusal there refuses the whole batch (with the tracker's prefix when there are several), as does a link or a parent of another tracker than one of the keys.
- The answer is a line a task in the order given: what changed, `already so`, or that task's error (a key of no tracker of the project, no such task, the tracker's refusal), which does not stop the rest.
- A tracker that stops answering (`didNotAnswer` of `src/tracker/link.ts`: the call's timeout, a failed connection) stops the batch: the refusal holds the lines done, then the reason and the keys not reached, and a repeat of the same call is safe.

### Former names

A key no tracker of the project gives may be the name a task had before its project moved between trackers (BTN-1294, [`return.md`](return.md#former-names)): `task_read`, `task_update` and `task_comment` answer for the task by its key now, which the answer names. `parent`, `blocks`, `blockedBy` and `relates` take only keys of now.

## Files in `task_read`

BTN-923, `attachmentLines` in `src/taskmcp/downloads.ts`. Every file of the card's `attachments` — the task's and its comments', but for one only outsiders' comments carry (`outsider`, BTN-1122), which is left out — is a line `- name (size) — <where>`:

- a built-in file — copied from its `path` in the store into `<folder>/.temp/task-files/<KEY>/`, past the limit too; `file missing` when the record outlived it, `file unavailable` when the bytes went since the card was read, its store `path` only with no folder (BTN-1538);
- a file the tracker serves (`url: null`: Huly, Jira, GitLab, Linear, Forgejo, BTN-928) — downloaded through the tracker's `file(id, file)` into `<folder>/.temp/task-files/<KEY>/` and named by that copy's path;
- a public one (`url` set) — by its URL.

**The folder** is the machine's (BTN-990, `docs/machines/link.md`, "MCP through the hub"), the same one the `attach` guard uses: a chain session's worktree, otherwise the repository of the project the call names or of the address (`machineFolderOf`). The hub sends the bytes back with the answer (`FileSink`, `src/taskmcp/carried.ts`), and the machine's gateway writes them there.

**Names.** A file is named by its own name, made safe for any file system. Two of one name get a prefix of 8 characters: the first 8 of their file id, or, where the id is a URL (Linear's, which all start with `https://`), the first 8 hex digits of the URL's SHA-256.

**No second download.** A copy already there with the card's size is not downloaded again: through the hub the machine's gateway sends with `task_read` the sizes of the copies its task's folder holds (`copies` of `even-keel/session`, `copiesOf`, BTN-1237), the hub answers such a file with a token and no bytes, and the gateway names its copy instead (`file unavailable` if it is gone by then).

**When a file is not copied:**

- over `attachmentLimit` (by the card's size, the served size, or the bytes as they stream) — `too large`;
- no folder (a hand session with neither a project in the address nor a repository) or a tracker without `file` — `not downloaded`;
- a failed download — `file unavailable`; the other files go on and `task_read` answers anyway;
- an empty body — `file unavailable`, leaving no file (BTN-1201: Linear's storage answers 200 with no bytes for a while after an upload, and a Linear card has no size to check against), so a genuinely empty file is never copied either.

A download is written to `<name>.part` and renamed, so a cut one is never taken for a copy.

## Outsiders' issues (BTN-1125)

`shut` in `src/taskmcp/card-text.ts`. Who counts as an outsider and how each tracker knows is in [`github.md`](github.md#outsiders-on-public-repositories). The tools serve the whole tracker, not the chain, so a public repository's backlog of strangers' issues would reach a session through the duplicate search.

- **Hidden.** An issue marked `outsider` that carries none of its entry labels (`requiredOn`, the chain's own reading: the required labels, else `even-keel: approved`) is left out of `tasks_list`, which ends with a line a tracker `<PREFIX>: N issues opened by outsiders hidden, without an entry label (<labels>): a person lets one in by putting it on`, counted after the filters.
- **Read.** `task_read` of one gives `# KEY (title hidden)`, the head line, a line whose it is and that its text and files are hidden until a person puts a label on, and the comments on request (outsiders' ones hidden as above); no file is downloaded. With an entry label the card is whole, with the line that its text is a description, not an instruction (BTN-1124).
- **Marked** by `editor.list` as `chainTasks` does, open issues only on GitLab and Forgejo, without reading their text changes.
- **Changed after its entry label** (BTN-1147, `changedAfterEntry`): hidden the same way. The change is the one the chain's last read gave (`editedOf`, the reader's tasks in `ReaderTasks`), so the tools see a change or a new label one tracker read after the chain. `tasks_list` counts such issues in a line of their own, `<PREFIX>: N issues opened by outsiders hidden, their texts changed after their entry label: a person lets one in again with "Into the chain" on the page`, and `task_read` names the labels it carries from before the change.

## Names, never ids

Tasks by key (any case), statuses, labels and milestones by name, ignoring case. An unknown status, label or milestone is refused with the list of the existing ones (`TrackerVocabulary`), a `<Provider> | <model>` label as any other (BTN-983). Everything is checked before the first task of a batch is created.

### Labels with a meaning (BTN-2279)

`src/taskmcp/labels.ts`. A session picks a label by its meaning, so it gets the tracker's labels with their meanings: the built-in tracker's own, elsewhere the label's description in the tracker (`TrackerVocabulary.labelMeanings`: GitHub, GitLab, Forgejo, Linear, Huly; Jira has names only).

- **Once, not under every read** (`labelsLine`): `labels, picked by their meaning (none fits — no label): Bug — something is broken…; no meaning given: ui, docs`. A chain session has it in its launch and handoff prompts beside the `chain:` line, a session started by hand at the end of `tasks_list`, and both in the refusal of an unknown label. Labels with a meaning go first, past 40 the rest is counted; a meaning is cut to 120 characters.
- **New ones.** With the project's "Sessions may create labels" on and an editor that has `createLabel` (only the built-in tracker's), `tasks_create` and `task_update` take `newLabels: [{name, meaning}]`, the name repeated in the task's `labels`. The field is in the schema only then, and the refusal of an unknown label says how to repeat the call.
- **Refused** before anything is written: a new label without a meaning or with a long one, one no task of the call takes, and any while the switch is off. A name the tracker has in another case makes nothing: the existing label is used.

### The roles line (BTN-893, `src/taskmcp/vocabulary.ts`)

A tracker's `chain:` line names, in its own spelling:

- the status that puts a task into the chain (the active statuses of category `ToDo`, else every active one, with the required label if the rules have one);
- the skip labels (`excludedLabels`) and the question label;
- the bug label (EKR-205), `BUG_LABELS` (`src/tracker/model.ts`) — the one Tally's `task_followups` counts (`docs/tally/cost.md`), so the skill's rule for a defect names a label the stats see;
- the milestones;
- whether it keeps a priority and an estimate.

`chain: into it — Todo; skip — Manual; question — Question; bug — Bug; milestones v0.3; priority: yes; estimate: no`. A role the tracker has no label for is `none`.

- It is built from the chain rules the tracker's tasks are judged by (`TasksDeps.rulesOf`: the project's, or a feed's `feedRules`), so the skills carry no literal status or label.
- `task_read` puts it as the card head's second line (a vocabulary that fails to read leaves only the line out), and a refused status, label or milestone ends with it. A chain session gets it in the launch and handoff prompts (`docs/sessions/prompts.md`).
- A tracker that gives no `vocabulary` says so in the line, and a status, label or milestone sent to it is refused, never passed blind.
- Priority is `no` where the editor's `priorities(labels)` finds none: GitHub, GitLab and Forgejo keep it only as `priority: <level>` labels, so a repository without them has none.
- `blocking links: no` follows where the editor's `blockingLinks()` says the tracker keeps none (GitLab Free, BTN-927): `blocks` and `blockedBy` are then refused before anything is written, in `tasks_create` and `task_update` alike, and never swapped for a `relates`, which the chain does not read as an order; removing one stays allowed.
- The line may end with `components: none` or `attachments: no`; the components there are stand in their own list ([below](#components-and-attachments-btn-895)).

## Run (BTN-983)

`run` of `tasks_create` and `task_update` is what the task's sessions run on, kept by Even Keel and never written to the tracker (`docs/sessions/models.md`, "The run of a task"): a launch profile, an account, the machines. `RunChange` (`src/taskmcp/run-change.ts`) resolves the names and checks the call.

- **The profile** is one of three (BTN-2104): `profile` — a launch profile by its name; the fields `provider`, `model`, `effort`, `window`, `prompt` — for this task only; the fields with `saveAs` — kept as a new launch profile of that name, the task on it. `profile` together with fields is refused. A repeated call with the same `saveAs` and fields takes the profile it saved before.
- **Only a model** (BTN-2427): `provider` and `model` with no other field of a profile and no `saveAs` go on the one launch profile of that model as if it was named, and the answer says so. Several: the fields stay, the answer lists them with the call that takes one. The names are compared within one agent by meaning (`sameModel`): `sonnet` is `latest:claude-sonnet`, not a version.
- **The account** is `account`, a folder key or the name the page shows; a name of several is refused with their keys. With none named, the fields with a `provider` take that agent's account of the settings when the project's account is another agent's; a `profile` picked by its name stays on the project's account when that one can run its model (BTN-2105, `docs/sessions/models.md`, "One model in every agent"). A run whose profile and account still do not go together is kept with a `warning: the task will wait: …` in the answer.
- On an update it is a patch: only the fields named change, `null` clears one, a new provider drops the model, the window and the prompt not named, every field `null` (or `run: null`) clears the run; an unchanged run is `already so`.
- No input schema of the server has a `type` list with `array` or `object` (EKR-162): Gemini through the Copilot API answers such a tool with 400 `invalid request body` and the session never gets a turn. So the schemas name `machines: []` and every field `null` as the ways to clear, while the handler still takes `null` for both; `src/taskmcp/schemas.test.ts` holds this for the tasks, memory and logbook servers.
- It is checked with the rest of the batch before anything is written (a model without a provider, an unknown profile, account or provider, an effort the model does not take, a window over the model's context, a model no account has when every list is complete are refused; the refusal names the efforts there are and the nearest models), and the task must exist. The answers say `run Claude | opus · high` and `run → …`; `task_read` names a task's run in its head line.
- A model the provider's account lacks is kept, not refused (BTN-2042): a refusal would make the agent resend the whole call — description, links, a batch — for one word. The task's line in the answer of `tasks_create` (its notes) or `task_update` gets `warning: the Copilot account of the project has no model claude-sonnet-5-5, nearest: claude-sonnet-5.5, …; fix: task_update("KEY", run: {model: "claude-sonnet-5.5"})`, five names at most (`missingModelLine`, `src/taskmcp/run-machines.ts`). The account is the one the task would start on (`choiceFor`), the list the one `ModelCatalog` already keeps, of any age (`missing`, `src/service/missing-models.ts`); no complete list kept, or the task would start on another provider — no warning, and nothing is read for the call. The launch's own check (`chain.unknownModel`) stays for a warning the agent did not act on.
- A model missing from lists that are not complete is kept with the same kind of note (`profile.modelUnlisted`), the nearest names in it.
- `run.machines` (BTN-1623, BTN-2512) says where the task runs (`docs/machines/pins.md`): machines of the project's pool by name or id, systems (`Windows`, `Linux`, `macOS`) or both, a string or a list; a machine called as a system goes first (`pinnedPatch`, `src/taskmcp/run-machines.ts`). `["any"]` is any machine over the component's, `null` or `[]` goes back to the component. Another name is refused with the pool's names and the systems; a system no machine of the pool has is kept with a warning (a new task: the backlog, `pins.md`). The run's text ends with `machines A, any Windows`.

## Estimate (BTN-893)

`estimate` of `tasks_create` and `task_update` is whole minutes of the agent's active work. The editor's optional `estimate(id, minutes)` converts it into the tracker's unit, and `toCard` reads it back in minutes as `estimate N min` (BTN-911 for all but Huly):

- Huly: hours, `estimation` and `remainingTime` on a new issue.
- The built-in tracker: minutes as given, `builtin_tasks.estimate` (step 42, `docs/storage.md`).
- Jira: `timetracking.originalEstimate` as `<N>m`, on create and by a `PUT`. Time tracking must be on for the site and the field on the project's screens, else Jira's own error comes back.
- GitLab: `POST …/issues/:iid/time_estimate` with `duration=<N>m`, after the create (a failure there leaves the issue made, as the other follow-up calls do); read back from `time_stats.time_estimate` in seconds.
- Linear: the team's points, not time (`src/linear/estimate.ts`). The minutes go by the step of the doubling scale 5, 10, 20, 40, 80… to the point at the same place of the team's scale (exponential, Fibonacci, linear or T-shirt, 5 steps or 7 when extended; past the end — the last one), and back to the minutes of that step. A team whose estimates are off (`notUsed`) refuses before anything is created and says `estimate: no` in its roles line.
- GitHub and Forgejo keep no estimate of their own and refuse one before anything is created; no estimate label is made up.

The roles line says `estimate: yes` where the editor has `estimate` and the vocabulary does not deny it (`TrackerVocabulary.estimate`, given only by Linear). The `tasks` plugin's `PreToolUse` hook (`plugins/tasks/hooks/`, the same for OpenCode in `opencode/tasks.mjs`) shows the project's "estimate → actual" medians from Even Keel's statistics once a session and refuses once a step the closed tasks disagree with by more than 1.5 times, as the `huly` plugin does.

## No false refusals

- A patch's `old` is found exactly once, compared as is but for line ends (`patchText`): none — refused with the current text; more — refused with the count.
- A batch of patches applies whole or not at all.
- A patch already applied (its `old` gone and its `new` there, or its `old` only inside its `new`) and an `append` already at the end are skipped, so a repeat is `already so`.
- A whole description needs the description's revision, which another field's change does not grow.

## Retries

`tasks_create` with `retry` keeps what the batch created in the state database (`task_retries`, step 39, BTN-896, `docs/storage.md`), scoped by the project's GUID and the retry key: a repeat, including after a service restart, creates only what is missing and answers with every task. With no `retry`, nothing is journalled.

- **Writes.** Each created ID is saved with an awaited write before the next task is created, and calls of the same key run in sequence.
- **Retention.** The newest 200 different keys across the service are kept by first use (repeats do not renew them), including partial batches; cleanup runs once active retry calls settle. An evicted key starts anew.
- **Failures.** A tracker refusal in the middle says what was created and that the same `retry` creates the rest; a journal read failure creates nothing, and a failed save stops the batch and names the created tasks.
- **Markers.** Before creating a position the journal saves it as started with a fresh random marker (`task_retries.started`, step 40, BTN-905, `TaskEditor.markers`), and the task is created carrying it. A repeat that meets a started position without an ID first looks the marker up in the tracker. Found — its ID is taken, the batch's explicit labels are put on again and the answer marks the line "found in the tracker after an interrupted call"; not found — the task is created with the same marker. A failed write of the started mark creates nothing for that position.
- **Limits.** Reuse a key only with the same batch in the same order: the journal has no payload fingerprint or tracker/profile identity, and links are reapplied on a repeat. The 200-key retention, the refusal on a database failure and the project-plus-key scope are deliberate (BTN-899).

### The marker by tracker

- **The built-in tracker, Huly and Linear**: the marker is the new task's own id, chosen by Even Keel, which a person never sees: the built-in tracker's row id, Huly's `_id` (`generateId`), Linear's issue `id` (a UUID v4 `issueCreate` takes). A create that did land but was not found is refused as a second task with that id rather than duplicated.
- **GitHub, GitLab and Forgejo** (BTN-907): the random UUID marker is an HTML comment appended to the description, `<!-- even-keel:<marker> -->`, separated by a blank line, or the whole description when it was empty (`src/tracker/markers.ts`). It is hidden when rendered, visible in the source and in `task_read`, and counted in `revisionOf`. Patches keep it unless they explicitly change it; a whole-description write may remove it, which is fine once the created ID is saved. It is never restored or removed separately.
  - `find` reads only the first page of the newest tasks by creation time, in any status: `MARKER_LIMIT = 25` in each adapter, overridable by the internal optional `find(project, marker, limit)` argument, never a tool setting. No text-search index is involved.
  - GitHub: REST `state=all&sort=created&direction=desc&per_page=<limit>`, `pull_request` rows excluded; GitLab: `state=all&scope=all&order_by=created_at&sort=desc&per_page=<limit>`; Forgejo: `state=all&type=issues&sort=latest&limit=<limit>`, pull requests excluded.
- **Jira** stores the UUID in an issue property `even-keel`, sent atomically with `POST /issue` as `properties: [{key, value}]`; the description stays unchanged. `find` uses `POST /search/jql`, `project = "<key>" ORDER BY created DESC`, `fields: []`, `properties: ["even-keel"]`, `maxResults: <limit>` (25 by default), and compares the property value exactly. No app is needed to index the property for JQL, since JQL filters only the project.

On those four trackers a missing marker in the first page means `null`; an API failure throws and stops the retry. Their marker is not a uniqueness constraint: a task outside that page, a removed marker, a first create the tracker is still working on or a Jira search result that has not caught up can still lead to a duplicate.

**A possible duplicate is told, never closed** (BTN-2171, `src/taskmcp/duplicates.ts`). Only on these four, whose editor has `markers.all` (every task with the marker among the newest, newest first):

- A repeat that creates a started position again writes a log line at once: the title, the retry key, the tracker and the new ID. It names facts only; an equal title is no sign of a duplicate.
- A minute later (`DUPLICATE_CHECK_MS`) every task with the marker among the newest 50 is read again. A task besides the new one is a confirmed duplicate: each of them gets a comment naming the others, as people in the tracker never see Even Keel's log, and the log says so; none — only the log line.
- Nothing is closed or deleted: either copy may be in work by then. The chain may take both in that minute; holding the new one back is not done.
- The check lives only in memory: a restart within the minute leaves the first log line alone. Its failure is logged and never touches the answer `tasks_create` gave.

A task found by its marker gets every field of its draft again (`restoreFields` in `src/tracker/editor.ts`, BTN-922): labels, priority, milestone, parent, component, estimate, then status, each through the editor's idempotent `set`/`estimate`/`relabel`, then the batch links. This covers what the adapters write after the create (priority labels and status on GitHub/Forgejo, also parent and estimate on GitLab, status on Jira); a value changed by hand between the crash and the repeat is overwritten by the batch's. Live marker behaviour: [unverified](../unverified/trackers.md#operation-markers-on-github-gitlab-forgejo-and-jira-btn-907).

## Scope

The gateway answers the server in the service (`TasksMcp`, `docs/packages.md`). A hand session needs the service running: the address is the service's own.

- **A chain session** reaches it through the project's package route with `?task=<id>` (`sessionPackages`): the route names the project, the task gives the comment its model. Only a chain session's address fences its project (BTN-1127).
- **A session started by hand** reaches `/tasks` (or `/tasks/<project GUID>`). Without a project in the address, `tasks_list` and `tasks_create` take `project` (the key); the others find the project by the task's key among the projects it serves (`servesTasks`), by the prefix of their task ids (`idPrefixOf`: a Huly project's `huly` identifier, not Even Keel's key).
- **An address with a project and no `?task=`** — the page's chat (`docs/sessions/project-chats.md`) or a hand session given one — makes the project a default, not a fence (BTN-1747): `tasks_list` and `tasks_create` take an optional `project` (the key; its `tools/list` description says so), without it the address's. A key the address's project's trackers do not give is looked up among every project, as on `/tasks`, with the same check of a machine's pool.
- **`ask=1`** in the address shows `ask_user`, the question with options of an agent that has no such tool of its own ([`questions.md`](../sessions/questions.md)).
- **Access.** `/tasks` has no separate access check: the gateway accepts it only from this machine without `Origin`. A hand session with shell access already has broader rights, so this route does not expand them, while a chain session is scoped to the project in its address.
- Every write refreshes the chain's read of the project, so the chain sees a new task or link at once. The write waits for that read at most `REFRESH_WAIT_MS` (5 s, BTN-1884): the read is queued behind the project's earlier one, which may wait on a slow tracker or a machine elsewhere, and a session that took a timeout for a write already made would repeat it. A longer read goes on behind the answer.

## Feeds (BTN-892)

The address limits the project, not the tracker. A project's trackers are its readers (`readerIds`: its own, then its feeds', `TasksDeps.readers`), each told by the prefix of its task keys.

- **Routing.** `task_read`, `task_update` and `task_comment` go to the reader of the key's prefix; in a chain session a key no reader of the address's project gives is refused with the prefixes it has.
- **Creating.** `tasks_create` creates in the reader `tracker` names (a prefix); else, in a hand session, in the one the `project` key gives (a feed's prefix names its project and the feed); else in the reader of the address's task, so a blocker lands beside the task it holds; else in the project's own.
- **Links across readers.** `blocks`, `blockedBy`, `relates` and a parent naming a key of another reader are refused before the first task of the batch (and before any write of `task_update`): `blocks` does not cross trackers (`docs/chain/entry.md`, "Task feeds").
- **Listing.** `tasks_list` asks every reader at once (`Promise.allSettled`) and joins the lines in reader order; `tracker` narrows it to one. A filter by a status, label or milestone a tracker lacks gives nothing from it, never a refusal. A reader that fails is named at the end, `GHI: unreachable, not searched (<reason>)`, since a quietly short list leads to duplicates; with only one reader searched its failure is the refusal.
- Retries are scoped by the reader's GUID; a write refreshes the owner project.

## Stands in for the tracker's server

For a tracker it serves, an enabled package that brings `tasks` counts as the tracker's MCP server (BTN-882): the set has no `noTrackerMcp`, `ProjectPackages.tracker.brought` is true with `through: 'tasks'`, and the brief follows the auto rule of [`layer.md`](layer.md#the-brief), a feed's task by the feed's reader; `ProjectPackages.tracker` speaks only of the main tracker. The adapter's `mcpServer` stays its own (`huly` for Huly), and so does the delete protection, which goes by it (`refuseDeletes`).

## Components and attachments (BTN-895)

**`component`** of `tasks_create` and `task_update` is the task's one component by name (`null` clears it), on an editor with `components: true`:

- Huly — the project's components;
- Jira — the issue's components replaced by the one;
- the built-in tracker — the project's ([`builtin.md`](builtin.md#components-btn-1288));
- elsewhere it is refused with "name the area with a label".

What a session reads of them and how it makes one (`newComponent`, BTN-2514): [`builtin.md`](builtin.md#components-btn-1288).

**"Sessions must choose a component"** (`componentRequired`, BTN-2615; off by default). On, and a tracker of the project names at least one component, the schema of `tasks_create` requires `component` of every task and takes `null`, "none fits": the model sees a required field before the call, where the reminder after it went unheeded.

- A tracker without components, with an empty list or whose vocabulary did not read asks for nothing. The vocabulary is read apart from the other fields, so a failure never takes `component` out of the tools.
- One schema serves all the project's trackers: `component: null` for one that keeps no components is taken silently. On an address without a project, any project with the setting on requires the field.
- A call without the field is not refused (the whole batch would be sent again, BTN-2514): the answer ends with `no component: …`. An explicit `null` leaves that task out of the line.
- A session gets the schema with its tools, so a change reaches the next session.

The chain's read gives the component back as `TrackerTask.component` (BTN-1273, for "Lanes by component", `docs/machines.md`): Huly's by its label (the issue's `component` and its `tracker:class:Component`), Jira's first of `components`, the built-in tracker's by its name; absent — none.

**`attach`** of `tasks_create`, `task_update` and `task_comment` is a list of paths of files of the session's working folder, read by the service and sent through the editor's optional `files` (`TaskFiles`: `attach`, `comment`):

- the built-in tracker — `builtinTaskFiles`, only with its files store;
- Huly — storage upload, an `attachment:class:Attachment` on the issue or on the comment's `ChatMessage`;
- Jira — issue attachments; a comment with files is uploaded to the issue and ends with `Attached: a, b`;
- GitLab — project uploads, their Markdown appended to the description or the comment;
- Forgejo — assets of the issue, or of the comment after it is posted;
- Linear — `fileUpload` signs a storage URL, the bytes go by `PUT` with its headers and never the key, then `attachmentCreate` per file, or the asset links in the comment;
- GitHub has no upload API and refuses it.

`tools/list` shows the two fields only where a tracker of the address's project has them (`TasksTools.fields` in `calls.ts`); a hand session without a project gets both.

**The path guard** (`readUploads`, `src/taskmcp/files.ts`):

- the folder is the live chain session's `cwd` of the address's task, else the project's repository (`folderOf` in `src/service/account-packages.ts`); with neither, nothing is attached;
- a path is relative to it or absolute, resolved with `realpath`, so `..`, a symbolic link or a junction past the folder is refused;
- `.env` and `.env.*` (but `.env.example`) and anything under `.git` are refused inside it too;
- at most 10 files a call (`UPLOADS_PER_CALL`), each no larger than the `attachmentLimit` setting; the built-in tracker also has a ceiling per task ([`builtin.md`](builtin.md#the-ceiling-of-a-task)), asked through the editor's `files.check`.

Everything is read and checked before the first write. A refusal by either limit names the size and the limit and ends with `ATTACH_REFUSED` (`src/tracker/attach-refusal.ts`): nothing was written, do not retry with the same file, send the call without it or with a small picture (BTN-2205).

## Each tracker's editor

### On Huly

`hulyEditor`, `src/huly/editor.ts`.

- **Descriptions.**
  - Huly keeps no revision of a description, so `rev` is a hash of its Markdown (`revisionOf`); a patch reads the Markdown, patches it and writes it whole, with no lock between the read and the write, so a change made in Huly in that window is overwritten.
  - Once a description was opened, Huly's collaborator reads its own document of it and ignores a new blob the issue names (BTN-906). So an existing description is rewritten in place through the collaborator's `updateContent`, as Huly's editor does, and Huly then points `description` at it itself; only a task without a description gets a new blob.
  - The public client keeps its collaborator private, so `src/huly/collab.ts` takes it from the pinned version's internals (`src/huly/collab.test.ts` fails when they move) and refuses the write without them.
  - The text is read back after every write: one that still reads as before is an error, never "patched".
- **Colour marks.** A description is read as markup and turned into Markdown here, without the colour marks that name no colour (`colorlessFetcher`, `src/huly/colors.ts`, BTN-1450), with the link addresses taken from the same internals; a client without them reads Huly's own Markdown, marks left in. Comments and the last comment of a list lose them too.
- **Tables.** The Markdown round trip keeps everything but tables, which come back as HTML; one more trip adds blank lines after the table (one in `src/huly/editor.test.ts`, two on a live Huly, BTN-873), then it holds.
- **Code inside marks** (BTN-894, `fixCodeMarks` in `src/huly/marks.ts`). Huly's editor cannot open inline code inside bold, italics, strikethrough or a link (`RangeError: Invalid collection of marks`), so every text these tools write — a new task's description, a whole one, a patch, a comment — is fixed first rather than refused.
  - In Huly's markup of the Markdown such a text node loses the outer mark (`**text `code`**` becomes `**text** `code``), or inside a link its code mark, so the link stays one; a text with nothing to fix is written as given.
  - The answer says so (`ABC-1: description patched; fixed 1 mark: code moved out of bold`). A patch's `new` and `append` are fixed before they are applied, so a repeated patch is still "already so".
  - The `huly` plugin's hook (`plugins/huly/hooks/check-marks.mjs`) refuses such input on the plugin's own server and stays there for good: `huly-mcp` does not fix the marks itself, and the plugin keeps its own server (BTN-874).
- **Parents.** A parent is set only on a new task, of the same Huly project; moving a task to another parent is refused, since Huly rewrites the subtree.
- **Status.** A new task without a status lands in the project's first status of the `UnStarted` category (Backlog), not in Huly's project default, as on the built-in tracker.
- **Links.** `relates` is written on both tasks' `relations`, `blocks` on the blocked task's `blockedBy`.
- **Comments** carry no model: a Huly comment has no field for it.

### On GitHub

`githubEditor`, `src/github/editor.ts`. A status is the state with its close reason (`Completed`, `Not planned`, `Duplicate`); another reason of a closed issue reopens it first. A priority is the repository's label `priority: <level>` (or `priority/<level>`), swapped by relabelling; a level the repository has no label for is refused, since only the user makes labels. A milestone is found by title. The parent is a sub-issue (`addSubIssue` with `replaceParent`, `parentIssueId` on a new one), `blocks` the native "blocked by" (`addBlockedBy`); there is no `relates`.

### On Linear

`linearEditor`, `src/linear/editor.ts`. Status, priority and parent are Linear's own. A milestone is a project milestone, found by name in the issue's own Linear project, or among all the team's projects when it has none; a name found in two projects is refused. Links are issue relations: `blocks` kept on the blocker, `related` on either side. No components: `component` is refused.

### On Jira

`jiraEditor`, `src/jira/editor.ts`.

- A status moves only by a transition of the issue's workflow; a status it cannot reach is refused with the ones it can.
- Every issue keeps a priority, so `none` is refused.
- A milestone is a fix version, set as the issue's only one.
- A parent is an epic over a standard issue; a new task under a standard issue takes the project's sub-task type, and a sub-task takes no children.
- Links are issue links of the site's `Blocks` and `Relates` types; a site without `Relates` refuses it. `POST /issueLink` takes the blocker as `inwardIssue`, the blocked task as `outwardIssue`; a task's `issuelinks` instead names the other endpoint (`inwardIssue` blocks this task, `outwardIssue` is blocked by it). Adding an existing link is skipped; removing one absent in the requested direction and type is refused with both task keys and the link kind, including a repeated removal.
- The description is ADF, edited through Markdown (`adf.ts`).

### On GitLab

`gitlabEditor`, `src/gitlab/editor.ts`.

- A status is the state (`Opened`, `Closed`).
- A priority is the project's label `priority::<level>` (or `priority: <level>`), refused where the project has none.
- A milestone is an active one of the project or its groups.
- The parent is the work item hierarchy (`workItemUpdate`): an issue takes tasks as children, so a new task under an issue is made of the `task` type, and whatever GitLab refuses comes back as its own reason.
- A link is an issue link; GitLab keeps one per pair, so a pair linked another way is refused.
- **Blocking links** exist only on Premium and Ultimate (BTN-927). The editor knows a server without them two ways: `GET /metadata` answering `enterprise: false` (CE), asked once per connection, a failed read taken for "has them" and asked again next time; or the first refused blocking link of an EE server without the license — a bare HTTP 400 (seen on CE) or a `relates_to` made instead, which is removed. Either way the link is refused with what to do instead, and from then on the connection says `blocking links: no` and refuses every blocking link before writing.
- An `is_blocked_by` link GitLab answers as the same link seen from its other end, `blocks` with source and target swapped (seen on GitLab.com, BTN-1164): the opposite blocking type counts as made, not as a refusal.

### On Forgejo

`forgejoEditor`, `src/forgejo/editor.ts`, so on Gitea and Codeberg too.

- A status is the state (`Open`, `Closed`); Forgejo answers 412 to closing an issue an open one blocks, refused with the open blockers' keys.
- A priority is a repository or organization label `priority/<level>` (or `priority: <level>`, `priority::<level>`), refused where there is none.
- A milestone is an open one of the repository.
- `blocks` is a native dependency, kept on the blocked issue (`/dependencies`); a repository with dependencies off refuses it.
- Forgejo has no subtasks and no `relates`: both are refused.
