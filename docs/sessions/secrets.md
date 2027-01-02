# Secret requests

The `secrets` package (BTN-2075, part of BTN-2054) lets a session ask the person for a secret — an API key, a password, a code — without the value passing through the model: the person types it on the page, Even Keel keeps it, and the model learns only whether it was given. A secret asked for a package's key goes into the project's key pool, behind the gateway ("A package's key" below); any other kept secret a session puts into a shell command through the wrapper `ek-secret` (BTN-2077, "In a command").

It guards against an accidental leak — into the transcript, Tally, the log, a channel's notification, `config-export` — not against a model that sets out to take the secret on purpose.

## The package

- The plugin `secrets` of Even Keel's marketplace (`plugins/secrets`), off by default: a project or a chat turns it on like any package. Its `.mcp.json` names `http://127.0.0.1:4748/secrets`; the gateway routes a server entry with the path `/secrets` on a local address (`isSecretsUrl`, `src/secret-requests/mcp.ts`) to `SecretsMcp` ([gateway](../packages/gateway.md), "Even Keel's own servers").
- It answers only in the hub, as the memory and CI servers do: a machine's gateway carries the route to the hub (`hubOnly` in `src/packages/hub.ts`), which holds the open requests and the kept values.
- The caller is known by its address: `sessionPackages` adds `?task=` for a chain session and `?chat=` for a project chat's (`src/packages/launch.ts`), as for the logbook. A call without either (a session started by hand) is refused: only a session Even Keel started can ask.

## The tool

`secret_request(name, label?, mask?, why, service, package?, key?, new?, replace?)` for one secret, or `secret_request(fields, why, service, package?, new?, replace?)` for several (BTN-2155):

