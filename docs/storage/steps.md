# Schema steps: the rules and the newer steps

## The rules

- **Versions.** Versions 1 and 2 were the SQLite file (`PRAGMA user_version`); the numbering goes on in PGlite from 3. The version is the one row of `schema_version`. `STEPS[n]` takes the database from version `2 + n` to the next one in one transaction together with the new version, so step N gives version N, and a step that fails leaves the old version and none of its tables. `DATABASE_VERSION` is `2 + STEPS.length`.
- **A newer database** than the code is refused before anything is written: `storage.newerDatabase`, the blocked page (`src/start.ts`). So is a SQLite file of a version above 2.
- **Never edited.** A step is never edited or removed once merged. A schema change is a new step and a new frozen sample.
- **What an entry leaves out.** Unless its entry says otherwise, a step changes no file schema, its new tables start empty, a new column is null on the rows from before, and its frozen sample `test/fixtures/database-v<N>/even-keel.sql` holds the tables and rows of version N. The test an entry names checks the sample and the step over the sample of N − 1; an entry says what its sample holds only when that is the point. A step's columns mean what [the table](database.md#the-tables) says.
- **The tests of every sample.** `src/storage/database-schema.test.ts` compares every schema with its frozen sample (columns, indexes, constraints); `database.test.ts` and `database-settings.test.ts` migrate and read every PGlite sample whole (the settings and profiles also through a backup); `database-sqlite.test.ts` imports the SQLite samples `database-v1/` and `database-v2/`. They share readers in `database.fixture.ts`. A test of one step opens the database with `STEPS.slice(0, n)` rather than all steps, so a later step does not break it.
- **File schema versions** are another number: `SCHEMA_VERSION` (`src/storage/schema.ts`) versions the config's format (the imported file, `config-export`/`config-import`) and the files that stay ([`files.md`](files.md)). A change of a file format is a file schema version, a migration in `src/storage/migrations.ts` and a sample `test/fixtures/schema-v<N>/`; they are listed in [`steps-older.md`](steps-older.md#file-schema-versions).

## The machine database's steps

The machine's own database `state/machine/` has steps of its own (`MACHINE_STEPS`, `src/link/machine-store.ts`), under the same rules and numbered after the SQLite versions too: machine step k gives version k + 2. Its frozen samples are `test/fixtures/machine-v<N>/machine.sql`. What the tables hold is in `docs/machines/link.md` ("The stores") and `docs/machines/seam.md` ("The machine's stores").

1. The link's `outbox`, `commands` and `consents` (BTN-988).
2. `identity`, the connection token, the hub elsewhere and the folder of projects (BTN-1216).
3. `account_limits`, `account_settings` and `machine_state` (BTN-1246). The first start of the version moves the rows of the hub's two tables and `cli.downloaded` (`importMachineStores`) and marks it with `stores.imported`; a machine database made anew (lost, or out of step) takes them again as they were at the move. Test `src/machine/state.test.ts`.
4. `global_accounts`, `key_organizations`, `management_keys`, `left_folders` and `context_windows` (BTN-1250), version 6. They are moved under a marker of their own, `stores.hostImported`, so an installation past step 3's move still gets them; `cliCheck.history` and the pending `accounts.adoptLegacy` come with them, and the local CLI choices are kept as `cli`. `key_spends` and `task_retries` stay the hub's: the first receives deduplicated `key.spend` events, the second belongs to the hub's tasks server. Sample `machine-v6`; tests `src/machine/schema.test.ts` and `state.test.ts`.
5. `tally_files`, how far the machine's Tally collector has read each transcript (BTN-1280, `docs/tally/collector.md`, "Machines elsewhere"), version 7. Sample `machine-v7`.
6. `project_roots`, the machine's folders of projects and which one is the main (BTN-2126), version 8: the `root` of `identity` moves into it. Sample `machine-v8`.
7. `account_settings.shared`, which written keys of an account folder's `settings.json` came from the global file or the account's layer (BTN-2782), version 9. The hub's old `account_settings` table, the source of step 3's move, has no such column. Sample `machine-v9`; test `src/machine/schema.test.ts`.

The machine database is outside the hub's backups: a backup restored elsewhere brings those rows only as the hub's old tables held them at the move.

## State steps 51 and later

