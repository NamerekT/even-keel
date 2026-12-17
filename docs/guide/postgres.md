# The state in your own Postgres

Even Keel keeps its state — the chains, the settings, the built-in tracker, the chats — in a database embedded in it, the folder `state/even-keel/`. It can keep the same database in a Postgres server of yours instead. Nothing changes on the page; the queries run outside Even Keel's process, and you see them with the server's own tools.

Most installations do not need this: the embedded database asks for nothing.

- [Before you start](#before-you-start) — what the server must be, and who may reach it
- [Setting it up](#setting-it-up) — a new installation and an existing one
- [What stays on disk](#what-stays-on-disk)
- [When the server does not answer](#when-the-server-does-not-answer)
- [Backups and going back](#backups-and-going-back)
- [Seeing the queries](#seeing-the-queries)
- [In Docker](#in-docker)

## Before you start

**The database holds secrets in plain text**: the keys and tokens of the trackers and of CI, and the keys of MCP servers. **The connection is not encrypted** either. So:

- Keep the server on the same machine or in a closed network, such as a VPN or a private Docker network. Never open its port to the internet.
- Give the database a role and a password of its own. Whoever can read the database can act in your trackers.
- Keep the server's backups as private as `.env`.

The server must be Postgres 15 or newer, and the database must use the encoding UTF8 (the usual default). Connect to the server directly: a pooler such as PgBouncer does not work.

One database is for one Even Keel. A second one started on it waits until the first stops. It also must not share a database with the [statistics](stats.md), which have their own.

## Setting it up

1. Create a role and an empty database on the server:

   ```sql
   create role even_keel login password 'change-me';
   create database even_keel owner even_keel encoding 'UTF8' template template0;
   ```

2. Stop Even Keel.
3. Put the address into `.env`:

   ```sh
   EVEN_KEEL_DB_HOST=db.example.com
   EVEN_KEEL_DB_PORT=5432
   EVEN_KEEL_DB_NAME=even_keel
   EVEN_KEEL_DB_USER=even_keel
   EVEN_KEEL_DB_PASSWORD=change-me
   ```

4. If Even Keel already has a state, move it. A new installation skips this step.

   ```sh
   npm run storage -- to-postgres
   ```

   It copies every table in one go, all or nothing, and only into an empty database. The old database on disk stays as it was.

   The command belongs to a clone of Even Keel, not to the npm package. For an npm installation, clone the same version, run `npm install` in the clone and name the [data folder](service.md#installed-with-npm): `EVEN_KEEL_DATA=~/.local/share/even-keel npm run storage -- to-postgres`.
5. Start Even Keel.

If you forget the move, Even Keel does not start empty: the page says that the state is still on disk, and Even Keel goes on by itself once the move is done. The variables are read at startup, so a change needs a restart.

## What stays on disk

The `state/` folder is still needed: it keeps the files attached to the built-in tracker's tasks, the projects' memory, the installed packages, the sign-ins and what this machine's sessions need. The [statistics](stats.md) database stays where you chose it. Keep the folder, and back it up as before.

## When the server does not answer

- **At the start** Even Keel waits: the page says what is wrong — no answer, a wrong password, another Even Keel on the same database — and it tries again every 3 seconds.
- **While it runs** a red banner stays on every page until the connection is back. The chains go on, and the changes wait in memory. Start the server again and Even Keel reconnects by itself. Do not stop Even Keel before that: what waits would be lost.
- A change that was on its way at the moment of the break may be lost; the log then has a line that it was not saved.

If another Even Keel took the database meanwhile, this one exits, so that it does not overwrite the other's work.

## Backups and going back

Even Keel's own [backups](updating.md#backups) go on as before: daily copies in `state/backups/`, and `npm run storage -- backup <new folder>` by hand. Each copy is a folder of the embedded kind, with everything from the server in it. A backup of the server alone lacks the attachments and the memory.

To go back to the embedded database:

1. With the variables still set, stop Even Keel and make a copy: `npm run storage -- backup <new folder>`.
2. Put the copy in place of `state/even-keel`.
3. Remove `EVEN_KEEL_DB_HOST` from `.env` and start Even Keel.

Without the first two steps Even Keel opens the old folder, with the state as it was on the day of the move.

## Seeing the queries

On the server, `pg_stat_activity` shows Even Keel's one connection, with the application name starting with `even-keel`. For the cost of each query turn on `pg_stat_statements`: add it to `shared_preload_libraries`, restart the server, and run `create extension pg_stat_statements` in the database. Even Keel ignores the tables of extensions.

`EVEN_KEEL_QUERY_STATS=1` ([Reference](reference.md#environment)) lists the most expensive queries in Even Keel's log.

## In Docker

The container does not get the variables from Compose's `.env` by itself: name them in a `compose.override.yaml` beside `compose.yaml`, and the values stay in `.env`.

```yaml
services:
  even-keel:
    environment:
      EVEN_KEEL_DB_HOST: ${EVEN_KEEL_DB_HOST}
      EVEN_KEEL_DB_PORT: ${EVEN_KEEL_DB_PORT:-5432}
      EVEN_KEEL_DB_NAME: ${EVEN_KEEL_DB_NAME}
      EVEN_KEEL_DB_USER: ${EVEN_KEEL_DB_USER}
      EVEN_KEEL_DB_PASSWORD: ${EVEN_KEEL_DB_PASSWORD}
```

`localhost` in a container is the container itself. Name the Postgres service when it is in the same Compose project, or an address of the host the container can reach.

The image does not have the `storage` command, so an existing container's state is moved from outside: stop the container, take its [archive](docker.md#stopping-and-backing-up), unpack it on the host, and run `to-postgres` in a clone of the same version with `EVEN_KEEL_DATA` naming the unpacked `.local/share/even-keel`.
