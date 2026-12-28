# Updating from the page (BTN-163, `src/updates/`)

The update window on the page (`docs/web/header.md`, "Updates") sends `updates/install` or `updates/revert`; the service side is `Updater` (`updater.ts`), the process that does the work is `run.ts` over `runner.ts`. The same process runs a rebuild after a green push ("Rebuild mode"), a restart on the same folder (`updates/restart`, "Restart mode") and a machine's catch-up with its hub ("Follow mode"). A container has no button at all ("Containers" at the end).

## Who may

`updateBlock` (`model.ts`) gives the reason there is no button, the first that holds of:

1. the checkout is still being read;
2. it is not a git checkout (`readCheckout`, `checkout.ts`);
3. Even Keel does not run under a service manager it can drive (`serviceControl`, `control.ts`): the parent process is the tray host of the start at sign-in or a Windows service in `tasklist /svc`, a systemd user unit, a launchd agent;
4. the checkout has tracked changes (`git status --porcelain --untracked-files=no`);
5. HEAD is not on the tag of the installed version. This keeps a developer's checkout (`dev`, a task branch) and one the CI rebuilds out: they update by `rebuild.ps1` or `rebuild.sh` ("Rebuild mode").

The checkout is read at the start and every 10 min. **A package** has no checkout (`packageBlock`): it needs a global install whose `--prefix` is known (`globalPrefixOf`, `prefix.ts`; `global` otherwise — a local install, the npx cache) and a service manager.

## Revert

`logs/update.json` is the record of the last run (`UpdateRecord`). "Revert" is offered only after an update that went through, to the version it came from (`previousOf`), and only when the storage versions it recorded equal the running ones: `{schema: SCHEMA_VERSION, database: SQLITE_VERSIONS + STEPS.length, tally: TALLY_SCHEMA_VERSION}`. The database's version goes on from the numbering of the `node:sqlite` file it replaced: `SQLITE_VERSIONS` (2) are that file's versions, imported once into PGlite (`src/storage/database.ts`). Otherwise `previous.blocked` is `storage` and the page explains the manual way back. A revert release (one that takes back an earlier release, `### Reverted` in its notes) is an update like any other, so it may come after a storage change; the rule is in `docs/releases.md`.

## Settling

Before the process starts, the service waits up to 5 min (`SETTLE_MS`) until `busyChains` (`settle.ts`) is empty: no unpaused chain is launching, handing over or closing a task. The page shows the projects waited for (`progress.waiting`). Not counted as busy:

- **A chain waiting for the CI of main** — for a rebuild that CI is the run calling it, and the wait survives a restart (`state/`). The project's own check (`ciWait.local`) counts.
- **A limit hold** (`limitUntil` or `modelWeek`) with no current task or closing, when its reset is more than 60 s away (or unknown for `modelWeek`). At 60 s or less, or past the reset, the chain counts.

A chain that never settles is not waited for past the 5 min.

## The update process

The service cannot update itself: `git checkout`, `npm ci` and the build replace its own code, and stopping it kills its children on systemd and launchd unless they are detached. So `launchRunner` (`launch.ts`) copies the compiled `dist/src/updates/` to a fresh folder in the OS temp folder (with a `package.json` of `"type": "module"` and the mark `.even-keel-update`), writes the plan there and starts `node run.js plan.json` detached (`detached`, `stdio: 'ignore'`); the service goes on answering. The runner's modules import only `node:*` and each other, so the copy runs alone, and it deletes its folder when done.

It survives the stop of the service, as the sessions do: the Windows host kills only its node child (`Process.Kill`), the systemd unit has `KillMode=process`, the launchd agent `AbandonProcessGroup`.

**The answer** is the last step of every run: the process polls `GET /api/state` (`stateUrlOf`: `EVEN_KEEL_HOST`, a wildcard through loopback) for 2 min (`ANSWER_MS`) until a start later than the one before the run answers with the target version, and the same start still answers 10 s on (`STEADY_MS`), so a service crashing in a loop does not pass.

**Its key** (EKR-167). The process reads `/api/state` with `EVEN_KEEL_TOKEN` of its environment, the service's at the launch with `.env` in it, as a bearer (`readServiceState`, `state-read.ts`). Without a sign-in the guard lets in only loopback names, and with `EVEN_KEEL_HOST` set to a LAN or tailnet address the request comes by that address. An older version's process sends no key, so the guard gives its `GET /api/state` from this machine by that address the probe (`updateProbeOf`, `settle.ts`; `docs/web/sign-in.md`): what the settle and the answer read and nothing else. Before it, 0.3.x → 0.4.0 on such a host got 401 for 2 min and rolled back.

**The steps** (`stepsOf`, `steps.ts`):

