# Backup, export, rollback and the memory repositories

## What a copy holds

A backup holds the settings and projects, the trackers' profiles with their secrets and the OpenRouter management keys in the clear: keep every copy, hand or automatic, as private as `.env`. `closed_tasks` has no file: only a backup keeps it. Besides the rows, a copy takes the attachments' bytes `files/` (without half-written uploads, so every record finds its file) and the memory repositories `memory/` without git's `*.lock` files.

For a move also keep `state/machine/` with the service stopped, and the agent account folders: the hub's backup has the machine's rows only as they were when the machine's database took them over ([`steps.md`](steps.md#the-machine-databases-steps)).

## Who can read a copy (BTN-2687, `src/storage/private.ts`)

On Linux and macOS every copy is its owner's only from the first byte: its folder is made with mode 700, or an empty one is closed, before anything is written into it, and that closes all inside, whatever the modes of the files. PGlite writes its own as 666.

- **What is closed.** Every copy (`backup`, `backup-rows`, the automatic ones), the trial restore's temporary folder, and the working folders: `state/even-keel/`, `state/machine/` and Tally's `state/tally/` at each open.
- **`export`** closes a new or empty folder; in one that holds other things only what it writes is the owner's, and the folder stays.
- **Copies from before** named `even-keel-auto-*` are closed when the service starts and after each copy. `backup.dir` itself, which the user chose, hand copies and other folders in it are left as they are.
- **No permissions there** (a network disk, exFAT, a folder of another user): the copy is made all the same, and the log, or the command, says in one line that it stays readable by others.
- **Restore** by moving the folder keeps the mode; the service closes `state/even-keel/` again at its start anyway.
- **Windows** has no such modes and nothing is set: a copy has the access its parent folder hands down. Outside the user's profile that can include other users; not checked live.
- **The running database** also answers on a loopback port, which asks for the password of `owner.json` ([`database.md`](database.md)).

## The commands

