# The README badge

A project can show its chain in its README the way a CI badge shows a build: an SVG with the tasks being worked on,
the chain's queue, the milestone and a few numbers from the stats. The service builds the state and pushes it to a
Cloudflare Worker (BTN-916), the Worker stores the last state and draws it on every request. Nothing reaches the
machine running the service from outside: the README's `<img>` hits the Worker, never the service.

The code is in `src/badge/`; the service's wiring is `src/service/badge.ts` (`wireBadges`); the Worker is
`deploy/badge/` ("The Worker" below).

## The state: contract v1

`BadgeState` in `src/badge/model.ts` is what the service pushes and what `renderBadge` draws; `BADGE_VERSION` is `1`.

Later keys were added to v1 without a new `BADGE_VERSION`. A Worker deployed before a key reads it as follows
until it is updated ("The Worker" below); a state without the key, from an older service, is drawn the old way too:

| Key | Task | A Worker deployed earlier |
| --- | --- | --- |
| `chain.tasks[].doneAt`, `milestone.queued` | BTN-970 | ignores them: no times under the chips, the milestone as done and "to go" |
| `chain.queued` | EKR-149 | ignores it: "+N" counts only the sent chips that did not fit |
| `active[].state: 'limit'`, `until` | BTN-969 | refuses the whole push (added before the first release with the badge) |

- `v`, `at` (ISO time of the push), `project` (`key`, `name`).
- `active` — the tasks with a live session: `key`, `titleEn`, `agent`, `model`, `startedAt`, `state` (`working` |
  `waiting` | `limit`), `until` (of a `limit` task: when its limit resets), `action` (`{ tool, text }`), `context`
  (whole percents). The session is the one the chain names (`current.sessionId`); a task handed over to a new session
  that has no transcript yet shows no `agent`, `model`, `action` or `context` until it has one, never its earlier
  session's. Only a task with no session id at all is matched to a session by its key.
- `chain` — `state` (`running` | `paused` | `stopped` | `idle`), `next` (the task the chain takes next, `null` — none),
  `tasks` (chips: the last 5 done ones, the working, the waiting, the ones on a limit and the first 12 of the queue; a
  done chip may carry `doneAt`), `queued` (the length of the whole queue, below).
- `milestone` — `{ name, done, left, queued? }` or `null`: `left` is every open task of the milestone, `queued` those
  of them the chain takes (below).
- `stats` — `sessions`, `medianCost`, `medianMinutes` ("Stats" below).

The project picks its fields (`BADGE_FIELDS`); a field not picked leaves **no key**, never `null`
(`badgeStateOf` in `src/badge/collect.ts`). A task's tracker title never reaches the Worker: only `titleEn`, the English
title ("English titles" below); without it the badge shows the key alone.

A fix of main (`ABC-FIX`, `docs/chain/main-ci.md`) and a release carry (`EKR-CARRY`, the session that merges a release
project into the project it goes on in, `docs/chain/projects.md`) run under a name of their own, with no tracker task;
each run is an episode, `ABC-FIX.3`. Their title is their own ("English titles") and their milestone the next task's
(below).

### Close times and the milestone's split (BTN-970)

Both come with fields already there, not a new choice of `BADGE_FIELDS`: `doneAt` with `chain`, `queued` with
`milestone`. Times are the service's local clock with its offset (`2026-11-10T03:40:00+01:00`), never a zone's name:
the picture prints the digits as written, so the night shows by the maintainer's hours (`src/badge/dates.ts`).

- `doneAt` comes from the chain's archive of closed tasks (`closed_tasks`, written when the chain sees its task
  closed). The last done chips are picked by it; a task closed past the chain has none, and its chip stands before the
  dated ones, by number.
- `queued` counts the milestone's open tasks that are in the chain's order — the tasks its rules take (status, labels,
  blockers) — or in work. The rest waits for the maintainer: Backlog, skipped labels, waiting blockers.
- The milestone is the one of the task in work or of the next one; with neither, the one of the task the chain closed
  last, so an idle badge still shows what waits for the maintainer. A fix or a carry does not count as a task in work
  here (EKR-138): while one runs the card stays, by the next task or the last closed one. A carry never brings the
  release project's milestone: the card counts only the badge's own project's tasks.
