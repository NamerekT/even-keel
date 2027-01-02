# The state database in a Postgres (BTN-2161)

With `EVEN_KEEL_DB_HOST` set, the hub keeps the whole state database in an external Postgres; without it, in PGlite as [`database.md`](database.md) says. The tables, the steps and the code that queries them are the same. What a person does is in the guide, [`../guide/postgres.md`](../guide/postgres.md).

Why: queries run outside the service's event loop, and the server shows them (`pg_stat_statements`, `pg_stat_activity`).

## What goes there and what stays

- **To the server**: every table of the state database.
- **Stay in `state/even-keel/`**: the attachments' bytes `files/` and the memory repositories `memory/`. So the hub still holds the folder (`holdFolder`, `src/storage/claim.ts`): `owner.json` names a loopback port that only proves the process lives. A `pgdata/` left there is neither read nor changed.
- **Stay as they were**: the other files of `state/`, the machine's own database `state/machine/` (always PGlite), Tally's database with its own `TALLY_DB_*`.

## The settings

`stateDbSettings` (`src/storage/postgres-client.ts`) reads `EVEN_KEEL_DB_HOST`, `_PORT` (5432), `_NAME`, `_USER` (`even_keel`) and `_PASSWORD`. A missing or wrong one next to the host is `storage.serverSettings` and blocks the start. They are start-only: `EnvFile` does not apply a change live (`START_ONLY`, `src/env-file.ts`), because the readers inside the service (Tally's collector) would look into another database than the service writes. The sessions get none of the five (`src/secrets/catalog.ts`).

## One connection

`PostgresDatabase` (`src/storage/postgres.ts`) holds one connection for the service's whole life and runs queries and transactions over it in the order they were called. The service does not await its writes and relies on that order, so a pool is ruled out; the advisory lock also lives with its connection.

**Reads go out ahead of the answers before them** (BTN-2287, `pipeline` of `pg`). The main thread reads the answers, and after a start it is busy for half a minute: a query sent only after the answer to the one before cost a turn of the event loop each, and the built-in tracker's reads took over 15 seconds on a server that worked for 0.2. `Line` keeps two ways to wait:

- **A read** (`onlyReads`: one statement that starts with `select`, `show`, `values`, `table`, or a `with` that writes nothing) waits until everything called before it is sent.
- **A write, an `exec` and a transaction** wait until everything called before them is answered. A write sent behind another would be lost with it in a cut; the unanswered reads before it are asked again after a cut and must not see it.
- **Inside a transaction** every statement goes out at once, writes too: it is done or lost as a whole. Queries from outside wait for its end.

So code that needs several reads calls them together (`Promise.all`), as `withRelations` of the built-in tracker does. An error of one statement does not touch its neighbours outside a transaction.

- `Database` and `Tx` (`src/storage/database.ts`) are what both engines give. Code that takes a `Db` must not use anything of PGlite beyond them.
- **Values come as PGlite gives them** (`ServerSession`): a `bigint` as a number, a `date` as its UTC midnight, an array for a json parameter as JSON. Which parameter is json the text tells by its cast (`$1::jsonb`, `$1::text[]`) or `any($1)` (`jsonByText`); only for an array without either is the server asked, once per text, with `prepare`. A new query with an array parameter casts it.
- **`commit` answered with `ROLLBACK`** — a body that swallowed a failed statement — is an error: nothing was written.
- **The session's settings**: `search_path`, `timezone = 'UTC'`, no statement or idle timeouts whatever the role's defaults are. Hence a direct connection only: a transaction pooler (PgBouncer) breaks both the settings and the lock.
- **The order of text** differs: PGlite sorts by `C`, a server by its own collation. In `src/` this changes only the order in which names, labels and components are shown. Code that depends on the order names `collate "C"`.

## One owner

- **The lock** is `pg_try_advisory_lock` on the same connection. A second hub gets `storage.serverHeld` and waits, as with a held folder.
- **The token.** `openServerDatabase` (`src/storage/postgres-open.ts`) writes a random `storage.owner` into `service_state` once the schema is up.
- **After a lost connection** the hub takes the lock again and compares the token. The lock held by its own dead session (told by the application name and the pid) is freed with `pg_terminate_backend`. Held by another hub, or the token changed: what this process remembers is stale and would overwrite the other's writes, so it refuses everything and exits (`fenced` → `leaveDatabase` in `src/start.ts`); started again by its host, it waits like any second hub.

## The start

`prepareDatabase` (`src/storage/state-files.ts`) with the settings calls `openServerDatabase`:

1. Connect and take the lock. No answer is `storage.serverUnreachable`, a refused sign-in `storage.serverRefused`: both are a `ServerWaitError`, so the page shows them and the start tries again every 3 seconds (`src/storage/startup.ts`).
2. `serverVersion`: a server older than 15 (`storage.serverOld`), another encoding than UTF8 (`storage.serverEncoding`) or tables of something else (`storage.serverForeign`) block the start; as with a wrong variable (`storage.serverSettings`), the start waits without a timer for the blocked page's form ("From the page" below), which wakes it (`FIXED_BY_FORM`, `src/storage/startup.ts`). Tables of extensions do not count.
3. An empty database while the folder has a state — `pgdata/` or the files of v0.1 — is `storage.notTransferred`, also waited on: the hub never starts as a new one next to an existing state, and goes on by itself once `to-postgres` has run.
4. The steps, each in its transaction, with the rows saved before them for a checked copy, as in the folder ([`backup.md`](backup.md#before-schema-steps)).

## A connection lost while running

- The service reconnects every 3 seconds and logs the loss, each new reason and the return.
- **Waiting queries stay in the queue** and run in their order once the connection is back. Each read sent and not answered is asked again. A write or a transaction fails with a log line (`Writes`: `… not saved`), since the server may have done it.
- **A silent server** — the machine vanished, the cable is out: when queries wait and none is answered for 20 seconds (`Watch`, one timer for all of them), the session is looked up over a new connection (`probe`), and the connection is dropped when the server does not know it or does not answer. The server's own keepalives free the lock of a vanished hub within about a minute.
- **The page** has a red banner over every page while the connection is lost (`DatabaseBanner`, `databaseLost` of the state, `storage.serverLost`), with no "Got it": stopping the service then loses the waiting writes. The state is built from memory, so the page goes on.
- **A stop** waits 5 seconds for the connection (`stopping`), then refuses each waiting write, so that each gets its log line.

## Readers outside the service

`readStateDatabase` with the settings connects to the server itself (`readServerDatabase`), without the lock, `owner.json` or the port. It checks the version as in the folder. `npm run storage` and Tally's collector go this way; an empty database is "no database yet".

## The move

`npm run storage -- to-postgres` (`transferToServer`) reads the rows of the PGlite folder as the backup does, makes the schema of the same version in the empty database and inserts them, all in one transaction, and counts each table. The folder must be free: the service is stopped or waits on `storage.notTransferred`. A database with any table is refused (`storage.serverNotEmpty`, `storage.serverForeign`); the folder's rows are not changed, only its mark `storage.movedTo` = the server is written after the commit (the folder's own marks `storage.moveTo`/`movedTo` are never copied, `withoutMarks`). The page's move runs the same `transferToServer` at the start ("From the page").

Back: `npm run storage -- backup <dir>` writes the server's rows into a PGlite folder with `files/` and `memory/`.

## From the page (BTN-2163)

Settings → State database (`web/src/pages/StateDbSettings.tsx`, group `database` under Hub) shows where this run's state is (`stateDb: 'local' | 'server'` of the state, `src/service/hosting-state.ts`) and the form of `EVEN_KEEL_DB_*`, filled from `state.secrets` without the password; a blank password keeps the one set (`stateDbValues`, `src/storage/move.ts`).

**The move is at the next start, not in the running service.** `storage/server` (`stateDbControl`, `src/service/state-db.ts`) on the folder's database:

1. Connects with the form's values, as the start would (`connectServer`, `serverVersion`): no answer, a refused password, a server older than 15, another encoding or someone else's tables are the start's own codes, and a database of Even Keel is `storage.serverNotEmpty`.
2. Refuses without a service manager (`canRestart`, `storage.moveNoRestart`) or with an update under way (`updates.running`).
3. Writes `storage.moveTo` = the server's name into the folder's database, then the five variables through the secrets service; a failed write of `.env` drops the mark.
4. `Updater.restart()` ([`docs/service/updates.md`](../service/updates.md#restart-mode-btn-2163)): the chains settle, the stop flushes every waiting write.

Any refusal up to step 3 leaves `.env` and the hub as they were. At the start `openServerDatabase` (`src/storage/postgres-open.ts`) sees the empty database next to the folder and, when the folder's `storage.moveTo` names the server of `.env`, moves it with `transferToServer` before anything runs, so no write falls between the copy and the switch; it logs the rows and tables and puts `storage.moved` into the event log. Without the mark an empty database next to a folder is still `storage.notTransferred`.

**A failed move at the start** — no answer, a refused password, a database no longer empty, a failed copy — is a `MoveFailedError` (`storage.moveFailed` with the cause): `src/start.ts` removes `EVEN_KEEL_DB_HOST` from `.env`, opens the folder, drops its `storage.moveTo` and notes the notice for the event log, so the next start does not try again.

**On the server already**, the same command checks the database is the same one (its `storage.owner` equals the running hub's; another or an empty one is `storage.otherServer`), writes only the variables that changed and restarts; nothing changed — nothing happens. `storage/local` is always `storage.backByHand`: the folder is as old as the move, and going back is the guide's copy by `backup`.

**The blocked page's form.** A start blocked on its Postgres (`storage.server*` or `storage.notTransferred`, `ON_SERVER` in `src/storage/move-blocked.ts`) answers `GET /api/storage` with the fields and `back`, and `POST /api/storage` writes `.env` and the process's environment and wakes the start's retry (`src/server.ts`); the page draws the form under the banner (`BlockedStateDbForm`). The POST does not wait for the try: a failed one comes with the event `blocked` again, even when the reason is the same, with `tried` — when it failed (BTN-2854), and the form says under its button that the server did not let in or did not answer. `mode: 'local'` removes `EVEN_KEEL_DB_HOST`, allowed only while the folder has a database without `storage.movedTo` (`storage.backAfterMove` names the server it went to, no folder is `storage.backByHand`). A variable set outside `.env` is `secrets.outer`. The banner's button of `storage.serverLost` and `storage.moveFailed` leads to the settings group (`noticeFix.ts`).

## What else differs

- **The vacuum** ([`database.md`](database.md#vacuum-srcstoragevacuumts)) does not run: the server has its autovacuum.
- **The automatic copies** go on into the same folder, read over the connection in one statement.
- **`EVEN_KEEL_QUERY_STATS`** counts the wait for the server's answer, "waiting for Postgres" in its line, not the main thread's time. A read sent behind others counts their wait too, so the sum may exceed the window.

How the tests run on a Postgres is in [`tests.md`](tests.md#the-tests-on-a-postgres-btn-2161).
