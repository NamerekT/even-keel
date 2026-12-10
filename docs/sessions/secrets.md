# Secret requests

The `secrets` package (BTN-2075, part of BTN-2054) lets a session ask the person for a secret — an API key, a password, a code — without the value passing through the model: the person types it on the page, Even Keel keeps it, and the model learns only whether it was given. A secret asked for a package's key goes into the project's key pool, behind the gateway ("A package's key" below); how a session uses any other kept secret is BTN-2077.

It guards against an accidental leak — into the transcript, Tally, the log, a channel's notification, `config-export` — not against a model that sets out to take the secret on purpose.

## The package

- The plugin `secrets` of Even Keel's marketplace (`plugins/secrets`), off by default: a project or a chat turns it on like any package. Its `.mcp.json` names `http://127.0.0.1:4748/secrets`; the gateway routes a server entry with the path `/secrets` on a local address (`isSecretsUrl`, `src/secret-requests/mcp.ts`) to `SecretsMcp` ([gateway](../packages/gateway.md), "Even Keel's own servers").
- It answers only in the hub, as the memory and CI servers do: a machine's gateway carries the route to the hub (`hubOnly` in `src/packages/hub.ts`), which holds the open requests and the kept values.
- The caller is known by its address: `sessionPackages` adds `?task=` for a chain session and `?chat=` for a project chat's (`src/packages/launch.ts`), as for the logbook. A call without either (a session started by hand) is refused: only a session Even Keel started can ask.

## The tool

`secret_request(name, why, service, package?, key?)`:

- `name` — letters, digits, `.`, `_`, `-`, up to 64 (`photos-api-key`); `why` and `service` — one line each the person reads, up to 500 characters. `package` and `key` come together and name a package's key the secret is for ("A package's key" below).
- The call holds up to 5 minutes (`SECRET_WAIT_MS`, under the link's 10 minutes for MCP) and answers with one of four texts (`outcomeText`, `src/secret-requests/outcome.ts`):
  - **given** — "The user gave the secret …; it is not shown to you";
  - **declined** — do not ask again unless the user says so;
  - **unattended** — the chain runs unattended and nobody can be asked: go on without it or name it in the final message;
  - **waiting** — "still waiting", call again with the same name.
- A repeated call of the same name by the same caller waits on the same request; an answer that came between two calls is the next call's. Requests live in the hub's memory (`SecretRequests`, `src/secret-requests/requests.ts`): after a restart a call that comes again opens its request anew, and a request nobody called for or answered is dropped after 24 hours.
- **Unattended** refuses only a task's session, at once and without a card; a project chat always asks, since the person started it.

## A package's key

BTN-2076. A secret asked with `package` and `key` becomes a key of that package's MCP servers for the whole project, while the secret lives:

- **Checked before the card** (`packageKeyOf`, `src/secret-requests/package-key.ts`, from the catalog at each call): the package must be on in the project — named by its catalog name, its plugin's own name or one of its servers' — and one of its current servers must read the key, as a variable `keysOf` lists or a `${…}` placeholder of its entry after the package's settings. A placeholder a tracker's alias renames is stored under the pool's variable (`GITHUB_PERSONAL_ACCESS_TOKEN` → `GITHUB_TOKEN`). A package off, unknown or removed, or a key no server reads, is the tool's error with the reason (and the package's keys, or the packages on), and no card shows.
- **Kept with its package**: `asked_secrets.package` and `key` (step 94), the catalog's name and the pool's variable. "Replace" keeps them; a new value of the name without them makes it a plain secret again.
- **A layer of the key pool**: `KeptSecrets` holds the values of package keys in memory too (`poolKeys`), and the hub's `poolOf` lays them over the profiles (`wirePackageHub`, [files](../packages/files.md), "The pool"). Of two secrets for one variable the later given wins. The gateway resolves a server's target at each request, so the next call takes the value without a restart; a stdio server keyed by its environment starts anew. A given or replaced key retries the project's failed probes (`retryProbes`).
- **When it goes** (chat archived, task done, Remove) the variable leaves the pool: the server gets the profile's value again, or runs without the key as before.
- **Never a session's**: the pool is built per request and never written to `process.env`, so `sessionBase` and a session's environment do not hold it; a server that reads the key is hub-owned (`hubOwned`), so a machine's gateway carries its calls to the hub.

## The page

- **The card.** An open request stands over the field of its chat's window, a task's or a project chat's, by the pattern of the permission card: "The session asks for the secret …", what it is for and why, a value field, the switch "Keep for the project", **Decline** and **Give** (`SecretBanner.tsx`). One card at a time, the oldest first. The field is never shown back and is not in a `<form>`, so a browser does not offer to save it as a password (as in BTN-633); Enter gives. `secret/give {id, value, forProject}` and `secret/decline {id}`; a request already answered or ended is `askedSecret.requestGone`.
- **The feed line.** A `secret_request` call is the line "Secret … given / declined / awaits your answer / declined: nobody to ask" with a key icon (`FeedLine.secret`, read back from the call's answer by `secretLineOf`), never folded into a group of calls. It is built from Claude's and Codex's transcripts; another agent's call stays a plain tool line. The value is never in the call or its answer, so neither the transcript nor Tally holds it.
- **The notification.** A waiting request is the event log's `eventLog.secret` (`src/event-log/watch.ts`): the secret's name and the chat or task, placed in that chat. In the channels it is the `ask` event ("Needs you", [notify](../notify.md)) with no action: a tap opens the chat, a value is never taken through a channel.
- **Project settings → Sessions** lists the project's kept secrets, name only, with its lifetime as a tag and "given …" under it (`KeptSecrets.tsx`), shown only when there is one. **Replace** turns the row into a value field (`secret/replace {project, name, value}`, the lifetime kept), **Remove** drops it (`secret/remove`); a secret already gone is `askedSecret.unknown`.

## Lifetime

One value per name in a project, in the state database's `asked_secrets` (steps 93 and 94, [database](../storage/database.md)), `KeptSecrets` in `src/secret-requests/store.ts`. A new value of the same name replaces the old one with its lifetime. `scope`:

- `chat` — given in a project chat without the switch; goes when the chat is archived. A chat that goes on in a new session hands its secrets to the successor (`KeptSecrets.carry`, `chatArchived` in `src/service/secret-requests.ts`).
- `task` — given in a task's chat without the switch; goes when the task is done (`archiveClosed` → `endSecretsOf`).
- `project` — "Keep for the project"; stays until removed in the settings.

Every row goes with its project (`forgetProjectRows`). Open requests of an ended chat or task are dropped too, and a call still holding answers "still waiting" once.

## Where a value is not

The value is only in `asked_secrets` and the state database's backups ([backup](../storage/backup.md)); a package's key also in the hub's memory and its server's environment or request. The log names a secret, its project and its chat or task, never a value; the page's state carries names, lifetimes and dates (`keptSecrets`, `secretRequests`), never a value; `config-export` exports no table of it.