- No release date (BTN-1197). BTN-970 also sent `eta`, `queued` over the chain's pace of the last 7 days, and
  `target`, the milestone's `targetDate`; the forecast missed the milestone's growth (v0.3 grew from ~50 tasks to 200+
  while it kept saying "soon") and the tracker's date read as a promise. The service sends neither; the Worker still
  accepts them, well-formed, from an older service, and the picture ignores them, so they vanish without a redeploy.

### The queue's length (EKR-149)

`chain.queued` is every task of the chain's order past those in work, of any milestone; `chain.tasks` carries only the
first 12 of them (`QUEUED_CHIPS` in `collect.ts`). The key goes with the `chain` field. The picture makes the chips fit
its width by dropping the older done chips first, down to one, which counts nowhere, then chips from the end, each one
more for "+N"; N starts at the queue not sent. A queue of 30: 12 chips sent, 18 not; 5 of them cut for width — "+23".

### A task on a spent limit (BTN-969)

A task is `limit` while the chain holds it on a usage limit it has neither resumed nor handed over yet
(`CurrentTask.limit` with `acted: null`, not a retry after an overload), or while its session's state lamp on the page
(`SessionView.lamp`) is `limit`. `until` is the hold's reset time, an absolute one: the Worker counts "resets in …"
when it draws, like the age of the push; a reset nobody knows (a key out of money) leaves no key. Such a task has no
`action` and its status line is not read: the session makes no call. Nothing of the account, its switch or the pool is
in the state — when the chain goes on earlier, on another account, the task is `working` again and the badge explains
nothing.

### The action text

`badgeActionOf` (`src/badge/action.ts`) decides what a tool call says, at the transcript's parse
(`FeedLine.badge` in `src/sessions/transcript.ts`):

