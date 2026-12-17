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

`PostgresDatabase` (`src/storage/postgres.ts`) holds one connection for the service's whole life and runs queries and transactions over it one at a time, in the order they were called. The service does not await its writes and relies on that order, so a pool is ruled out; the advisory lock also lives with its connection.

- `Database` and `Tx` (`src/storage/database.ts`) are what both engines give. Code that takes a `Db` must not use anything of PGlite beyond them.
- **Values come as PGlite gives them** (`ServerSession`): a `bigint` as a number, a `date` as its UTC midnight, an array for a json parameter as JSON (its type is asked of the server once per text with `prepare`).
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
2. `serverVersion`: a server older than 15 (`storage.serverOld`), another encoding than UTF8 (`storage.serverEncoding`) or tables of something else (`storage.serverForeign`) block the start until a restart. Tables of extensions do not count.
3. An empty database while the folder has a state — `pgdata/` or the files of v0.1 — is `storage.notTransferred`, also waited on: the hub never starts as a new one next to an existing state, and goes on by itself once `to-postgres` has run.
4. The steps, each in its transaction, with the checked copy before them as in the folder ([`backup.md`](backup.md#before-schema-steps)).

## A connection lost while running

- The service reconnects every 3 seconds and logs the loss, each new reason and the return.
- **Waiting queries stay in the queue** and run in their order once the connection is back. A query cut off mid-way is repeated only when it reads. A write or a transaction fails with a log line (`Writes`: `… not saved`), since the server may have done it.
- **A silent server** — the machine vanished, the cable is out: a query unanswered for 20 seconds has its session looked up over a new connection (`probe`), and the connection is dropped when the server does not know it or does not answer. The server's own keepalives free the lock of a vanished hub within about a minute.
- **The page** has a red banner over every page while the connection is lost (`DatabaseBanner`, `databaseLost` of the state, `storage.serverLost`), with no "Got it": stopping the service then loses the waiting writes. The state is built from memory, so the page goes on.
- **A stop** waits 5 seconds for the connection (`stopping`), then refuses each waiting write, so that each gets its log line.

## Readers outside the service

`readStateDatabase` with the settings connects to the server itself (`readServerDatabase`), without the lock, `owner.json` or the port. It checks the version as in the folder. `npm run storage` and Tally's collector go this way; an empty database is "no database yet".

## The move

`npm run storage -- to-postgres` (`transferToServer`) reads the rows of the PGlite folder as the backup does, makes the schema of the same version in the empty database and inserts them, all in one transaction, and counts each table. The folder must be free: the service is stopped or waits on `storage.notTransferred`. A database with any table is refused (`storage.serverNotEmpty`, `storage.serverForeign`); the folder is not changed. `fillServer` is the half that the page's move will call (BTN-2163).

Back: `npm run storage -- backup <dir>` writes the server's rows into a PGlite folder with `files/` and `memory/`.

## What else differs

- **The vacuum** ([`database.md`](database.md#vacuum-srcstoragevacuumts)) does not run: the server has its autovacuum.
- **The automatic copies** go on into the same folder, read over the connection in one statement.
- **`EVEN_KEEL_QUERY_STATS`** counts the wait for the server's answer, "waiting for Postgres" in its line, not the main thread's time.

How the tests run on a Postgres is in [`tests.md`](tests.md#the-tests-on-a-postgres-btn-2161).