- **Step 51** (BTN-988): `machines` and `machine_commands`, the hub's side of the hub ↔ machine link (`docs/machines.md`). Test `database-machines.test.ts`, with the store.
- **Step 52** (BTN-1216): `project_machines` and `machine_tasks` (`docs/machines/pool.md`, "Tasks to machines"). The first start fills the pool with the installation's own machine and names it in `service_state` (`machines.own`); that is no step, since it needs the machine's database too. Test `database-machine-tasks.test.ts`: the step, the own machine on the sample of step 51 and the assignments.
- **Step 53** (BTN-1046): `handoff_notes`. Test `database-handoff-notes.test.ts`, with the refusal of a write from a session other than the task's newest launch and the project's removal.
- **Step 54** (BTN-1029): `memory_records`. The hub's memory folders were taken into it at the first call or prompt of each project; since BTN-1646 it is only read ([the table](database.md#the-tables)). Test `database-memory.test.ts`.
- **Step 55** (BTN-1242): `machines.invite_expires`, `joined_at` and `about`. Test `database-machine-join.test.ts`, with the store's join.
- **Step 56** (BTN-993): `machines.capacity`; null reads as 1, so rows of a copy made before the step go in. The own machine's capacity stays `parallel`. Test `database-machine-capacity.test.ts`. With no step, the launch log's `extra` gains `machine`.
- **Step 57** (BTN-1270): `task_moves`. Sample: one move launched, one not. Test `database-task-moves.test.ts`, with a move kept over a reopening.
- **Step 58** (BTN-1271): `project_machines.folder` (`docs/machines/page.md`, "The pool on the page"). Test `database-pool-folder.test.ts`.
- **Step 59** (BTN-1272): `machines.color` (`docs/machines/page.md`, "The machine's page"). Test `database-machine-color.test.ts`.
- **Step 60** (BTN-994): `project_machines.settings` and `after_green`; old rows: the project's values, nothing run yet. Test `database-machine-settings.test.ts`.
- **Step 61** (BTN-1251): `mailbox.machine_id`, so that one machine's cleanup of old settled messages leaves the others' alone; old rows go with any machine's cleanup, since one machine wrote them all. Test `database-mail-machine.test.ts`.
- **Step 62** (BTN-1284): a `mailbox` row is keyed by its machine and its number (the unique index `mailbox_key` on `coalesce(machine_id, '')` and `id`), no longer by `id` alone with a counter: two machines restored from the same rows would give the same numbers. Old rows keep their keys; the own machine takes those without a machine at its start (`adoptMail`). Sample: the laptop's message of the server's number. Test `database-mail-key.test.ts`.
- **Step 63** (BTN-1230): `chats` and `chat_choices`. It took the database over 50 tables, which made `rowsOf` build one object per 40 ([`database.md`](database.md)). Sample: an active chat with its session, one not started, one archived with its successor. Test `src/chats/store.test.ts`.
- **Step 64** (BTN-1232): `chats.previous` and `chats.pending`. Sample: a chat with its prompt pending and no session, and the archived one it goes on from. Test `src/chats/store.test.ts`.
- **Step 65** (BTN-1112): `builtin_history`, the change history of the built-in tracker's tasks and milestones, a row a field: `project_id`, `task_id` or `milestone_id`, `at` (ISO), `author` (`person`, `agent`, `service`), `model` (an agent's `<Provider> | <model>`), `author_name` (the original author of an imported change), `field`, `before`, `after` as text; a description keeps only its difference, JSON of `DiffLine[]` in `after`. Never pruned; a task's rows go with the task (`remove`), a project's with the project (`forget`). Tasks before the step have no history. Also `tracker_exports.history_summary`: the copy adds the history as one comment a task. Test `database-builtin-history.test.ts`. How the history is written and shown: `docs/trackers/builtin.md`.
- **Step 66** (BTN-1288): `builtin_components` — `id`, `project_id`, `name` (unique in the project ignoring case: the index `builtin_components_name` on `lower(name)`), `description` (Markdown, `''` by default), `created_at` (ISO). `builtin_tasks.component_id` names a task's one component, `on delete set null` (deferred, so a deletion that first moves the tasks to another component writes inside one transaction); `builtin_history.component_id` keeps a component's own changes after it is gone. A project's components go with the project (`forget`). Test `database-builtin-components.test.ts`.
- **Step 67** (BTN-1287): `builtin_milestones.description` (Markdown, `''` by default), `status` (`planned`, `active`, `completed`, `canceled`; `planned` by default, a check constraint), `closed_at` (ISO, set when the status turns `completed` or `canceled`, cleared when it turns back) and `created_at` (ISO; filled from the milestone's `created` history row, so a milestone made before the history keeps null). Test `database-builtin-milestones.test.ts`.
- **Step 68 and file schema v41** (BTN-1354): the shared `context.window` setting goes; the warning and danger thresholds stay. Samples `database-v68/` and `schema-v41/`; test `database-context-setting.test.ts`.
- **Step 69** (BTN-1291): `tracker_exports.direction` (`export` or `import`, `export` by default, a check constraint), `plan` (the `ExportPlan` JSON as the person saw it at the start; null for a copy made before) and `checked` (the last `TransferCheck` JSON; null until a check or after a failed one); `tracker_transfers`, one report a transfer frozen at its switch — `id` (`transfer-<uuid>`), `project_id`, `direction`, `tracker`, `place`, `key`, `source_key`, `closed` (the closed-tasks switch; `false` in reports frozen before step 72), `history`, `started_at`, `finished_at`, `switched_at`, `plan`, `checked`, `matched`, the index `tracker_transfers_project` on (`project_id`, `switched_at`). Reports are never pruned; `forgetProjectRows` drops them with the project, the backup keeps them. Test `database-transfers.test.ts`. What they hold: `docs/trackers/copy.md`, "The check and the report".
- **Step 70** (BTN-1413): `warm_pings`. Tally copies the new ones at each run (`docs/tally/cost.md`, "Limit share"). Test `database-warm-pings.test.ts`.
- **Step 71** (BTN-1405): `builtin_comments.author_name`, the source tracker's name of the person an imported comment came from; `tracker_imports`, one row a project's import into the built-in tracker under way — `project_id` (the key), `tracker`, `place`, `key`, `started_at`, `finished_at` (null until a run ends), `authors` (the plan's choices, JSON), `plan` (the `ImportPlan` JSON as the person saw it at the start), `checked` (the last `TransferCheck`, null until one); `tracker_import_tasks`, a source task a row — `project_id` and `task_ref` (the source's id, the key together), `number`, `stage` (`created`, `linked`, `attached`, `journaled`, `done`), `done` (the files or comments of the next stage written), `files` (JSON, the sha256 of each attached file by its source key), `changes` (the change-log entries written), `at`. Both go at the switch (the report keeps the plan and the check) and with the project (`forgetProjectRows`). Test `database-imports.test.ts`. What they hold: `docs/trackers/import.md`.
- **Step 72** (BTN-1289): `tracker_exports.closed_tasks`, the window's switch "Move the closed tasks too", fixed at the copy's start; null — a copy begun before, which takes the open tasks only. Test `database-export-closed.test.ts`; what it changes: `docs/trackers/copy.md`.
- **Step 73** (BTN-1190): `tracker_exports.failed`, the notice JSON (`code`, `params`, `detail`) of the failure that stopped the copy's last run; null — it did not stop on one, or a run since cleared it. At the service's start a copy unfinished and without it goes on by itself (`BuiltinExports.resume`). Test `database-export-failed.test.ts`.
- **Step 74** (BTN-1432): `tracker_import_tasks.seen`, JSON `{ at, comments, changes, files }` — the task's time of change in the source and its counts there at the import's last check; null — not checked yet, or the tracker gives no time, and the switch's last pass reads the task again. With no step, BTN-1457 adds `filesByKey: true` to it: a row without it counted files by record, and the switch's check reads its task again (`docs/trackers/import.md`). Test `database-import-seen.test.ts`.
- **Step 75** (BTN-1474): the indexes `builtin_tasks_parent` on `builtin_tasks (parent_id)` and `builtin_relations_to` on `builtin_relations (to_id)`. `readTasks` counts a task's subtasks by `parent_id` and reads its relations by `from_id` or `to_id`; without the first index every task of a list scanned the whole table (a list of 2589 tasks: ~600 ms → ~100 ms). Test `database-builtin-indexes.test.ts`.
- **Step 76** (BTN-1498): `tracker_profiles.hand_sessions`, `true` on every row before it (`docs/trackers/profiles.md`). Sample: its Huly profile hidden. Test `database-profile-hand-sessions.test.ts`, with the round trip.
- **Step 77** (BTN-1581): `chain_lists.list` may be `landings` — `ChainState.landings`, the landings of tasks into the main branch of the project's remotes that have not gone through (`docs/chain/worktrees.md`, "Landing"): the rounds, `resolving`, a message not delivered yet, `waitingRemote` with the failures and the next try. Sample: one landing of a task. Test `database-landings.test.ts`, with the round trip.
- **Step 78** (BTN-1623): `task_runs.machines`; null — any machine, as every run before. Test `database-run-machines.test.ts`, with the round trip.
- **Step 79** (BTN-1618): `people`, `access_tokens` and `passkeys`, step 1 of BTN-502 with the owner alone. The tables start empty: the owner is made at the start, since a copy inserts its source's rows into a database these steps made. Sample: the owner, two tokens (one revoked), a passkey. Tests `database-access.test.ts` (with the copy) and `src/access/store.test.ts` (the owner, the lookup by the secret, the revoke).
- **Step 80** (BTN-1619): `access_tokens.key_mark` (`keyMarkOf`, never the key); null on every token before. From here the page's sign-in reads and writes the three tables (`docs/web/sign-in.md`). Sample: a key's token and a passkey's. Test `database-key-mark.test.ts`.
- **Step 81** (BTN-1631): `access_tokens.passkey_host`, so that the devices list tells two browsers of one kind apart; null on every token before. Test `database-passkey-host.test.ts`.
- **Step 82** (BTN-1655): `device_invites` and `access_tokens.invite_id`. Sample: three tokens, one by invitation, and three invitations. Tests `database-invites.test.ts` and `src/access/invites.test.ts` (the flow).
- **Step 83** (BTN-1656): `sign_in_on`, empty: a hub upgraded without the key asks nobody until its first "Let in". Test `database-sign-in-on.test.ts`.
- **Step 84** (BTN-1661): `page_origins`, empty: the hub learns its outside origins from the next requests. Test `database-page-origins.test.ts`.
- **Step 85** (BTN-1588): `closed_tasks.milestone`, `priority` and `labels`; rows archived before keep null (no milestone, `none`, no labels on the page). `closedTasks` reads the table by `*`, so the samples before the step read through it too. Sample: a GitHub task with a milestone, a priority and a label. Test `database-archive-milestones.test.ts`.
- **Step 86** (BTN-1696): `chats.packages` and `chat_choices.packages`; null reads as no choice of their own. Sample: a chat and the project's choice with a package on and one off. Test `src/chats/store.test.ts`.
- **Step 87** (BTN-1710): `chat_choices.machine_id`; null reads as none. Test `src/chats/store.test.ts`.
- **Step 88** (BTN-1774): `chats.name`. Sample: an active and an archived chat with a name. Test `src/chats/store.test.ts`.
- **Step 89** (BTN-1784): `badge_translations.prompt`; a row before the step is of the first prompt: its title is asked again and shown until the new answer, its `NONE` is kept (`docs/badge.md`, "English titles"). Sample: a title of version 2. Test `database-badge-translations.test.ts`.
- **Step 90** (BTN-1776): `chats.handover`, sent with the user's first message and cleared once the session is launched (`docs/sessions/project-chats.md`, "Early, from the ⋯ menu"). Sample: an active chat with a hand-over and the archived one it went on from. Test `src/chats/store.test.ts`, over the older samples.
- **Step 91** (BTN-1891): `access_tokens.revoke_reason`, `idle` for a token signed out after 90 days unseen, null for any other revoke (`docs/web/sign-in.md`, "An idle token ends"). Sample: a fourth token signed out as idle. Test `database-access.test.ts`.
- **Step 92** (BTN-2032): `leak_choices`, what the "Connected but barely used" window chose for a project's MCP server or skill — `project_id`, `kind` (`mcp` or `skill`), `name`, `choice` (`postpone`, `keep` or `off`, a check constraint) and `at`, the moment of the choice; the key (`project_id`, `kind`, `name`) (`docs/stats/leaks.md`, "Connected but barely used"). Sample: a postponed MCP server, one turned off and a kept skill. Test `database-leak-choices.test.ts`.
- **Step 93** (BTN-2075): `asked_secrets`, a secret a session asked for and the person gave on the page — `project_id`, `name`, `value`, `scope` (`chat`, `task` or `project`, a check constraint), `owner` (the chat's or the task's id; null for `project`) and `created_at`; the key (`project_id`, `name`) (`docs/sessions/secrets.md`, "Lifetime"). `forgetProjectRows` drops them with the project; `config-export` never reads them. Sample: one secret of each scope, fake values. Test `database-asked-secrets.test.ts`.
- **Step 94** (BTN-2076): `asked_secrets.package` and `key`, the package and the key pool's variable a secret is for (`docs/sessions/secrets.md`, "A package's key"); null for any other secret, so rows of a copy made before the step go in. Sample: the chat's secret of 93 as the key `PHOTOS_API_KEY` of the package `photos`. Test `database-asked-secrets.test.ts`.

### Launch profiles

- **Step 95 and file schema v42** (BTN-2104): `models`, `modelPrompts` and the three auto-compaction windows go; launch profiles take their place (`docs/sessions/models.md`, "Run profiles"). `task_runs` gets `profile`, `context_window`, `prompt`, `account_provider` and `account`.
  - **Two halves.** An OpenCode model depends on the provider its account's folder is signed in to, which SQL cannot see. So the step puts the old rows aside in `service_state` as `profiles.pending`, and the start makes profiles of them (`movePendingProfiles`, `src/settings/pending-profiles.ts`) in one transaction that drops the mark: a start that fails on the way does it again. A database the config was never moved into has no mark; its file goes through the v42 migration. Both use `profilesMove` (`src/storage/profiles-move.ts`).
  - **What it makes.** Every session starts as before: the model, the window and the matching prompts that Even Keel and each project ended up with become a named profile, each combination once, and so does each other model of the shared settings. A project names a profile and an account only where they differ from the shared ones; a task's run keeps its fields as an unnamed profile, with the account its agent had in the project. One thing changes: a task whose agent has no account waits (`chain.noAccount`) instead of running on the project's agent.
  - **The names** (`movedNames`, BTN-2114): the agent and the model without its route, `OpenCode | deepseek-v4.1-flash-free`. Profiles that would share a name get after ` · ` what tells them apart: the model's route, then the window (`300k`, `1M`), then the first words of the prompt; what is still the same gets a number. Names given by an earlier version stay.
  - Samples `database-v95/` and `schema-v42/`; tests `database-profiles.test.ts`, `profiles-move.test.ts` and `src/service/launch-profiles.test.ts`.

### The chain's lists

- **Step 96** (BTN-980): `chain_lists` takes the list `stops`, a project's stop blocks (`docs/chain/stops.md`). Test `database-stops.test.ts`.

### What a kept secret is

- **Step 97** (BTN-2190): `asked_secrets.label` and `service`, what the session called the secret and the service it is for (`docs/sessions/secrets.md`, "Kept already"); null on a secret given before the step. Sample `database-v97/`: the task's secret of 93 with both, the chat's with a service alone, the project's with neither. Test `database-asked-secrets.test.ts`.

- **Step 100** (BTN-2210): `asked_secrets.origins`, a JSON list of the origins a person let a session's browser type the secret on (`docs/browser/secrets.md`); `[]` on a secret given before the step. Sample `database-v100/`: the task's secret of 93 with two addresses. Test `database-asked-secrets.test.ts`.

### Whose an attachment is

- **Step 98** (BTN-2205): `builtin_files.by_session`, true on a file a session attached to a built-in task: only these count toward the task's ceiling (`docs/trackers/builtin.md`, "The ceiling of a task"); false on every file from before the step. Sample `database-v98/`: ABC-1 with a file of each kind. Test `database-files.test.ts`.

### What a label means

- **Step 99** (BTN-2279): `builtin_labels.meaning`, when to put the label, and `by_session`, true on a label a session made until a person saves it (`docs/trackers/builtin.md`, "Labels"); a label from before the step has no meaning and is no session's. `builtin_history.label_id` holds the label a change is of. Sample `database-v99/`: the `Bug` label without a meaning and a session's `Spike` with one and its history. Test `database-builtin-labels.test.ts`.

### The order of the chats

- **Step 101** (BTN-2271): the new table `raised_moments`, the moments the places in the chats' list and the search go by; a chat not archived starts with its `last_at`, so the update moves no card. Sample `database-v101/`. Test `database-raised-moments.test.ts`.

### The way back to the built-in tracker

- **Step 102** (BTN-1294, `docs/trackers/return.md`): the new table `builtin_former_names` — `project_id`, `tracker`, `place`, `number` (the key of all four), `name` (indexed), `task_id` (the built-in task's row, no foreign key on purpose), `present` (still there when the project came back), `at`; `tracker_imports.return_key`, the key a project coming back gets, null on an ordinary import; `tracker_import_tasks.base`, JSON of what a returned task was before; the stage `pending` of `tracker_import_tasks`, a number given and no task yet. Sample `database-v102/`. Test `database-former-names.test.ts`.

### The offer of the browser for a local site

- **Step 103** (BTN-2225): the new table `site_offers`, empty at the update: the chat that showed a project's hint and whether it was closed for good. Sample `database-v103/`. Test `database-site-offers.test.ts`.

### The size of an attached picture

- **Step 104** (BTN-2255): `builtin_files.width` and `height`, pixels as a browser shows the picture (`docs/trackers/builtin.md`, "The size of a picture"); null — not read yet, as on every file from before the step; 0 — read, and the file has none. Sample `database-v104/`: one picture with its size, one not read. Test `database-files.test.ts`.

### Several people on one hub

- **Step 105** (BTN-2299, `docs/web/rights.md`): `people.owner`, true on everybody from before the step; the new table `project_roles`, empty at the update; `access_tokens.rights` goes, since a token acts with its person's rights. Sample `database-v105/`: the owner and a member with a role in each project. Test `database-access.test.ts`.

### Reports of a day and a week

- **Step 106** (BTN-2430, [`docs/reports.md`](../reports.md)): six new tables, empty at the update — `report_tasks`, `work_spans`, `limit_samples`, `limit_waits`, `reports`, `report_marks`. Nothing is filled in for the time before: the reports are off until a person turns them on, and the records start with the update. Sample `database-v106/`. Test `database-reports.test.ts`.

### Machines by system and by component

- **Step 107** (BTN-2512, [`docs/machines/pins.md`](../machines/pins.md)): `builtin_components.machines`, a JSON list of machine ids and systems (`os:windows`), null on every component at the update — any machine. `task_runs.machines` keeps its column: `null` is "no choice", and `[]`, never written before, is the task's own "any". Sample `database-v107/`. Test `database-component-machines.test.ts`.

### Components made by sessions

- **Step 108** (BTN-2514, [`docs/trackers/builtin.md`](../trackers/builtin.md#components-btn-1288)): `builtin_components.by_session`, false on every component at the update, and `made_for`, the row id of the first task a session put a new one on. Sample `database-v108/`. Test `database-component-sessions.test.ts`.

### The sites kept signed in

- **Step 110** (BTN-2704, [`docs/browser/sign-ins.md`](../browser/sign-ins.md)): the new table `browser_kept_sites`, empty at the update: the sites a project keeps when a person signs its browser out of all. Sample `database-v110/`. Test `database-kept-sites.test.ts`.

### The change mark of the built-in tracker

- **Step 111** (BTN-2808, [`docs/trackers/builtin.md`](../trackers/builtin.md#the-status-poll)): the sequence `builtin_changes` and the triggers `builtin_changed` that move it on every write of `builtin_tasks`, `builtin_history`, `builtin_relations`, `builtin_task_labels`, `builtin_labels`, `builtin_milestones` and `builtin_components`. No table or column changes; a copy leaves the sequence where its own writes put it. Sample `database-v111/`. Test `database-change-mark.test.ts`.

### The writes of a copy into another tracker

- **Step 112** (BTN-2827, [`docs/trackers/copy.md`](../trackers/copy.md#the-trackers-rate-limit-btn-1190)): the new table `tracker_writes`, empty at the update: the writes a copy made into a tracker with a pace, so that a restart does not start their count anew. Sample `database-v112/`. Test `database-tracker-writes.test.ts`.