- `name` — letters, digits, `.`, `_`, `-`, up to 64 (`photos-api-key`); `why` and `service` — one line each the person reads, up to 500 characters, shared by the whole request. `label` — what the field is called for the person (the name by default). `package` and `key` come together and name a package's key the secret is for ("A package's key" below).
- **`mask`** — whether the field hides what is typed; `true` by default, `false` is a plain text field, for an e-mail, a login or an address. The model sets it, the tool's description says a password, a key or a code stays hidden. It changes only the field on the page: the value of an unmasked secret is not shown to the model either.
- **`fields`** — 1 to 8 secrets in one card, instead of a top-level `name`, `label`, `mask` and `key` (both at once is refused). Each has its own `name` (the same rule, no repeats), `label`, `mask` and, with `package`, its own `key`; every field of a package request needs one. Each is a secret of its own: kept, replaced, removed, put into a command and listed in the settings by its name, as a single call's. A single call is a request of one field.
- The call holds up to 10 minutes (`SECRET_WAIT_MS`) and answers at the end; the gateway keeps the silent answer alive meanwhile ([a held call](../packages/gateway.md#a-held-call)), or OpenCode 1.x would cut it at about 6 minutes. Every hop outlasts it (BTN-2154): the plugin's `.mcp.json` gives the `secrets` entry `"timeout": 720000`, which the packages carry as `SessionMcp.timeout` into Claude's `--mcp-config` and the SDK's `mcpServers` (without it Claude Code cuts a call at 60 s and a silent one at 300 s) into Codex's `tool_timeout_sec`, into OpenCode's entry and into Copilot's in `--additional-mcp-config` (without it Copilot cuts a call at 180 s, BTN-2861); the link's MCP call (`MCP_TIMEOUT_MS`) and the hub's relay (`RELAY_TIMEOUT_MS`) wait 12 minutes. The relay asks over `node:http`: `fetch` gives up on an answer whose headers take over 300 s whatever its signal says, and to the relay the gateway sends its headers with the whole answer (BTN-2397). Claude Code moves the held call to the background after 2 minutes and may end the turn; a project chat with an open request is `waiting` all the same ([state](project-chats.md)), so neither the cold cache nor the ceiling of live chats stops it. Claude's background call brings its answer into the session by itself. Codex runs the call in a background cell and polls it; its model may give up and end the turn, and then Even Keel brings it the answer ("An answer after the turn" below). The call answers with one of six texts per field (`outcomeText`, `src/secret-requests/outcome.ts`); a request of several fields is answered by `outcomesText`: "kept", "given" and "declined" are a line for each field, "waiting", "unattended" and "similar" one answer naming every field left, so the model learns every name's outcome:
  - **kept** and **similar** — at once and without a card: Even Keel has this secret, or others of the same service ("Kept already" below);
  - **given** — "The user gave the secret …", how long Even Keel keeps it (for the project, until this chat ends, until this task is done) and how to use it; "it is not shown to you";
  - **declined** — do not ask again unless the user says so;
  - **unattended** — the chain runs unattended and nobody can be asked: go on without it or name it in the final message;
  - **waiting** — "still waiting", call again with the same arguments.
- A repeated call of the same names (in any order) by the same caller waits on the same request; an answer that came between two calls is the next call's. Requests live in the hub's memory (`SecretRequests`, `src/secret-requests/requests.ts`): after a restart a call that comes again opens its request anew, and a request nobody called for or answered is dropped after 24 hours.
- **Unattended** refuses only a task's session, at once and without a card; a project chat always asks, since the person started it. A secret kept already is answered before this refusal, so an unattended session still uses it.

## An answer after the turn

BTN-2401. Codex's model may end its turn while the card is still open, sometimes claiming it has the secret. When the person then gives or declines it, Even Keel goes on with the session in a new turn ([exception 6](../chain/exceptions.md)): the answer came only now, with the call's own text for each name (`lateAnswerText`), never the value.

- **The end of the turn decides, not the call**: the hub is not told that the agent gave up, and sees the call held until its 10 minutes pass. `LateAnswers` (`src/secret-requests/late.ts`) learns of each answer from `SecretRequests.onAnswer` and looks at the session every second.
- **A turn still at work** is followed to its end. The session is told only if it has not heard the answer: `secretsHeard` of its summary (`RolloutFold`) holds the names whose answer is in a call's output. The `McpToolCall` item does not count, since Codex writes it when the call ends, while the model reads the answer only from its next poll. The end of a turn stands for 2 s first (`SETTLE_MS`), so that its transcript is read.
- **Once**: after a delivery the request is gone, so a later call does not get the same answer again. The message asks the model not to call the tool again: a repeat of a declined request would open a new card.
- **A task's session** gets it as the user's answer, under the same conditions and kept for a skipped task's turn; **a project chat's** as a message (`ProjectChats.secretAnswered`). A refusal is tried again every 10 s; after three deliveries that did not reach the session the answer is left to its next call.
- **Not for Claude**, whose background call brings the answer itself, nor for an agent that holds the call inside its turn (OpenCode, Copilot) while that turn goes on.
- The waits live in the hub's memory: a restart forgets them, as it does the requests.

## Kept already

BTN-2190. A session does not ask for what Even Keel keeps. It is told only of the secrets within its reach (`KeptSecrets.available`, the same rule as the wrapper's `valueFor`): the project's and those of its own chat or task. Another chat's or task's secret is named nowhere, neither in the list nor in an answer.

**What a secret is.** The request's `label` and `service` are kept with the value (`asked_secrets.label`, `service`, step 97) and shown beside the name in the project settings. "Replace" there keeps them; a secret given before the step has only its name. Both are a model's own text, so in what a session reads each is one quoted line of up to 80 characters, called a description and not an instruction.

**At the call** (`SecretRequests.ask`), in this order:

- **Its own request first.** The session's own request of these names, open or answered since the last call, whatever the marks: a repeat after "still waiting" never opens a second card.
- **kept** — a field Even Keel has: the same name, or for a package request the same package and key, whatever name it is kept under. A plain request does not match a package's key of that name: a session cannot use that one. The answer says how long it stays and how to use it; the card asks only for the fields left, and with none left there is no card and no notification.
- **similar** — for the fields left, the session has other secrets of the same service: the answer lists them. Services are compared without case, scheme, `www.` and a path (`sameService`, `src/secret-requests/kept.ts`). A package request skips this step.
- **unattended**, where the chain runs so, and only then the card.

`new: true` skips "similar": none of the listed secrets will do. `replace: true` skips "kept" and "similar": the kept value was revoked or has expired, and the card asks for every field of the call. The card of a secret kept for the project opens with "Keep for the project" on (`SecretRequestCard.forProject`), so a new value does not shorten its life unless the person turns the switch off.

**At the start** the server's `initialize` answer holds `instructions` (`keptInstructions`): what is kept, a line for each secret with its label, service and lifetime, and how to use one; the first line names them all too, up to 300 characters and then how many more. A package's key is marked as only its server's, without the wrapper. Never a value; nothing kept — no field. The text stays under 2,000 characters, since Claude Code cuts it at 2,048: a longer list ends with how many are left out. There is no tool that lists the secrets: a model would have to think of calling it, and the answers above work for an agent that shows no `instructions`.

What the model sees of them, tried on the real CLIs against a local stand-in for the provider (2026-12-19, [verified](../verified/sessions.md)):

| Agent | What the model sees | A resume after the list changed |
| --- | --- | --- |
| Claude Code 2.1.353 (`-p`) | the whole list, in a message after the system prompt | the old list stays and the new one does not come; the prompt cache holds |
| Codex 0.169.0 | only the first line, in the list of deferred tools; so that line makes sense alone and names the kept secrets (BTN-2200: without the names a message that did not say "Even Keel" got a question in the chat) | the new first line is added at the end, what was before it stays |
| OpenCode 1.19.5 | the whole list, in the system prompt | the system prompt changes, so the context is read once without the cache |
| Copilot 1.0.128 (`-p`) | nothing, though it has the tool | not tried |

A secret given after the start reaches a running session through the answer of `secret_request`.

## A package's key

BTN-2076. A secret asked with `package` and `key` becomes a key of that package's MCP servers for the whole project, while the secret lives:

- **Checked before the card** (`packageKeyOf`, `src/secret-requests/package-key.ts`, from the catalog at each call): the package must be on in the project — named by its catalog name, its plugin's own name or one of its servers' — and one of its current servers must read the key, as a variable `keysOf` lists or a `${…}` placeholder of its entry after the package's settings. A placeholder a tracker's alias renames is stored under the pool's variable (`GITHUB_PERSONAL_ACCESS_TOKEN` → `GITHUB_TOKEN`). A package off, unknown or removed, or a key no server reads, is the tool's error with the reason (and the package's keys, or the packages on), and no card shows.
- **Kept with its package**: `asked_secrets.package` and `key` (step 94), the catalog's name and the pool's variable. "Replace" keeps them; a new value of the name without them makes it a plain secret again.
- **A layer of the key pool**: `KeptSecrets` holds the values of package keys in memory too (`poolKeys`), and the hub's `poolOf` lays them over the profiles (`wirePackageHub`, [files](../packages/files.md), "The pool"). Of two secrets for one variable the later given wins. The gateway resolves a server's target at each request, so the next call takes the value without a restart; a stdio server keyed by its environment starts anew. A given or replaced key retries the project's failed probes (`retryProbes`).
- **The answer waits for the session's machine** (BTN-2860): until the server has its key it is not hub-owned, and a machine elsewhere calls it itself until the hub's brief names the route. After "Give" the card goes at once, but the session is answered, on time or late, only when its machine has taken the brief (`reach`, `MachineNetwork.brief`), or after 15 s (`REACH_WAIT_MS`). A machine off the link is not waited for; the hub's own has the key at once.
- **When it goes** (chat archived, task done, Remove) the variable leaves the pool: the server gets the profile's value again, or runs without the key as before.
- **Never a session's**: the pool is built per request and never written to `process.env`, so `sessionBase` and a session's environment do not hold it; a server that reads the key is hub-owned (`hubOwned`), so a machine's gateway carries its calls to the hub.

## The page

- **The card.** An open request stands over the field of its chat's window, a task's or a project chat's, by the pattern of the permission card: "The session asks for the secret …", what it is for and why, a value field, the switch "Keep for the project", **Decline** and **Give** (`SecretBanner.tsx`). One card at a time, the oldest first, with a field for each secret of the request, labelled by its `label` or name. A masked field is never shown back and is not in a `<form>`, so a browser does not offer to save it as a password (as in BTN-633); an unmasked one is plain text. Enter gives. **Give** keeps each non-empty field and declines an empty one (at least one value is needed), **Decline** declines all; "Keep for the project" is one switch for the card. `secret/give {id, values: {name: value}, forProject}` and `secret/decline {id}`; a request already answered or ended is `askedSecret.requestGone`. The fake page shows a card of two fields under `?asked=login`.
- **The feed line.** A `secret_request` call is the line "Secret … given / declined / awaits your answer / declined: nobody to ask / is kept already: not asked again / not asked: others of the same service are kept" with a key icon, naming every field of the call and, for a request answered in part, "given, … declined" and "… kept already" (`FeedLine.secret`, read back from the call's answer by `secretLineOf`), never folded into a group of calls. Every agent's transcript gives it. Codex writes a call only once it has finished, so there is no "awaits" there. OpenCode keeps its calls' outputs in its database, and the feed reads that of a `secret_request` only. On OpenCode 2 the calls sit inside a program of `execute` ([opencode](opencode.md), "MCP calls"), known once it is over: no "awaits" either, and only the program's first call has an answer, so a request after it, or one whose answer the program reworded, stays a plain tool line. Even Keel's message with an answer that came after the turn is the same line, not a message of the person (`lateAnswerLine`). The value is never in the call or its answer, so neither the transcript nor Tally holds it.
- **The notification.** A waiting request is the event log's `eventLog.secret` (`src/event-log/watch.ts`): the secret's name (a request of several — their names, comma-separated) and the chat or task, placed in that chat. In the channels it is the `ask` event ("Needs you", [notify](../notify.md)) with no action: a tap opens the chat, a value is never taken through a channel.
- **Project settings → Sessions** lists the project's kept secrets (`KeptSecrets.tsx`), shown only when there is one: the name with its lifetime as a tag, under it the label and the service, then "given …". Never a value. **Replace** turns the row into a value field (`secret/replace {project, name, value}`, the lifetime and the description kept), **Remove** drops it (`secret/remove`); a secret already gone is `askedSecret.unknown`. Under the row stand the addresses a session's browser types it on without asking, each with a ✕ that takes it off (`secret/unbind {project, name, origin}`, [browser/secrets.md](../browser/secrets.md)).

## Lifetime

One value per name in a project, in the state database's `asked_secrets` (steps 93, 94, 97 and 100, [database](../storage/database.md)), `KeptSecrets` in `src/secret-requests/store.ts`. A new value of the same name replaces the old one with its lifetime. `scope`:

- `chat` — given in a project chat without the switch; goes when the chat is archived. A chat that goes on in a new session hands its secrets to the successor (`KeptSecrets.carry`, `chatArchived` in `src/service/secret-requests.ts`).
- `task` — given in a task's chat without the switch; goes when the task is done (`archiveClosed` → `endSecretsOf`).
- `project` — "Keep for the project"; stays until removed in the settings.

Every row goes with its project (`forgetProjectRows`). Open requests of an ended chat or task are dropped too, and a call still holding answers "still waiting" once.

## In a command

A given secret goes into a command without the model seeing it: `node "$EVEN_KEEL_EXEC" exec -- <command> <arguments with {{secret:name}}>` (`ek-secret`, `src/secret-requests/ek-secret.ts`). The `given` answer of `secret_request` and the tool's description tell the model so. It is an ordinary shell command, so it works for any agent and the agent's permission rules apply to it as to any other.

- **The launch key.** A session whose servers bring the `secrets` package gets two variables at each launch and resume (`runKeyEnv`, `src/secret-requests/run-key.ts`): `EVEN_KEEL_RUN_PASS`, a key of its own, and `EVEN_KEEL_EXEC`, the path of the wrapper's built `ek-secret.js` in this installation. Neither name holds KEY, SECRET or TOKEN: Codex keeps such variables out of its commands. The key is `ek1.<payload>.<signature>`: the project and the task or the chat with a random part, signed with HMAC-SHA256 by the hub's secret (`hubRunKey`, `src/link/identity.ts`, kept in `service_state` as `secrets.runKey`). The hub thus knows the owner from the key alone, after a restart too, and keeps no table of keys. A key does not expire; what it reaches does: a task's secrets go at Done, a chat's at its archive.
- **How it reaches the session** (`SessionStart.env`, `src/agent/contract.ts`): Claude takes it through `--settings`' `env` (`withSettingsEnv`, `src/claude/cli.ts`), since a `--bg` session runs in a daemon whose environment froze at its start and the SDK's copy starts with the account's; Codex through its process's environment; OpenCode and Copilot through each turn's (`turnEnv`, `src/sessions/orphans.ts`). The key never goes into the prompt, so it is not in the transcript; a timed-out CLI call's log line leaves out `--settings`' value (`CallTimeout`).
- **The wrapper** finds each `{{secret:name}}` in the arguments and asks `POST /api/secrets/use` at `EVEN_KEEL_URL` with `{key, name}` for its value. A name the hub does not give, a missing key or no answer: a line on stderr and exit code 2, and the command never runs. Otherwise it runs the command with the values in its arguments, without a shell (`node "$EVEN_KEEL_EXEC" exec -- sh -c '…'` for one), and passes its stdout and stderr through with every value replaced by `[secret:name]`, in the forms of "What is masked" below, also when a chunk cuts it (`Scrubber`, `src/secret-requests/exec.ts`). The exit code is the command's.
- **The route** (`useSecret`, `src/secret-requests/use.ts`, served by `server.ts` as `deps.secretUse`): 400 for a bad body, 403 for a key the hub did not sign, 404 for a name not given to this session ("ask for it with the tool secret_request first"), 200 `{value}`. A `chat` or `task` secret is given only to its owner's session, a `project` one to any session of the project, a package's key to none: only its server takes it ("A package's key"), and its `given` answer names no wrapper (`KeptSecrets.valueFor`, `outcomeText`). The log line `secrets: <name> of <project> used by <task|chat>` never holds the value. A session's browser asks with an `origin` too (BTN-2210): 400 for one that is not an origin of the web, 409 where no person allowed the secret, 200 `{value, origin}` ([browser/secrets.md](../browser/secrets.md)).
- **A machine elsewhere.** The brief carries the hub's signing secret (`HubBrief.runKey`, [seam](../machines/seam.md), "The brief"), and the machine mints its own sessions' keys with it. The sessions ask their machine's hooks receiver, whose `EVEN_KEEL_URL` they have; `/api/secrets/use` is one of its routes to the hub (`hookRouteOf`, `src/link/hooks.ts`), so the value is kept only on the hub and passes the link only on a use. A machine that holds the signing secret can mint a key of any project's task: it is trusted as the hub is, as with the accounts' keys it already gets.

Not covered: the value is in the command's arguments, so another process of the same machine may see it while the command runs, and the command itself may write it somewhere the wrapper does not see (a file, a request). The masking guards against a value printed by accident, not against a model that sets out to take it: it can encode the value in another way or run a command that prints it in parts.

## What is masked

BTN-2686. A program encodes what it sends: `curl -v -u login:{{secret:…}}` prints the password in base64. `formsOf` (`src/secret-requests/forms.ts`) says how a value can stand in a text, for the wrapper and for [the session's browser](../browser/secrets.md) alike. The value is matched by its UTF-8 bytes in:

| Form | What is found |
| --- | --- |
| As it is | the value itself |
| Percent-encoded | each character as `%XX`, the digits in either case, a space as `+` too; an encoder that leaves some characters as they are (a slash, say) is matched as well |
| As a JSON string writes it | `\"`, `\\`, `\/`, `\n` and the like, `\uXXXX` in either case |
| Base64 | the value wherever it starts in the encoded bytes (`login:password` of a `Basic` header), in the usual and the URL-safe alphabet, the result percent-encoded or with escaped slashes too |

- **Base64 is masked by the run**: the parts of the value's characters that a neighbouring byte shares cannot be told apart, so the whole run of base64 characters around a found part goes, with its `=`.
- **A value under 6 bytes** (`BASE64_FROM`) is not looked for in base64: it leaves 2–5 characters there, which other text would match by chance.
- **Held back in the wrapper**: what could start a writing of a value, and a base64 run that has not ended, both until more comes or the command ends. So a finished line goes out at once; a last word without a line break waits for what follows it. A run longer than 64 KB is let go as it comes: a value found in it masks from the last few characters still held to the run's end, not what already went out.

**Not masked**: base64 broken into lines (`base64` and `openssl` wrap a long input), hex, UTF-16, gzip, a hash, a value encoded twice (a JSON string inside another), HTML entities, a value changed in letter case or cut into parts.

## Where a value is not

The value is only in `asked_secrets` and the state database's backups ([backup](../storage/backup.md)); a package's key also in the hub's memory and its server's environment or request; any other secret also passes through the wrapper's command while it runs ("In a command") and, once typed by the browser, stays in the page and in the memory of the machine's service until the browser closes ([browser/secrets.md](../browser/secrets.md)). The log names a secret, its project and its chat or task, never a value; the page's state carries names, descriptions, lifetimes and dates (`keptSecrets`, `secretRequests`), never a value; `config-export` exports no table of it.