- file tools — the path inside the repository; a path outside it shows only the tool;
- `Bash`, `PowerShell`, `Agent`, `Task` — the call's own `description`; a bare command shows only the tool;
- `Skill` — the skill's name;
- an MCP call or any other tool — the tool alone (for MCP, the tool's part of the name).

The text is cut to 60 characters. A line of an agent whose parser sets no `badge` (Codex and the rest) shows the first
word of its feed line, the tool.

### The agent's own status line (BTN-932)

The default text is what the agent writes anyway. A more human one ("Writing tests for the Linear scale") comes from
the agent itself, without a tool and without a word in the task's prompt:

- **The request.** The `agent-bridge` plugin's mailbox hook calls `POST /api/sessions/<id>/mail` on every tool call
  (`docs/sessions/chat.md`). On `PreToolUse` and `PostToolUse` the answer may carry `context` next to `message` —
  `statusRequest()` (`src/badge/status.ts`), which the hook (plugin 0.15.0) puts into `additionalContext` after the
  mail: add one line `status: …` next to the next tool call, in English, up to 60 characters, no names, paths or
  addresses. An older plugin ignores the key.
- **When** (`BadgeWiring.statusAsk`, `src/service/badge.ts`) — only if all hold:
  - the chain runs this session now (the mail route answers 404 to a session the service does not know, before
    asking);
  - its project's badge pushes and shows the `action` field — the config is read at every call, so a badge turned
    off mid-task stops the requests at the next one;
  - the project's last push went through (`BadgePusher.pushed`): with none yet, no secret or a failure the status
    would go nowhere;
  - the session's agent writes a status (`SessionView.badgeStatus` is not absent: Claude Code only);
  - both the last status and the last request are 2 min old or more (`STATUS_ASK_MS`, `StatusAsks`, in memory).
- **Not a tool**: a `badge_status` tool would cost one more API request per status, each rereading the whole context.
- **Reading it.** `TranscriptFold` sees the request's mark in a hook attachment, as it sees mail, and takes the last
  `status: …` line of the next assistant text of the same turn (`statusLineIn`): one line per request, none after a
  new prompt of the user. A line nobody asked for is ordinary text. The taken line is hidden from the chat's feed.
  `statusTextOf` flattens it, cuts it to 60 characters and refuses anything but printable ASCII — the badge's fonts
  hold nothing else; a refused line clears the status.
- **Showing it.** `badgeStateOf` puts the status in place of the action's text, the tool kept for the icon, while it
  is younger than 5 min (`STATUS_FRESH_MS`) and passes the filter below (`BadgeInputs.statusOk`; a caught line is
  logged as "the status line"). Otherwise the badge shows the default action: it is never empty for want of a status.

Never run live ([unverified](unverified/page.md#the-badges-status-line-from-the-agent-btn-932)).

## The filter of private data

The badge is the one place where the chain's state leaves the machine for a public picture, and two of its texts are
free: a command's `description` (the agent writes it) and `titleEn` (a model translates it). `stateOf` in
`src/service/badge.ts` — the one state the push, the preview and "Check" all take — passes it through `withoutPrivate`
(`src/badge/privacy.ts`, BTN-931), so the preview shows exactly what would be pushed. A new free text of the state gets a
`PrivacyField` and a branch there. The agent's status line is judged earlier, while the state is built (`statusOk`
with the same list and layers): a caught one must give way to the default action, not to the bare tool.

**Layer 1, the service's own strings** (`bannedFor`, `src/service/badge-private.ts`), built anew for each state, so a
changed setting applies at the next push:

- the agents' account folders, their names, e-mails and organisations, the apps' accounts and folders, the pool entries;
- the machine's user and name, the user's folder of the home path and of the projects' paths (a service running as
  another user still has it), `CLAUDE_CONFIG_DIR` and `CODEX_HOME`;
- every tracker and CI profile: its name, login and each field that is not a secret, the tracker link templates,
  `EVEN_KEEL_HOST` and `allowedHosts` — an address also gives its host, a `*.ts.net` host its tailnet;
- `user.name` and `user.email` of the service's git and of the project's repository (`git config --get`, read in the
  background at most every 15 min) — a name also by its words, an e-mail also by its part before `@`;
- the key, name, task prefix and tracker project of every other project.

`bannedOf` lowers the case and leaves out strings shorter than three characters, a list of common words (`COMMON`) and
the badge's own project. `COMMON` holds plain words (an account folder named `work` must not empty the badge), the
words accounts and profiles are labelled with (`key`, `free`, `balance`, `organization`: the account "OpenRouter Key"
gives the list each of its words) and the names of the products Even Keel works with (agents, providers, trackers,
Tally). Found live: the title "… sent to Tally instead of key" was dropped for the word `key` (BTN-974). A new word
goes there only when it names nobody. A string counts only where it stands as a word, in any case: the key `NAM` does
not hide "name".

**Layer 2, shapes** (`looksPrivate`):

- secrets by prefix (`sk-`, `gh?_`, `github_pat_`, `glpat-`, `xox?-`, `AKIA`, `eyJ`), `name=value` and
  `password: …`-like pairs, `Bearer …`;
- any URL, e-mails, phone numbers (`+` and seven digits, or ten digits; dates and times are not counted), IPv4, IPv6 and
  MAC addresses, `localhost`, hosts;
- absolute paths: a drive, a UNC share, `~/`, a slash-led path of two segments or more.

A four-part number is an IP address, a three-part version is not; a dotted name is a host unless its last part is a
file ending of `FILE_ENDINGS` or a camel-case word, or it follows a `/`. The tests pin down:

- passes: `src/x.ts`, `x.ts`, `chain.excludedLabels`, `/stats`, `1.2.3`, `vitest@3.2.1` and `tasks@even-keel` (no
  e-mails);
- caught: `state.tasks`, `example.io`, `/home/john/x`, `1.2.3.4`.

**A caught text is left out, never masked**: a title leaves no `titleEn` key and the picture draws the task's key
alone, with no word in the title's place; an action keeps only its tool (`{ tool, text: tool }`), and an action whose
tool itself is caught becomes `null`. Not sure — not published: an exception inside the filter drops the text, and
until the repository's git identity is first read every free text is dropped. The log gets one line per project, field
and layer for the service's lifetime, without the text:
`badge: ABC: the action text is left out, it looks like a secret, a contact, an address or a path (layer 2)`.

What it does not catch: a person's, a company's or a client's name the service does not know. Only the translation
prompt asks for those to be replaced, and only in the title; an action's description goes as the agent wrote it. The
project's own key and name, the milestone's name and the agent's and model's names are not filtered: the project
picks those fields itself.

## Stats

`stats` are Tally's numbers over the last 30 local days (`src/badge/stats.ts`): the session count, the median cost of
done tasks at API list prices (`priceEstimate`, else `cost`) and their median active minutes. The read is `/stats`'s
`period` with `scope=all` (chain and hand sessions alike) and test projects included, as the project page's strip
reads it: a project's own numbers count it even when it is flagged a test project, which only hides it from the
overall page ([`stats.md`](stats.md)).

- **Key and cache.** Read in the background at most every 15 min, cached in memory by the project's current key from
  the live config, not its GUID: projects sharing a key share the numbers and the reader's `firstByKey` repository
  mapping, as on `/stats`; a changed key never shows the previous key's numbers. Without a key the badge has no
  numbers; an empty period read fine shows `0 sessions` without medians. A restart reads anew.
- **The first read** waits 1 min after a start (`BADGE_FIRST_STATS_MS`, BTN-1531): the start holds the event loop for
  its first half minute, and a read then missed the reader's 5 s connect timeout (`error: timeout expired` — 56 of 59
  failures of 19–22.11 were in the first minute), while one a minute later went through.