| Run | Steps |
| --- | --- |
| update | stop, `git fetch --tags`, checkout, `npm ci`, `npm run build`, start, answer |
| revert | the same without the fetch |
| package | stop, `npm install --global --prefix <prefix> even-keel@<version>` (`install`), start, answer |
| rebuild, `package-lock.json` newer than the installed one | wait for the chains, stop, `npm ci`, build, start, answer (the running service holds esbuild's binary) |
| rebuild, the lock unchanged | build, wait for the chains, stop, start, answer |
| follow, the lock unchanged | `git fetch --all --tags`, `git checkout --detach`, `npm run build:machine`, stop, start, answer: the hub's contact (BTN-1823) |
| follow, the checkout changed `package-lock.json` | `git fetch --all --tags`, `git checkout --detach`, stop, `npm ci`, `npm run build:machine`, start, answer |

**A follow builds before the stop** (BTN-1823): with the build under a stopped service a machine was down ~48 s at every merge on the hub, and a session's CLI gives a bridged MCP server up ~18 s after its stream drops (`docs/unverified/packages.md`, BTN-1544), so every long session on the machine lost Playwright. Its checkout and build now run under the service, which keeps the modules it loaded; one it imports later comes from the new sources, as on a hub between a merge and its rebuild. A changed lock still waits for the stop, since npm cannot replace esbuild's binary the running service holds. A failure before the stop puts the commit back and builds it with the service still up (`restore`, build; nothing after a failed fetch); from the stop on the rollback is the full one below.

- The checkout keeps the branch it was on (`git checkout -B <branch> <tag>`, so a `git pull` by hand still works) or stays detached.
- npm runs through the node of the process (`npm-cli.js` next to it), since the service's `PATH` may lack it.
- A package's run starts from the data folder: a working folder inside the package would hold it on Windows while npm replaces it (`workingDir`, `runner.ts`).
- A checkout gets its packages only by `npm ci`, never `npm install`: the latter may rewrite `package-lock.json`, and the dirty checkout then refuses every later rebuild (BTN-2674; `test/lockfile.test.ts` keeps the locks in step with their `package.json`).
- `npm ci` runs in `.update-install/` of the checkout, and the finished `node_modules` takes the old one's place by rename (`installClean`, BTN-2439). In place it empties `node_modules` first: a run cut off there left a service of a checkout without tsx, unable to start and to repair itself. When the old folder cannot be moved, such as one a process on Windows holds, npm installs over it as before, with a line in `update.log`.

## An update cut off (BTN-2439)

The process may die with the computer: at a sign-out of Windows on 2026-12-25 a machine's update ended between its checkout and its build. No rollback ran and no record was written.

- **The mark.** `npm run build` and `build:machine` begin and end with `scripts/build-mark.ts`, which writes `dist/build.json`: the commit the build began at and whether it ran to the end (`src/updates/build.ts`). `dist/` is unfinished when its build did not end or its commit is not the checkout's HEAD (`unfinishedBuild`). No mark — a build by an older version — counts as finished. The npm package carries none.
- **What is old then.** A service of a checkout runs `src/` through tsx, so its own code is of HEAD at its start whatever was built. From `dist/` come the sessions' hooks, the update process and the hub's page. The commit a process names is therefore HEAD for sources and the mark's for compiled code (`runningCommit`).
- **A machine finishes it itself.** At its start, before the link, `HubFollower.finish` runs mode `follow` to the commit the checkout is on: the fetch and the checkout are skipped (`arrived` in `runner.ts`), so it needs no network, and the branch stays. Its sessions go on meanwhile, the hub's commands wait for the restart, and it reports `unfinished` (`docs/machines/elsewhere.md`, "The gap"). A build that already failed at that commit is not tried again, a checkout with changes is left alone; both are told as `follow`. A build that fails now, ahead of the stop, leaves the process running: at the update process's end the machine takes commands again. Without a service manager, such as a developer's `npm start`, it is only a line in the log.
- **A hub only logs it** and names `npm run build`: its rebuild after a green push or a run by hand builds it.
- **Not repaired:** a cut inside `git checkout` itself, a fraction of a second. It leaves tracked changes, so the machine is `dirty`.

`src/e2e/cut-update.test.ts` kills the process before the build, in its middle and in the install.

**Keep-warm ahead of the stop** (BTN-1527). Before every stop of a service with a page — an update, a revert, a rebuild and their rollbacks — the process posts `{ms: 240000}` to `/api/updates/warm` (`WARM_AHEAD_MS`, `warmAhead` in `runner.ts`) and waits up to 200 s: the service's keep-warm pings at once every session whose cache would go cold within 4 minutes and answers once those pings and any already in flight are answered (`KeepWarm.ahead`, `docs/sessions/cache.md`, "Timing"). A refusal, an older service without the route or no answer is one line in `update.log`, and the stop goes on. The post carries `EVEN_KEEL_TOKEN` as a bearer, as the read of `/api/state` does ("Its key"): the route is behind the guard, and by a network address of `EVEN_KEEL_HOST` a post without the key got 401, so 0.4.0–0.4.2 pinged nothing ahead of the stop on such a host (EKR-178). Follow mode (BTN-1888) asks the machine the same route at its hooks' receiver on loopback, whose address `HubFollower` puts into the plan (`machine.warm`; a plan without it asks nothing): the machine pings as the hub does, logs the hub's line `updates: ahead of the stop keep-warm pinged N session(s) …`, then settles its writes and flushes the link (`warmAheadOfStop`, `src/service/machine-process.ts`), so the pings' `warm.ping` records are in the hub's `warm_pings` before the stop and the machine's next start restores the series from them. The tray's "Restart" stops the process directly, so it pings nothing, the hub's or a machine's.

## Rollback of an update, a revert and a package

The rollback of the page's button and of `even-keel update` (`rollbackOf`, `runSteps`); a rebuild has its own ("Rebuild mode"):

- a failure at stop or fetch only starts the service again and waits for its answer;
- at any later step: stop, check out the commit it started from, install, build, start, answer;
- a package's: stop, install the version it started from (`restore`), start, answer.

A failed stop in the rollback is ignored (the service may be down already); any other failed rollback step ends it, recorded as `rollback.failed`.

The rollback puts back the code, not the stored state. A target that started has already run its storage steps, so the version brought back finds its files or database from a newer version and stays blocked: it answers `/api/state` with 503 and a `storage.newer*` notice. The answer of such a rollback fails with the command that brings the target back (`recoveryOf`): `even-keel update <target>` for a package, the checkout of the tag, `npm ci`, the build and a start for a checkout. It goes into `update.log` and the failure's output, which the update window's **Details** shows once the target runs again. Restoring the automatic copy the target made before its steps (`state/backups/even-keel-auto-…`) is not done: everything the target wrote meanwhile would be lost.

**Stored state from a newer version** (BTN-2019). The blocked page says it in its own words, not the log's: `shownReason` (`src/updates/blocked-reason.ts`) turns `storage.newer` and `storage.newerDatabase` into a notice without the file's path, with the command to copy under the text (`CommandBlock`). The 503 of `/api/*` and the log keep the original notice: the update process tells a blocked service by its `storage.newer` prefix. Which notice, from `logs/update.json`:

- `storage.newerRolledBack` — the record is a failed update from this version, rolled back, whose target is newer: "bring <target> back", with `even-keel update <target>` for a package, `git checkout <tag>`, `npm ci`, `npm run build` and a start for a checkout.
- `storage.newerShown` — otherwise: the schema numbers and the update to the newest version an update or a revert of the record names above this one (`<version> or later`), else to the latest (`even-keel update`); a checkout with no version to name gets the steps in words and no command.

The rollback writes the record up to `ANSWER_MS` after the version brought back started blocked, so the blocked service watches `update.json` (every 2 s) and, when the notice changes, closes the page's stream: the page reconnects and gets the new one. `dev:fake` shows each case with `?blocked=rolledBack|rolledBackCheckout|newer|newerCheckout|damaged`.

## The outcome

- **Where.** The record goes to `logs/update.json` of the data folder (a temporary file and a rename), the log of every step and its output to `logs/update.log` (appended). Neither is under `state/`, so they are no state format. A process that could not even be started (no `dist/src/updates/run.js`) is a `launch` failure, kept in memory.
- **When it is read.** The process writes the record only after its answer step, so after the new service has started (found live in BTN-272). The service reads it at its start and again whenever the file changes (`watchFile`, every 5 s), logs it, and the page shows it as a toast until `updates/seen`.
- **When it is dropped.** A record that does not end on the running version (`leftRunning`: one that went through ends on its target, a failed one on the version it came from, a failed rollback on either) is left out — no result and no "Revert" — since `even-keel update` from a terminal or a `git pull` by hand moved the install after it; the file stays, the log says so (BTN-315).

After a revert the newer release is offered again as "Update": the button is an offer, nothing updates by itself.

## Rebuild mode

`service/rebuild.ps1` and `service/rebuild.sh` (what calls them: [`platforms.md`](platforms.md#rebuild-after-a-green-push)) run the temporary copy of the updater in the foreground (`node dist/src/updates/run.js rebuild`), so the wait for the chains and the step order are one code with the page's button.

**Before the stop.** It checks the clean checkout against the requested SHA after compiling. It reads `startedAt`, the running version and `hubCommit` from `/api/state`: the commit the hub captured at its start and names in its version refusal to machines. For an older hub without that field, the last rebuild record names the commit if its rebuild or rollback started this very process on the recorded version; an older hub restored this way reports the outcome in the update log. Without a known running commit the script exits before stopping the hub: build and restart the intended checkout once by hand.

**A chain merging meanwhile** (BTN-1426). A chain session runs on through the rebuild (it lives in the agent's daemon, not in the service) and may merge its branch into the checkout mid-build; the settling waits only for launches, handovers and closings. So the updater compares HEAD with the target again at the stop and after each build with the service down (`drift` in `runner.ts`):

- **HEAD moved on along the same branch** (the target is its ancestor, the tree clean) — the new HEAD and the version of its `package.json` become the target, one log line names both commits, `npm ci` runs when `package-lock.json` changed and the build again, until HEAD holds still: `CATCH_UP_BUILDS` (3) more builds at most, then the run fails.
  - A rebuild that builds before the wait sees it at the stop: with the lock unchanged it builds again with the hub still up and waits for the chains again, `CATCH_UP_BUILDS` times at most, and only then stops it (BTN-1527: a build with the hub down kept it down for minutes, [`verified/updating.md`](../verified/updating.md)). A changed lock, or HEAD still moving after them, stops it first and builds after.
- **Anything else** — another branch, a rewound branch, tracked changes — fails at the stop with the hub left running.
- **Seen after the build** — left to the answer, which fails on the commit, and to the rollback.
- **A merge between the stop and the start** (BTN-1479) — the service comes up on the new HEAD: the answer sees it answering with the commit the checkout moved on to along its branch and fails at once instead of waiting out its 2 minutes, so the rollback builds that commit.

`logs/update.json`'s `to` is the commit built last.

**The rollback of a rebuild.** If the new service fails to start or answer from the target SHA, the updater waits for the chains to settle as before the first stop (a service that came up may be launching the next task, BTN-1479), stops it, restores the previous commit on the checkout's branch (a detached HEAD stays detached), runs `npm ci` and `npm run build`, starts the service and checks its answer.

- It never resets the branch under a merge: a checkout moved on along it is built and started where it is (`rollback.to` in `logs/update.json`, the answer expected from that commit); one moved or edited otherwise is left for inspection, the failure marked `moved`.
- `logs/update.json` records both commits and any failure of the rollback. The page shows which rebuild failed and which commit came back, the one a rollback went on to, or that the moved checkout stopped the rollback (`rebuildMoved`), never that the rollback failed.
- The next green push tries again: the commands after a green main run once per commit ([`docs/ci/layer.md`](../ci/layer.md), "Once per commit"), so a new commit runs them anew.

## Restart mode (BTN-2163)

`Updater.restart()` stops the service and starts what is on disk again. Two callers:

- the page's state database form (`src/service/state-db.ts`, [`docs/storage/postgres.md`](../storage/postgres.md#from-the-page-btn-2163)) after writing `.env`, for a variable read only at the start;
- "Restart" on the stats notice of a Tally database newer than the running code (`updates/restart`, BTN-2275), where the build on disk is newer than the process. The page shows the button while `updates.canRestart` is true.

The build on disk may carry another version number, so the answer step takes any version (`Runner.answer`). The restart settles the chains as an update does (progress `mode: 'restart'`), then the process runs stop, start, answer (`stepsOf`) with keep-warm ahead of the stop; the target is the running version and commit, a developer's checkout or a package as it is, so none of "Who may" applies but the service manager: `canRestart()` is false in a container or without `serviceControl`, and the form then refuses with `storage.moveNoRestart`. Only a failed stop is rolled back, by start and answer (`rollbackOf`): no code moved. Its record never reaches the page's result (`resultView`) and offers no revert (`previousOf`); what came of it is the event log's, since a failed start leaves no page to show it on.

## Follow mode (BTN-1275)

A machine elsewhere refused for another API version starts the process itself with the hub's commit as the target (`HubFollower`, `docs/machines/elsewhere.md`, "Catching up after a refusal"), by the steps of the table above. Its answer is the hub's contact in `machine-link.json`, not `/api/state`, and a failure is recorded so the same commit is not tried again.

## Containers

There is no update from the page in a container. On Linux, `inContainer` recognizes the image's `/etc/even-keel-container` or the runtime markers `/.dockerenv` and `/run/.containerenv`; the updater reports `container` before checking the install source or probing a service manager. Both the page and the CLI direct updates to Docker Compose on the host, and the CLI refuses a service installation before the npx global install or a machine's join. The image itself: [`platforms.md`](platforms.md#docker).