`npm run storage -- <command>` reads the database of `EVEN_KEEL_STATE_DIR` (the checkout's `state/` by default; `.env` is loaded), or the Postgres of `EVEN_KEEL_DB_*` when they are set, through `readStateDatabase`.

- `backup <dir>` — a copy into a new folder laid out like `state/even-keel` (`<dir>/pgdata`), also while the service runs: all tables are read in one statement (`rowsOf`), so the copy is consistent, and written into a fresh database (`backupDatabase`, `src/storage/copy.ts`); then `files/` and `memory/`. To restore, stop the service and put the folder in place of `state/even-keel`.
- `backup-rows <file> <dir>` — the checked copy of the rows an update saved before its schema steps, into a new folder, without the service ("Before schema steps" below).
- `export <dir>` — the state as the v0.1 files, into an empty folder. A v0.1 Even Keel reads them, and so does the import. To roll back: stop the service, export, put the files into `state/` of the old version and the settings as its `even-keel.config.json` (`config-export`).
- `config-export <file>` — the settings and projects in the config's format, into a new file (`exportConfig`). No profile and no secret goes into it.
- `config-import <file>` — such a file, of any schema version, in place of the settings and projects, whole: a key it lacks goes back to its default, a project it lacks goes with its setting rows (`importConfig`, writer `hand`); the profiles and `projects.profile_id` stay as they are. The file is read and checked before anything is written. It goes through the port of a running service, which picks it up at its next look (`ConfigStore`, every 2 s). It is the way to edit the settings by hand: export, edit, import.
- `to-postgres` — the folder's database into the empty Postgres of `EVEN_KEEL_DB_*`, with the service stopped; the folder stays as it was ([`postgres.md`](postgres.md#the-move)).

A copy of a database in a Postgres is the same PGlite folder: restored in place of `state/even-keel`, it is opened once `EVEN_KEEL_DB_HOST` is removed, or moved into another empty Postgres with `to-postgres`.

## The automatic copies (BTN-1083, `src/storage/backup.ts`, `backup-schedule.ts`)

- **When.** The service looks 5 min after its start and then every 10 min. When the newest checked copy is older than a day (`BACKUP_EVERY_MS`) it makes one; a failed one is tried again after an hour.
- **How.** The rows are read in the service's thread (`rowsTextOf`, one statement, as the hand backup) and handed to a worker thread (`backup-worker.ts`), which writes the copy into `even-keel-auto-<YYYYMMDD>-<HHMMSS>-v<schema>`. Run from the sources, the worker gets tsx's loader as its only flag, since under vitest, as in e2e, it inherits none (BTN-1259).
- **The check.** A trial restore copies it whole into a temporary folder, opens it, compares the schema version and each table's row count with what was read, and hashes every attachment `builtin_files` names. Only then `check.json` (`CopyCheck`: time, version, rows per table, files) is written into the copy: a folder without it is no checked copy. A failed write or check removes the copy and leaves the older ones.
- **Rotation** (`rotate`) keeps the newest `backup.keep` checked copies, removes older checked ones and unchecked ones older than the newest checked, and touches no folder of another name, so a hand backup next to them stays.
- **The folder** is `backup.dir`, or `backups/` in the state folder (`backupDirOf`); both settings are read at each copy, so a change applies at the next one. The page's save refuses a `backup.dir` that names an existing file (`checkCopiesDir`, `config.backupDirFile`). A folder that later turns into a file or cannot be read has no copies (`ownCopies`), so the page's state still builds and shows the failed copy's banner (BTN-1179).
- **Restore**: as a hand backup, the layout is the same.

## Before schema steps

When an existing database is about to take new steps (an update), the start only saves its rows; their checked copy is made in the background once the service is up (`src/storage/saved-rows.ts`, BTN-2286). The same holds for the folder and for a Postgres.

- **The file.** `saveRowsBeforeSteps` reads the rows on the old schema and writes them with its version into `state/before-steps/even-keel-auto-<YYYYMMDD>-<HHMMSS>-v<schema>.json`: whole, flushed to the disk and readable by the owner only, before the first step runs. It lies outside `state/even-keel/`, which a restore replaces, and outside the copies' folder, which rotates. A step that fails and a start tried again on the same rows keep the one file.
- **Not written.** The failure is logged and the start goes on without a copy; the page shows `storage.backupFailed` until a copy succeeds.
- **The copy.** `Backups` builds it as soon as the service starts, on the daily copy's thread, under the file's name, so its time is the time of the rows. A checked copy removes the file, then the rotation runs. No other copy runs beside it: the daily one waits, "Make a copy now" is refused, and a look or a hand copy with a saved file left builds that one first.
- **A stop or a crash** leaves the file, and the next start builds the copy anew. When the checked copy is already there, only the file is removed.
- **A failed copy** keeps the file and is tried again after an hour or at the next start. Its failure stays on the page until it succeeds: a daily copy does not make up for it.
- **Attachments and `memory/`** are taken as they are when the copy is built. An attachment deleted since the rows were read has no file any more: when the database no longer names it either (`CopyJob.recorded`), the check passes and lists it in `removed` of `check.json`. A file missing for a record the database still has fails the check.
- **Rotation** treats the copy as any other: with a small `backup.keep`, one that succeeded only after newer daily copies may be removed at once.
- **A file of a newer schema** than the code knows is left alone, after a return to the old version.

When the new version does not start at all, make the copy without the service, with the new version's code: `npm run storage -- backup-rows <file> <dir>` (`copyOfSaved`). It opens no database, so with nothing to ask it names every attachment without a file instead of failing. The saved file stays. Then restore the copy as usual and start the old version.

## What the page gets

- `backup` of the state (`BackupView`): the folder, the newest checked copy's time, whether one runs, the failure as `storage.backupFailed` or `storage.backupCheckFailed`.
- The command `storage/backup` starts one at once, refused with `storage.backupRunning` while one runs.
- The page shows them on the "Backups" tab of Shared settings and the failure in a banner over every page (`BackupBanner`).
- The service's stop aborts a copy under way: the worker is terminated and its half-written folder removed, with no failure shown; rows saved before schema steps stay for the next start. A crash mid-copy leaves an unchecked folder that the rotation after the next copy removes.

## The memory repositories (BTN-1646)

`state/even-keel/memory/<project id>.git` is the bare git repository of each project's memory (`memoryDirOf`, `MemoryHub` in `src/memory/git/hub.ts`, `docs/sessions/memory.md`, "The hub's repositories"). The service owns them as it owns the database beside them: only its working copies push into them, nothing else writes there. A repository is made at a project's first working copy and stays after the project is removed.

Beside them, `memory/config.git` holds the user's global Claude Code configuration (BTN-1690, `docs/sessions/memory.md`, "The global configuration"), made at the service's start. Its working copy `~/.claude-config` pushes its history into a missing one the same way.

- **Backup.** Every copy takes `memory/` after the rows. A copy taken while a sync pushes may miss that push; the working copies hold their whole history and push it again at their next sync.
- **Restore on another host.** `memory/` moves with `state/even-keel`; the hub's memory folders need not move. A project whose repository is missing gets an empty one, and its working copy on the hub pushes its history into it. With neither the repository nor the old hub's memory folder, the memory starts empty: the transfer from `memory_records` is not repeated (`memory.transferred`).