- **Failures** are not cached for 15 min. `off` (the reader not up yet) and `newer` (Tally's schema is newer than the
  running service knows: a newer build's collector migrated it, until the service restarts) are retried every minute
  (`BADGE_STATS_RETRY_MS`, BTN-1282). `error` and a thrown read (a statement timeout, a lost connection) are retried
  after 1 min, then after 2, 4, 8 and at most 15 min, back to 15 min after the next `ok` (BTN-1351): a read the database
  cancels must not load it every minute. The last good numbers stay on the badge until the next `ok`; before the first
  one there are none.
- **The log** gets a failure once per change of its kind (`badge: the stats of <key> are not read (…)`) and the
  recovery once (`… are read again`).

## English titles

`BadgeTranslations` (`src/badge/translate.ts`, BTN-918) translates only the current tasks of an enabled badge whose
fields include `title`. No task or an empty title means no request. Preview and Check can read an existing translation
with publishing off, but do not ask for a new one. Requests run in the background: until a title is ready, the badge
shows the task's key alone.

- **The request** uses the classifier's live `TALLY_LLM_URL`, `TALLY_LLM_KEY` and `TALLY_LLM_MODEL` (`llmSettings`,
  `tally/src/classify.ts`): `POST <url>/chat/completions`, bearer key, `temperature: 0`, the default model
  `google-gemini-3.1-flash-lite`; LiteLLM owns model fallbacks. Timeout: three minutes, like the classifier. The user
  message is **only the title**, never the task's description, comments or question. The system prompt asks to
  translate close to the title's words, never retelling it, shortening only past 90 characters, with code and file
  names unchanged, and to replace names of people, companies and clients, addresses and e-mails with general words.
- **`KEEP` and `NONE`.** The model is asked for every title, English ones too: it is the layer that keeps a client's
  name off the public picture. `KEEP` answers a title already in English, within 90 characters and with no names or
  addresses (BTN-1784), and takes the original word for word, through the cleaning below; a `KEEP` for a title with
  letters outside the Latin script is an unusable answer, retried after the pause. `NONE` answers a title that makes no
  sense without its names (BTN-931): kept as an empty title, so the badge shows the key alone and the title is not
  asked again, even after a change of the LLM settings.
- **Not translated**: a release carry, "Carrying release v0.3 into dev" (EKR-138) — the version from the release
  project's `branch` (`release/v0.3`; a branch with no version is named whole) and the `branch` of the project it goes
  into, never a literal; a fix of main, "Fixing the red dev" (EKR-137) — the `branch` of the project the fix is of. With
  no tracker task and a meaning known exactly, they are the one exception to a task without a translation showing its
  key alone (BTN-974). Both go only with the `title` field picked.
- **The answer** loses Markdown, HTML tags, controls, formatting characters, surrounding quotes and extra whitespace,
  then is cut to 90 Unicode characters. Then it passes the filter of private data like any free text; the titles of a
  fix and a carry pass it too.

### The cache

`badge_translations` (`docs/storage/database.md`) keys a title by its tracker source (kind, profile and tracker
project; built-in trackers use the project GUID), task id and SHA-256 of the original title, and keeps `prompt`, the
version of the prompt it was translated by (`PROMPT_VERSION`, bumped with every change of the prompt; null — the
first). A title of another version is asked again like a failed one, its old answer shown until the new one replaces
it; a failed request leaves the old one. A `NONE` of any version is kept. An in-flight request is shared by all badge
consumers. Success stays cached across restarts and changes of model or credentials; a changed title uses another
cache key.

An attempt is saved **before** the request: missing settings, failure, an empty answer or a restart during a request
leave no `titleEn` and delay another attempt for at least 30 minutes. Each failure reason is logged once per service
lifetime and set of settings, without the response body, original title or credentials.

A live change of the URL, key or model (BTN-955) lifts that delay for every failed title, in memory and in the table
(`attempted_at = 0`), and lets each reason be logged again; a request still in flight under the old settings starts no
delay either. Ready titles are kept. The change is seen by the running service only: settings edited while it is down
leave the saved delay to run out.

`badge_translation_spend` retains the usage as Tally message rows, even for an unusable title. The next collector run
reads it through the state database's owner and writes `messages` (`entrypoint: badge-translate`, account `litellm`,
project and folder as for the classifier). Message ids make replay idempotent after a failed collection; the retained
ledger also lets translation work while Tally is off. The classifier's free Gemini/Gemma prices are 0, tokens visible.
The live LiteLLM request and free-tier accounting are unchecked (BTN-919,
[unverified](unverified/page.md#the-badges-english-titles-btn-918)).

## Modes

`badgeMode` (`src/badge/render.ts`) by the state's age and the chain, checked in the table's order — the first row
that holds wins, so a paused chain whose state is older than 60 min is `offline`:

| Mode | When | Drawing |
| --- | --- | --- |
| `unpublished` | no state yet | a placeholder |
| `offline` | older than 60 min | still, "OFFLINE" with "last seen …" at the right edge, the last tasks frozen |
| `still` | the chain is paused, stopped or idle | still |
| `stale` | the chain runs, 5–60 min old | animated, the dot grey |
| `live` | the chain runs, the state ≤ 5 min old | animated |

## Drawing

`renderBadge` returns an SVG document 840 px wide: no script, no outside resource. The layout follows BTN-915's
mockups (its attachments). No fact is joined to another with a `·` (BTN-1385): each stands in its own cell 16 px apart
or in a grey plaque.

- **The header** — the state, what the chain does ("`<project>` is being built right now", "the agent asked the
  maintainer…"; an idle chain's next task as "next up `ABC-7`") and the age of the push. While no task works and one
  is on a limit it says "WAITING", then "`<project>` waits for the usage limit to reset". With no task in hand a
  running chain draws "no task in hand" and "next up `ABC-7`" under the header.
- **The agent line** — the number of tasks in work when there are several ("2 tasks"), the model with the agent's icon
  in front (the page's own icons: Claude's star, Codex's hexagon; with no model the plaque names the agent), and a
  clock with how long the task has run.
- **Tasks in work.** One task gets a large title with the agent line under it; several share rows with that line on
  the right. A fix's and a carry's title is their own ("English titles"). A task with no title has the agent line on
  its key's line, right after the key, online and offline alike, its bar where it stays (EKR-137).
- **The bar.** The tool's icon, the action in the agent's colour (yellow for Claude, blue for the rest), a blinking
  cursor, the context fill with a glowing edge and `context N%`. A waiting task has a dashed "waiting for the
  maintainer's answer" bar instead, and one on a limit the same bar with a pause mark, "waiting for the usage limit"
  and a muted "resets in 2 h" cell (left out once the reset has passed).
- **Chips** name a task of the project by its number (`895`), one of another project by its key, a done one with
  `Nov 10 03:40` under it (the month by name: `11-10` reads two ways); the badge is 18 px taller only when a chip has
  a time.
- **Cards** under the chips. The milestone's on the left: its name and "next release", a bar of done (green), queued
  for the agent (blue) and with the maintainer (hatched in the waiting colour) with 3 px gaps, and a legend that leaves
  a part of no task out. The stats' on the right: a 100 px tile per number (`1,710` / sessions / last 30 days,
  `$2.41*` / per task / median, `11 min` / per task / median) with "* at API list prices" under it. A number not picked
  has no tile; without tiles the milestone takes the whole width, and without a milestone the stats' card stays on the
  right.
- **Colours and motion.** The colours are the page's tokens from `web/src/styles.css`, copied into
  `src/badge/theme.ts` for the dark and the light theme. Animations are CSS in the SVG's own `<style>`, off under
  `prefers-reduced-motion`.
- **Text.** `<title>` and `aria-label` carry the full text; a cut title is cut by the fonts' width table, the same one
  the browser draws by.

### Fonts

Inter 4.1 (400 and 600) and JetBrains Mono 2.304, subset to printable ASCII and a few signs, embedded as WOFF2 in
`src/badge/fonts.generated.ts` with their glyph widths; an unknown character counts 0.72 em. Their licenses (SIL OFL)
are in `src/badge/fonts/`. To rebuild (fontTools with Brotli):

```sh
python scripts/badge-fonts.py <Inter-Regular.ttf> <Inter-SemiBold.ttf> <JetBrainsMono-Regular.ttf>
```

## Pushes

`BadgePusher` (`src/badge/push.ts`) posts the state to `<url>/push/<slug>` with `Authorization: Bearer <secret>`:

- a change goes at once, unless the last attempt was less than 2 min ago (`BADGE_MIN_GAP_MS`: the free KV takes 1000
  writes a day) — then on the first tick after the gap;
- without a change, a pulse every 15 min (`BADGE_PULSE_MS`), so the Worker sees the service alive;
- a badge turned off or removed gets one last state with `chain.state: 'stopped'`;
- a failure is logged once per reason and retried after the same 2 min; without the secret — one log line, no push.

The service ticks on a state change (at most every 15 s, `BADGE_WATCH_MS`) and every 30 s. Each tick builds each
badge's state anew, and a change cannot go out more often than every 2 min anyway: a tick every 2 s took about 3 % of
the hub's main thread (BTN-2153).

### The warm-up after a start (BTN-973)

A service just started knows the chain's current task from its database, but not yet the queue, the milestone, the
session or the numbers: a push then would show a stump of the state for the 2 min of the gap. So a project's badge is
not pushed until everything its state is built from was read once (`warmedUp` in `src/service/badge.ts`):

- every tracker the project reads (its own and its feeds) and the sessions (`agentsRead`) — the `read` of `wireBadges`;
- the stats, when a stats field is picked and the project has a key: only an `ok` answer counts ("Stats" above);
- the git identity of the filter of private data.

The wait ends after 2 min from the start at the latest (`BADGE_WARMUP_MS`): a tracker that is down or off, or a read
that hangs, gets one log line and the badge is pushed with what there is. A usual restart with the wait stays under the
5 min after which the Worker's picture turns `stale`. Meanwhile the Worker keeps the last state. A project once pushed
never waits again, a badge turned on later waits only inside those first 2 min, and the preview and the dialog's
"Check" never wait.

## Setting and secret

- `badge` — a project setting (`docs/settings.md`): `null` — no badge, else `{ on, url, slug, fields }`. The project
  form leaves it alone; the badge's dialog writes it (below), `config-import` by hand. A bad value gives the notice
  code `config.badge`; it applies live.
- `EVEN_KEEL_BADGE_SECRET` in `.env` — the Worker's push secret, one for all projects.

## Preview

`GET /api/projects/<id>/badge.svg?theme=dark|light` draws the badge of the service's current state (anything but
`light` is dark), `no-store`; an unknown project is 404. It does not need the badge to be on. `still=1` draws it
without animation whatever the mode (`RenderOptions.still`): one frame for the PNG.

### No PNG from the Worker (BTN-920)

A post on Reddit or LinkedIn takes neither SVG nor a picture by link, so it needs a snapshot: the dialog's "Download
PNG" gives one, taken once by the maintainer for a post. A `/<slug>.png` on the Worker would need resvg as wasm, a
large part of the free plan's 3 MB script limit, and an 840 px render at twice the size with embedded fonts within the
free plan's 10 ms of CPU per request (neither measured), and it would serve only a site that loads pictures by link yet
refuses SVG — none is known (dev.to not checked).

## The dialog

Project settings → Repository has a line "README badge" after the Repository card (`BadgeButton.tsx`, the look of
"Project packages"): off, no address yet, or `published: <host>/<slug>`. It opens `?badge=1` over the project page,
the settings tab kept (`BadgeDialog.tsx`, lazy). Four cards, each change written at once — no "Save" of its own:

- **Where to publish** — the switch `on`, the Worker address (`url`) and its name on the Worker (`slug`, the project
  key in lower case until one is given, `defaultSlug`), written on blur or Enter; the push secret through
  `secrets/set` (the page sees only whether it is set; one from outside `.env` disables the field); a link to
  the guide's page on the documentation site (`DEPLOY_GUIDE`). "Check" pushes the project's current state to the address and name in the
  fields, saved or not, then reads the picture back (`checkBadge`, `src/badge/check.ts`); its answer is a band under
  the button (the codes below).
- **What to show** — eight switches over `fields` (`BADGE_GROUPS` in `badgeParts.ts`): tasks in work and the action
  (`agent`, `model`, `time`, `action` together), context, the chain, the milestone, sessions, median cost, median time,
  English titles. The dialog always writes the full list.
- **Preview** — the picture from the preview route above, dark or light, fetched again as the state moves but at most
  every 5 s, and at once when a field changes. "Download PNG" (BTN-920) fetches the same picture with `still=1` and
  rasterizes it in the browser (`badgePng` in `web/src/pages/badgePng.ts`: an `<img>` of the SVG drawn on a canvas at
  twice the size; the embedded fonts draw there too), saved as `<slug>-badge-<YYYY-MM-DD-HHmm>-<theme>.png`
  (`badgePngName`, local time). A failure is `t.badge.pngFailed` under the button.
- **For the README** — the link a press on the badge leads to, guessed from the project's remotes (`releasesLink`:
  a GitHub remote's releases first, then GitLab's `/-/releases`, then any other hosted one), editable and not saved;
  under it the snippet (`badgeMarkdown`): a `<picture>` with the light theme for a light reader and the dark one
  otherwise, inside `<a>` when the link is not empty. Without an address and a name only a line saying so.

"Check" answers, in the order it checks:

| Code | When |
| --- | --- |
| `badge.url`, `badge.slug` | the address or the name is bad |
| `badge.noSecret` | no push secret |
| `badge.unreachable` | the push did not reach the Worker (the network error only in the log) |
| `badge.refused` | the push got 401 |
| `badge.notWorker` | 404 |
| `badge.rejected` | 400 |
| `badge.pushStatus` | any other error |
| `badge.imageStatus` | the push went through, the picture did not answer 200 |
| `badge.notSvg` | the picture is not an SVG |
| `badge.checked` | the Worker took the push and draws the badge |

The commands: `project/badge` `{ project, badge }` — `badge.url`/`badge.slug` for a bad address or name, else
`ConfigStore.saveBadge` (`withBadge` in `src/config-form.ts`) and a push tick; the query `project/badge/check`
`{ project, url, slug }` → `{ ok, notice }`. In `dev:fake`: `?badgeState=filled`, `?badgeCheck=refused|unreachable`
(`docs/web/fake-states.md`).

## The Worker

`deploy/badge/` is the Cloudflare Worker a user deploys for their badges (BTN-916): `src/worker.ts` (`handle`), KV bound
as `BADGE`, the secret `BADGE_SECRET`. How to deploy and connect it is `docs/guide/badge-worker.md`, written for users; the folder's `README.md` links that page and keeps the table of what the Worker answers. `npm run dev` in the folder runs the Worker locally, with `BADGE_SECRET=...` in `.dev.vars` as in `.dev.vars.example`.

- `POST /push/<slug>` — the bearer secret, compared by SHA-256 digests; none set on the Worker refuses every push (401).
  The body (at most 64 KB) must be a state of version 1: `parseBadgeState` (`src/state.ts`) checks the type of every key
  `renderBadge` reads, a left-out field is absent, never `null` (except `milestone` and `action`). 400 otherwise, 204
  and one KV write on success.
- `GET /<slug>.svg?theme=light` — `renderBadge` with `now` taken at the request, so the age and the modes are counted
  when the picture is shown; a missing or unreadable stored value draws the `unpublished` placeholder.
  `Cache-Control: no-cache, max-age=0`, a strong `ETag` of the SVG's SHA-256, 304 on a match (`W/` and `*` too).
- `GET /<slug>.json` (BTN-1785) — the numbers for the docs site's build (`even-keel-docs`, which reads it about once a
  day in GitHub Actions; no visitor's browser calls the Worker, so no CORS): `{ "at": <the push time>, "stats": {
  "sessions", "medianCost", "medianMinutes" } }`, `at` being the time "updated N min ago" counts from. Nothing else of
  the state — no tasks, titles, chain or milestone. A missing or unreadable stored value is 404, never `{}`, so the
  build tells "no data" from zero. A number the project did not pick on the badge ("What to show") is never pushed
  (`statsOf` in `collect.ts`), so its key is absent here too, and `stats` is `{}` with no stats tile picked or no stats
  read; the site keeps its fallback numbers for a missing key. The same headers as the SVG, `application/json`.
- The slug follows the service's rule (`src/badge/settings.ts`); any other path or method is 404.

### Kept apart from the package

The folder has its own `package.json` (`even-keel-badge-worker`: wrangler, vitest, typescript), is not in the root
`files`, and the root dependencies have no wrangler. The Deploy to Cloudflare button takes a subfolder URL as the root of
the user's new repository and fails a build that reaches outside it (Cloudflare's deploy-button docs, read 2026-11-09),
so the Worker cannot import `src/badge/`: it takes the drawing from the npm package `even-keel-badge` (BTN-941).

- **The package** is `packages/badge/`: `package.json`, `tsconfig.json` and `build.mjs`, no source of its own. Its entry
  is `src/badge/drawing.ts` (`renderBadge`, `badgeMode`, `BADGE_VERSION` and the state's types); `build.mjs` compiles it
  with what it imports into `packages/badge/dist` and copies the fonts' licenses (`dist/fonts/`) and `LICENSE`. `files`
  is `dist` alone, so `push.ts`, `collect.ts`, `settings.ts`, `action.ts`, `stats.ts` and the tests never ship;
  `src/badge/drawing.test.ts` fails if the entry reaches a module of the service or any import outside `src/badge/`.
  `npm pack --dry-run` in the folder builds and lists it.
- **Its version** is Even Keel's: the file says `0.0.0`, and `publish.yml` sets the tag's version before publishing it
  with the release (`docs/releases.md`, "Publishing to npm"). A change of the drawing reaches deployed Workers only
  with a release.
- **The Worker** depends on `even-keel-badge@latest` and keeps no lock (`/deploy/badge/package-lock.json` is in the
  root `.gitignore`): Cloudflare's build installs the latest release each time, and a lock could only name the release
  before the one whose tag publishes the package. Between a release's push to `main` and the end of its `Publish` run
  the button would install the previous version.
- **In this repository** the Worker sees the current `src/badge/`, not the published package: the root `vitest.config.ts`
  aliases `even-keel-badge` to `src/badge/drawing.ts`, and `npm run typecheck` checks the folder through
  `packages/badge/worker.tsconfig.json` (its own `tsconfig.json` — DOM types, no Node — plus that one `paths` entry).
  The folder's own `tsconfig.json` has no `paths`: a user's clone resolves the package from `node_modules`.

The Worker's tests (`deploy/badge/src/worker.test.ts`, a fake KV) run in the root `npm test`. `npx wrangler deploy
--dry-run` in the folder bundles it (66.53 KiB with the packed `even-keel-badge` installed from its tarball,
2026-11-09), and `wrangler dev` served pushes from `postBadge` live (`docs/verified/page.md`).
