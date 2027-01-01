# What has not been verified: Platforms

One area of [What has not been verified](../unverified.md), which says what an entry is, how to report a run into one and where a new one goes. What has been checked in this area is in [What has been verified: Platforms](../verified/platforms.md).

## Installing and updating the Docker image (BTN-1176)

A Compose installation of `0.4.0-rc.1` from GHCR on amd64 (Docker Desktop on Windows, WSL2) ran with the page's token, a Claude sign-in and tasks through Done, one on the checked CLI copy; a recreated container kept the account, the state and the clone, and `even-keel install` in the container refused (BTN-1177, BTN-1441, [verified](../verified/platforms.md)); the update from `0.4.0-rc.1` to `0.4.0-rc.2` by `pull && up -d` migrated the state (BTN-1448). Still open: the update window's commands in a container, which the page shows only for a published release, never for a release candidate (`releaseOf` skips prereleases), so the first chance is `0.4.0`; and arm64. The arm64 image under qemu on that host started Node.js and the CLI, but PGlite stopped with `Aborted()` and the service served only its page; a real arm64 host has to tell qemu from the image (BTN-1519). Assumed: on a real arm64 host the image starts as on amd64. If the new container cannot start, keep the volume, inspect `docker compose logs` and check the image tag and mount permissions; on arm64, install from npm instead.

## Stopping, backing up and moving a Docker installation (BTN-1442)

The Compose files give each service `stop_grace_period: 30s`; `stop`, `down` and `up -d --force-recreate` ended with the log's clean stop and exit code 0 in 1–2 s, and a machine's `stop` with a session working in 0.2 s (BTN-1441, [verified](../verified/platforms.md)). The guide's volume archive, its restore and the move of a host install's settings (`config-export`, then `even-keel.config.json` copied into a fresh volume before the first start) were written from the code and Docker's documentation, not run. Assumed: `tar` as root over the stopped volume and back keeps the files' owner UID 1000 and their modes; the first start imports the copied file with the projects' container paths. Not known: whether the import refuses a project whose `repo` the container does not have yet, and how the setup wizard treats an imported install. **Workaround:** if the import fails, the file stays in place: fix it, or start on an empty volume and add the projects on the page.

## An own image over the Docker image (BTN-1439)
<!-- checked against: BTN-1608 -->

The guide's "Your own tools" (`docs/guide/docker.md`) gives a `Dockerfile` over `ghcr.io/namerekt/even-keel` with the tag as a build argument and a `compose.override.yaml` with `build:` and an image name of its own; the update window in a container shows `docker compose pull && docker compose up -d` and `docker compose build --pull && docker compose up -d`. The rebuild from `0.4.0-rc.1` to `0.4.0-rc.2` ran with the guide's files, tools installed in the image (BTN-1448, [verified](../verified/platforms.md)); there `docker compose pull` failed with exit code 1 on the own image's name (Compose 5.7.0), so `&& up -d` did not run and the own image stayed. Assumed: a tool's folder put on `PATH` in the image, or a tool in the volume, reaches the agents' sessions. **Workaround:** if the own image does not rebuild on the new version, run `docker compose build --pull --no-cache` and `docker compose up -d`.

## The newest CLI release in a container (BTN-1539)

The CLI version **Latest** (`cli: latest`, `docs/sessions/cli-versions.md`, "The newest release") was built from the code and covered by unit tests (`src/agent/latest.test.ts`, `installable.test.ts`, `copies.test.ts`) and the fake page (`copyInstall=none`), not run in Docker. Assumed: in the container the copy window and the CLI version choice offer no `npm install -g` and do offer Latest (`inContainer`); the first download of each agent's newest release lands in the `home` volume and the chain starts on it; a release published later is found by the 15-minute sweep, downloaded beside the running copy and taken by the next call of the CLI, the old folder removed afterwards; a Claude account's daemon moves to the new release once its folder has no live session; a machine on the hub's consent downloads its own latest copy. Not known: whether the registry read fails in a network that reaches only the download hosts, and how often a release lands between two sweeps on hub and machine. On a Linux host whose npm global folder is unwritable, the same choice appears outside Docker (`installableClis`); on Windows nearly never. **Workaround:** if Latest does not download or does not update, switch the provider to **Checked**; to look for a new release at once, restart the container, whose start runs the sweep.

## macOS

Run live on a rented Mac (BTN-312, Apple M2, macOS 27.2, 2026-11-03, [verified](../verified/platforms.md)): the launchd agent of `install.sh` and of the npm package, its start after a reboot, the CLI and its folders, whole chain tasks; and, since BTN-735, the stop with a message to sign in to the desktop when nobody is signed in there (SSH only), instead of a bare `Bootstrap failed: 125`. `.github/workflows/macos.yml` (BTN-730) runs the tests and a smoke of the agent on GitHub's `macos-latest` at every push of `main` and `release/**` and every night on `dev` ([`ci.md`](../ci/workflows.md#macos)). An Intel MacBook Air on macOS 15.8.3 (BTN-1988, 2026-12-01…02, [verified](../verified/platforms.md)): the npm package's launchd agent, the agents' copies and sign-ins, whole Codex tasks standalone and as a machine of a hub.

Not run: a fallback to the background domain `user/<uid>` — there is none, on the assumption that sessions there would not reach Claude Code's sign-in in the login keychain, which only a desktop sign-in unlocks (over SSH that keychain was seen locked); macOS versions before 15; an Intel Mac's start after a reboot. **Workaround:** sign in to the desktop of the user, at the screen or through Screen Sharing, before `install.sh`; a Mac without a screen keeps its session through automatic login (System Settings → Users & Groups, needs FileVault off).

## A launchd agent disappearing after installation (BTN-878)

Observed on 2026-11-08 on an Intel MacBook Air, macOS 15, npm 0.3.0-rc.1: installation said the agent started, the log reached `listening`, then HTTP stopped answering and `launchctl print gui/<uid>/local.even-keel` could no longer find the agent. There were no repeated starts despite `KeepAlive`. After a reboot and installing Git it worked; neither change is established as the fix.

Unconfirmed explanations: Background Task Management on macOS 13+ unloading/disabling a new background item (possibly shown as `node`); the first `/usr/bin/git` call opening the Command Line Tools install prompt; resource pressure while the database took 16.6 s to open and Command Line Tools downloaded, followed by a machine hang. There is no evidence choosing between them.

The installer now checks launchd registration, PID and HTTP for up to 60 s, and on failure reports state, last exit code and the log tail with advice about Login Items. Linux uses `systemctl --user is-active` and the journal. Signals and fatal JavaScript errors are logged before shutdown/exit. Automated tests cover waiting, disappearance, HTTP failures, manager output and fatal Node exits on Windows. On an Intel Mac with macOS 15 (BTN-1988, 2026-12-01, [verified](../verified/platforms.md)) this installer's check passed, and the agent stayed under one pid through Command Line Tools removed, installed from the system's dialog, a night, a sleep and hours without network: the first git call and the download did not unload it there. Not checked live: this installer revision on Linux, its failure report on macOS, toggling Allow in the Background, or a real disappearing agent. A readiness check cannot catch an agent unloaded later; a forced kill or native/machine crash can leave no stop line.

**If it is wrong:** installation may still fail or the agent may disappear after it reported success. Keep the installer's diagnostics, `logs/even-keel.log`, `launchctl print gui/$(id -u)/local.even-keel` and the Background Items setting; check System Settings → General → Login Items → Allow in the Background, sign in to the desktop, install Git/Command Line Tools if missing and retry. For Linux keep `systemctl --user status even-keel` and `journalctl --user -u even-keel`.

## npm's global folder owned by root (BTN-876)

On a Mac with Node from the nodejs.org installer (2026-11-08) `npx even-keel` failed with npm's `EACCES` on `/usr/local/lib/node_modules`, and moving npm's prefix into the home ([setup](../guide/service.md#npms-global-folder-on-macos-and-linux)) got it installed. Since then `npx even-keel` on macOS and Linux checks, before `npm install --global`, that it may write npm's global `node_modules` and the `bin` next to it (or their nearest existing parents), refuses to run as root, and prints the same commands after an `EACCES` of npm the check missed. Seen on Linux (2026-11-15, [verified](../verified/platforms.md)), in a `node:24-bookworm` container whose npm prefix is the root-owned `/usr/local`: the check stopped `npx even-keel@next` before npm started, with `~/.bashrc` under bash and `~/.zshrc` under zsh; it refused as root and under `sudo`; with the prefix moved as it says, the package installed with npm's output shown. Found there: with no systemd the service step then failed bare. Since BTN-1187 `install.sh` checks `systemctl --user` first, writes no unit, says how to run without a service and exits 3, which the CLI passes on with no "failed" line; seen in such a container through `even-keel install` of a packed package ([verified](../verified/platforms.md)), not yet through the whole `npx even-keel`, nor on a real WSL or OpenRC.

Seen on an Intel Mac with Node from the nodejs.org installer (BTN-1988, 2026-12-01, [verified](../verified/platforms.md)): the check stopped `npx even-keel@next` before npm with the `~/.zshrc` commands, and after them the package installed. Not run: npm's own `EACCES` the check missed. **If it is wrong:** npm fails with `EACCES` and no advice, or the check stops a prefix npm could write; run the commands of the setup guide by hand, or `npm install --global even-keel` and `even-keel install`.

## The start at sign-in on Windows (BTN-372)

Checked live on Windows (2026-10-24) with a stand-in for Even Keel (a `dist/src/main.js` answering `/api/state` on another port), the host started from a process in session 0, as a session of the service is: `EvenKeel.exe --start` with no host started one and returned at once; `--stop` stopped node and the host kept it stopped, `--start` brought it back; a killed node came back after 5 s; `--quit` ended the host and node; `--stop` and `--quit` with no host are no error. Node inside the host found its launcher (`serviceControl` gave the `autostart` control with the host's exe and arguments). `installAutostart` wrote the `Run` value and `registeredAutostart` read it back, a second install over a running host ended it, compiled and started again, and `uninstallAutostart` removed the value, the exe and its empty folder.

Seen since ([verified](../verified/platforms.md), [updating](../verified/updating.md)): the page's **Update** under the host from npmjs (2026-11-03, 2026-11-14); in Windows Sandbox (2026-11-15) `npx even-keel@next` from npmjs installing and starting the host, the tray on the desktop — the icon with its green dot, the tooltip "Even Keel: running", the menu, a double click and "Open the page" — and, after a restart of Windows, the `Run` value starting the host at the sign-in with the page answering. Not checked: signing out stopping it; **Revert** pressed under the host; `rebuild.ps1` over SSH reaching the host through the `Global\EvenKeel.*` events from another Windows session; Windows finishing an update with "Use my sign-in info to automatically finish setting up after an update" and Even Keel starting after it.

If it is wrong: there is no icon or no start at sign-in — run `even-keel` in a terminal, or `EvenKeel.exe <root> <node.exe> [<data folder>] --start` from the data folder's `service` (the `Run` value in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` has the whole line); an update left Even Keel stopped — `EvenKeel.exe … --start` or **Restart** in the tray, and `logs/update.log` says which step failed; `install` or `uninstall` stops with "`EvenKeel.exe` is still in use" — quit Even Keel from its tray icon (or end `EvenKeel.exe` in Task Manager) and run the command again. The log of the host and node is `logs/even-keel.log`.

## A Windows user folder with non-Latin letters (EKR-214)

Seen in Windows Sandbox (2026-12-14, a user with a Cyrillic name, `even-keel@0.4.2`): `even-keel uninstall` removed the `Run` value and reported success with code 0, while `EvenKeel.exe` and its node kept running and the exe stayed in the data folder. `reg query` prints in the console's code page, and under 437 every Cyrillic letter is a `?`, lost for good: the host's path from the `Run` value pointed nowhere, its `--quit` was skipped and the missing exe counted as removed. Since EKR-214 the `Run` value and the registry's `Path` (`src/windows-path.ts`) are read from `reg export`, which writes UTF-16LE (`src/windows-registry.ts`), and `uninstall` refuses while its exe is missing and an `EvenKeel.exe` runs. Checked on the author's Windows with code page 437 against a scratch key with a Cyrillic `REG_SZ` and a long `REG_EXPAND_SZ`: `reg query` gave `????`, the export gave the letters back; the machine `Path` read without administrator. Since EKR-219 the service `EvenKeel` of `install.ps1` is found by the `ImagePath` of its key (`src/windows-service.ts`), not `sc.exe qc`, and its root compared through `samePath`; `reg export` of a service key with its `Security` subkey ran without administrator on the author's Windows. `install` and `uninstall` under a Cyrillic user in the sandbox, and the lookup of a service with a Cyrillic root, passed on 2026-12-16 ([verified](../verified/platforms.md)). Not checked: `even-keel update` restarting a running `install.ps1` service there (the sandbox had no PowerShell 7 and no newer version to update to), nor git or an agent found through a `Path` folder inside such a user folder.

If it is wrong: `uninstall` leaves Even Keel running or `update` finds no autostart — quit Even Keel from its tray icon (or end `EvenKeel.exe` in Task Manager), remove the `EvenKeel` value in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` and `service\EvenKeel.exe` in the data folder; a git installed while Even Keel runs is not seen — **Restart** in the tray.

## The state database's vacuum in the running service (BTN-952)

Measured on a copy of the live database (2026-11-10, [verified](../verified/platforms.md)): `VACUUM FULL` with `ANALYZE` about a second, a plain `VACUUM` of the compacted database 42 ms; the tests cover that a rewritten table reuses its dead rows after a vacuum and shrinks after the compaction. Assumed: at the service's own start the compaction takes the same second on the live folder, and the hourly `VACUUM` between the service's writes and Tally's reads through the port stays in tens of milliseconds and keeps `chain_lists` and `session_windows` from growing over weeks.

Seen in the real service's log (2026-11-15, [verified](../verified/platforms.md)): 142 starts from 2026-11-10 on compacted the live database in 1.0–7.5 s, median 1.4 s, and no `storage: the vacuum failed` line. The sizes after a week of chains (2026-11-16, [verified](../verified/platforms.md)): the start backups of 2026-11-13…16, each taken before that start's compaction, hold a database of 13.8–15.0 MB growing with `handoffs` and `launches`, `session_windows` 0.2 MB and `chain_lists` under it. The service never ran longer than 11 h in that week, so the start's compaction does most of the work and the hourly vacuum ran at most ten times in a row. Not checked: an hourly vacuum landing in a busy poll, a run of days without a restart.

The machine's own database `state/machine/` gets the same since BTN-2488, the start's compaction from 32 MB on. The first start of that version was seen in the running service on 2026-12-26 ([verified](../verified/platforms.md)): 6.2 GB on Windows in 7.3 s, 2.6 GB on Linux in 1.4 s, the folders 133 and 106 MB after it, the update passed. Assumed: over days of work the folder stays in the low hundreds of megabytes (the write-ahead log included), and the hourly vacuum, which logs only a failure, does not hold the machine noticeably.

If it is wrong: the start is slower by more than a second, or the page stalls once an hour — `logs/even-keel.log` has the compaction's time and any `storage: the vacuum failed` line, and `du -sm state/machine` tells the machine's folder; a failed vacuum changes nothing else, the tables only keep growing as before BTN-952 (`docs/storage/database.md`, "Vacuum").

## The automatic copies of the state database (BTN-1083)

The tests write, check and rotate copies of real PGlite databases with attachments, and refuse a copy whose rows or files differ; the worker thread was run once under `tsx` on a test database and wrote a checked copy. Assumed: in the running service the thread is found in the built `dist/src/storage/`, reading the rows of the live database for the copy does not hold the page noticeably, the copy of a large `files/` and its trial restore end within minutes, and at a real update the start before the schema steps takes longer only by reading the rows and writing them into `state/before-steps/`, while their copy is built in the background after it (BTN-2286).

The daily copy was seen in the installed service on 2026-11-13 ([verified](../verified/platforms.md)), the copy before the schema steps at an update in place from 0.2.4 on 2026-11-14 ([verified](../verified/updating.md)). A copy with 200 MB of attachments taken while a demo chain ran, its rotation next to a hand copy, a restore from it, a failed check and a folder that is a file were run in a second instance on 2026-11-14 ([verified](../verified/platforms.md)); the folder that is a file kills the page until it is removed (BTN-1179). Until BTN-2286 the copy before the schema steps was made inside the start; the saved rows and their copy from the build's thread were run on a made-up state folder on 2026-12-23 ([verified](../verified/platforms.md)). Not checked: a real update of a running service with them, on the folder and on a Postgres, a folder on another disk, a folder a non-administrator user cannot read, the retry an hour later, gigabytes of files, and a real CLI session running during a copy.

If it is wrong: no copy appears, the banner says the copy failed, or the start after an update is slower — `logs/even-keel.log` has the `storage: the backup`, `storage: the rows before the schema steps` (with the time it took) and `storage: the copy before the schema steps` lines with the failing stage; a file left in `state/before-steps/` is a copy still to be made. Nothing else depends on the copies, so turn to `npm run storage -- backup <folder>` by hand (`docs/storage/backup.md`).

## The hub's idle main thread after BTN-2153

A CPU profile of the production hub without sessions, 150 s on 2026-12-15 (taken as `docs/service/start.md`, "Diagnostics", says), had the main thread busy 37 % of the time, with 48 unbroken spans of at least 300 ms and 9 of at least a second; `git` child processes took 7.2 % (`spawn` of a 1.4 GB process forks it), `handoffsOf` 2.6 %, PGlite's queries and the decoding of their rows about 9 %, the badge's tick about 3 %. BTN-2153 cut the repeats it could tell apart: a `git log` range git could not read is asked again only after the remote main moved or 10 min later (`RANGE_RETRY_MS`), a clean task folder whose head and main stayed is counted from one `git status` (`FolderCache`), `handoffsOf` answers from an index of the journal, the chain's read of the built-in tracker leaves the descriptions out (`listHeads`), and the badge ticks on a state change at most every 15 s. The unit tests show the calls that no longer happen. Not measured: the new share of the main thread and its longest spans on the same hub.

The same profile had the own machine's facts and the reads around them at about 6 % (`machine/runner.ts` `facts`, 9.5 s of 150): the account folders here (`foldersHere`, 2.4 s) were read whole once for every account key a choice met, mostly from the page's packages view, which has no pass around it; the hub's routes (`hubRoutes`, 1.7 s) copied every server's entry with its keys filled in to read one address; the package key names (`keyNames`) were read once for each agent's environment. BTN-2158 keeps the folders and the key names until the synchronous run ends (`RunMemo`, `keptFoldersHere`; a saved package change, another salt or another set of folders reads them anew) and fills in only the address in `hubRoutes`. Where the input is files of other processes (account folders, AWS profiles), nothing is kept past the run. Not measured: the share of `facts`, `foldersHere` and `hubRoutes` in a new profile of the same hub.

If it is wrong: the log still says `event loop: blocked up to ~1000 ms` every half minute on an idle hub, and machines see the hub's answers late. Take a profile again the same way and compare the hottest frames.

## The state database in a Postgres (BTN-2161)

Checked live with a Postgres 18 in Docker on the same computer, the hub on Linux and in Docker (`docs/verified/platforms.md`): the waiting start, the move, also of a container's state from its archive, tasks to Done, a stopped, a frozen and a cut off server, a second hub, the copy from the page and the way back from it. Not checked:

- **a server on another computer**: a firewall that drops an idle connection, and a vanished hub, whose lock the server should free within about a minute (`docs/storage/postgres.md`);
- **the hub on Windows and macOS** with such a database;
- **a hub with real chains** for days: the load, the length of the queue on its one connection, the automatic copies of a large database;
- **`npm run storage -- backup` and Tally's collector** reading the server;
- **the job `test-postgres`** of `.github/workflows/test.yml`: the same tests passed by hand against a Postgres 15.

If it is wrong: the red banner about the lost connection stays although the server answers, or never shows and the pages stop following; a second hub waits on `storage.serverHeld` with no other hub alive. `logs/even-keel.log` has a `storage:` line for each loss, reason and return; a restart of the service takes a new connection, and the changes waiting in memory are named there as `not saved`. The way back to the folder is in `docs/guide/postgres.md`.

## The built-in tracker right after a start on Postgres (BTN-2287)

On a hub with ten projects on the built-in tracker, `chainTasks` ran out of its 15 seconds after almost every start on Postgres: 194 times in 27 starts. The reads now go to the server together, and the built-in tracker is not cut off while the connection holds (`docs/storage/postgres.md`, "One connection"). Tests on a real server cover many reads under a busy main thread, the order, a transaction among reads, an error in the middle and a cut connection. Assumed: the first read of the tasks is quick although the main thread is still busy with the start.

**Check:** restart a hub with several built-in projects on Postgres a few times and look in `logs/even-keel.log` for `call timed out chainTasks` (there should be none) and for how long after the start each chain has its tasks.

If it is wrong: the page and the chain have no tasks for longer than the first half minute after a start; they come by themselves. What holds the main thread then needs a profile of the start.

## The move into a Postgres from the page (BTN-2163)

Settings → State database checks the server, marks the folder, writes `.env` and restarts the service through the update process; the start after it moves the folder into the server (`docs/storage/postgres.md`, "From the page"). Unit tests cover the check's refusals leaving `.env` as it was, the move at the start with no write lost, a failed move sending the hub back to the folder with `EVEN_KEEL_DB_HOST` removed, and the blocked page's form waking the retry (`src/service/state-db.test.ts`, `src/storage/`); the restart mode's steps and rollback are unit tests too (`src/updates/`). The start's event log entry of the move, `storage.moved` or `storage.moveFailed`, once crashed the first start after it (BTN-2199): `src/e2e/storage-move.test.ts` starts the assembled service with each. Not run live: the restart itself under each service manager (the Windows sign-in start and service, systemd, launchd), the page coming back on the server after it, and the blocked page's form fixing a wrong password on a real start. In a container, where the variables come from Compose, both forms refuse with the reason ([verified](../verified/platforms.md)).

**Check:** on a bench hub under its service manager with a Postgres in Docker, press "Check and move", watch the log's `page: the state moves into … at the restart`, the update log's stop, start and answer and `storage: moved the state into …`; then type a wrong password in `.env` by hand, restart, and fix it in the blocked page's form.

If it is wrong: the hub stays stopped after the button (start it by hand: the folder still has the state and `storage.moveTo`, so the start moves it), or comes back on the folder with `storage.moveFailed` in the event log. The form under the blocked page that does not wake the start: fix `.env` by hand and restart.

## The desktop app from a GitHub release (BTN-2363)

The installer was built, installed, updated and removed on one Windows 11 computer, and updated from releases of a sandbox repository made by `npm run desktop-release` on a workstation ([verified](../verified/platforms.md)). The job `desktop` of `.github/workflows/publish.yml` ([`docs/desktop.md`](../desktop.md#the-installer)) runs only on a release tag and has not run yet. Assumed:

- `windows-latest` builds the installer, and `gh` makes the draft and uploads the three files with the job's token;
- Windows lets a person run the unsigned installer after SmartScreen's warning, as the guide says;
- the app is right on other scalings, on two displays and on Windows 10.

**Check:** after the next release tag look at the draft's files, publish it, download the installer in a browser and go through the guide's page; at the release after that look in the job's log at what it decided: the files of the release before, or a new version.

If it is wrong: the release has no installer (the job's log says why; [what to do then](../releases.md#the-desktop-app)), and the installed app says "Could not check for updates" and stays on its version: download the newer installer by hand and run it over the old one.

## The app tabs under a real hand (BTN-2364)

The native tabs of the desktop app were driven on one Windows 11 computer by events a script sent into the app ([verified](../verified/platforms.md)). Assumed:

- the mouse of the system does the same: the edge of the panel dragged over the site, a press through the hole beside the small chat, a selection drawn from the site out over the page;
- a file dropped on the site reaches the site, and a tile of the feed dragged over it reaches the page;
- a list, a calendar, a file choice and a download of the site are the system's own and stand in the right place;
- copy and paste, a Cyrillic layout and an input method work in the site while the page is under it;
- two displays of different scale, and the app after hours with several heavy sites;
- the panel is drawn whole after a swap of the sides: once its head and the message field were half drawn for a moment, and later swaps were clean;
- a Mac: the keys, the menu's copy and paste, the order of the views.

**Check:** with the installed app over a real hub, work in a tab for a while by hand: sign in somewhere, drag the edge, open the project's menus over the tab, drop a file, write a remark to an element.

If it is wrong: a press goes to the wrong side or the site stands beside its place. Press another tab and come back; the page in a browser shows the same chat with the tabs of the session.

## A real camera, microphone and location in the app's tabs (BTN-2416)

The questions about them were seen on Linux without a desktop, with a made-up camera and microphone ([verified](../verified/platforms.md)). Assumed:

- on Windows the dialog stands over the app's window, Enter and Escape deny, and the window has the keyboard again afterwards;
- a real camera and microphone work after "Allow", also when Windows' own privacy settings let desktop apps use them;
- Windows gives the location through its own service, without a `GOOGLE_API_KEY`;
- the usual call sites ask for the camera although `navigator.permissions.query` says `denied` before the answer.

**Check:** in a tab of the installed app open a page that tests the camera and the microphone, a map with "my location" and a call site; allow, load the page anew, change the answer with the right button on the page, then "Sign out of every site" and see the question again.

If it is wrong: the site says the camera is blocked and there was no question, or the location never comes. "Open in your browser" over the site opens it where it works.

## A session's tab in the desktop app away from one computer (BTN-2365)

The app, the hub and a second machine joined to it all ran on one Windows 11 computer, the app from the sources ([verified](../verified/platforms.md)). Assumed:

- over a real network, behind a proxy and over Tailscale the app's line and the tunnel to `localhost` stand for hours, and a click costs one trip more than the 189 ms measured;
- a lock of the computer and its sleep are told to the hub, and the line comes back after the sleep;
- with the window really in front, not said to be, a new tab opens in the app;
- a real site stays signed in after **Open here**, or asks to sign in again and nothing worse;
- the installed app does the same: its packed files were run by Electron from the sources, not by the installed program;
- two computers with the app: the tab goes to the one touched last;
- a press on a file in the row under the page opens the system's own save dialog over the window, and the file lands where the person says (BTN-2434: the dialog was answered by a script);
- a Mac and Linux: the parked window past the screen's edge is still drawn, the agent's typing leaves the keyboard in the chat.

**Check:** with the app on one computer and a session on another, ask it to open its dev server while the chat is before you, then lock the computer and ask again; move a tab of a site you are signed in to with **Open here**; leave the app overnight and ask in the morning.

If it is wrong: the session's answer says where the tab is and why. Ask it to open the page on its machine: the tab is then shown as in a browser.

## A session's tab of the desktop app on a phone (BTN-2435)

The real Electron on Linux showed such a tab to a script in the place of the hub, out of sight and on view ([verified](../verified/platforms.md)); the way through the hub is held by unit tests. Assumed:

- on a phone, over a real network, the tab opens, scrolls and takes a tap and typing as a tab of a machine does;
- on Windows and macOS the parked window takes the phone's size, larger than the screen too, and the frames go on when the tab changes between it and the app's window;
- on a locked computer the tab is still drawn and driven from the phone; on a sleeping one the phone says that the way broke off and then that the tab is gone.

**Check:** ask a session to open a page in the app, leave the computer, and open the chat's tab on the phone: scroll, tap a button, type into a field, choose a file. Lock the computer and do it again. Then look at the tab in the app with the phone still open: it has the size of its place, and the phone shows it so.

If it is wrong: the phone shows an old or empty page, or the tab in the app stays as narrow as the phone. Ask the session to open the page on its machine, or drag the panel's edge in the app.

## A passkey in the app's tabs with a real person (BTN-2446)

The real Electron ran the app's tabs with a made-up authenticator: the quiet request opens nothing, the button's gets its passkey ([how](../desktop/tabs.md#what-a-site-may-do)). Assumed:

- with the setting "Block the passkey pop-up window" off (the default, BTN-2710) the window of Windows Hello opens by itself on a sign-in page, as through Google from Claude's sign-in;
- with it on, after a reload, the window does not open by itself, opens once by the button, and the sign-in goes through;
- the same in a session's tab when the agent presses the button, also while nobody looks at the tab and its window stands past the screen's edge;
- a site that is told there is no quiet request still shows its button.

**Check:** first with the setting off: through Google from Claude's sign-in page the window opens by itself. Then turn it on, in a tab of the app open a sign-in page with a passkey, wait 10 s, press its button and confirm; then the same on GitHub or Google, and once with the agent pressing the button.

If it is wrong: the window opens by itself, or the button says that the sign-in failed. Load the page anew and confirm the window that opens by itself, or press "Open in your browser" over the site.

## Even Keel set up from the desktop app with Windows' own permission question (BTN-2375)

The setup went through on a clean Windows 11 with UAC on, for an administrator and for an ordinary user, with a "No" and a second try ([verified](../verified/platforms.md), [how](../desktop/setup.md)). The question did not come to the front there: it stayed in the taskbar, and the screen did not say so. Since BTN-2503 the words of the step send the person to the blinking button there; where the question comes up is as before. Assumed:

- the words of the step are enough to find it.

**Check:** with that change in the app, on a computer or a virtual machine with Windows 11, no Node.js and UAC on, press **Set up a new one**, then **On this computer**, and find the question by the words on the screen alone.

If it is wrong: the step **Install Node.js** stands still until the person finds the question. Press its button that blinks in the taskbar.

## A hub in Docker set up from the desktop app elsewhere than the author's Docker Desktop (BTN-2376)

The app set hubs up on one Windows 11 computer with Docker Desktop, its user allowed to use it: from the sources, and installed with a download cut in the middle, a folder chosen by hand and Windows containers ([verified](../verified/platforms.md), [how](../desktop/docker.md)). Assumed:

- a user outside the group `docker-users` gets the words `troubleOf` takes for "no permission";
- a connection lost in the middle of the download ends the step with the sentence about the connection: at once where Docker gives up with its own words (BTN-2469, all but `short read` are from the sources of containerd and Go), in about a minute where it stands still;
- the lines the app changes in our Compose files are the same in later releases.

**Check:** on a computer with a fresh Docker Desktop press **Set up a new one**, then **In Docker**, and cut the network during the download once. Once more sign in as a user outside `docker-users`.

If it is wrong: the screen says "Docker is not running" where the reason is another one, or a step fails with the output under **What the command printed**. The guide's [Docker page](../guide/docker.md) does the same by hand.

## The page's address a hub tells its machine for the desktop app (BTN-2377)

A hub sent its page's address over a real link, and the app opened that hub by its row on the machine's computer, by an outside name without a port ([verified](../verified/platforms.md), [how](../desktop/search.md)). Assumed:

- the machine gets the address after a new join too;
- the address picked opens on a port of its own (`https://box.example.com:8443`) as well;
- the hub installed on the computer itself is listed, running or stopped;
- a user outside the group `docker-users` sees the line about the permission.

**Check:** open the page of a hub by an outside name with a port, join a new machine to it, and look at `page` in the machine's `machine-link.json`. Then open **Hub address…** in the app on that computer and press the row "This computer is its machine". On a computer with a hub of its own open the same list, and once more with that hub stopped.

If it is wrong: the row has the bare name or "does not answer" while the hub works. Press **Enter an address** and type it.

## Docker Desktop started from the desktop app (BTN-2467)

A stopped hub was started from the app's list, also one whose containers were only created, one whose port was taken and one of `docker run` without a Compose project ([verified](../verified/platforms.md), [how](../desktop/search.md#docker-that-is-not-running)). **Start Docker** brought a closed Docker Desktop up in about 20 s on a computer at work, and the search repeated by itself. Assumed:

- after a cold start of the computer the engine answers within 150 s;
- where `docker desktop start` is missing (Docker Desktop before 4.37), `Docker Desktop.exe` lies in `Program Files` and starts from there;
- a Docker Desktop that waits for the person (its terms, a sign-in, an update) ends in "Docker did not start" and not in an endless wait;
- after **Start Docker** the hubs still coming up say "Starting…" and then answer in their place (BTN-2507; seen with a container started by hand while Docker ran).

**Check:** restart the computer with Docker Desktop's own start at sign-in off, open **Hub address…** and press **Start Docker**; once more with a Docker Desktop that shows its terms.

If it is wrong: the strip says that Docker did not start, or keeps saying "Starting…". Start Docker Desktop by hand and press **Search again**.

## A tab of the desktop app shared with the session (BTN-2473)

A tab opened with `+` was shared with the agent in the real Electron on Linux, with a script in the place of the hub and of the person ([verified](../verified/platforms.md), [how](../desktop/tabs.md#whose-tab-it-is)); the way through the hub and the machine is held by unit tests. Assumed:

- through a real hub, on Windows, `+` opens the tab in the app, and the session finds it in `tab_list` and goes on with the person's sign-in;
- the sign-ins of the installed app survive its update, those of the agents' old stores come over within a few seconds, and Windows lets the old folders be deleted at the next start;
- after a restart of the hub the tab stays as it was, and after one of the app it opens again at its last address;
- the dialogs of a site (`confirm`, "Leave this page?") stand over the app's window and take a real press;
- `localhost` leads right when sessions of one project run on two machines, with HTTPS and a hot reload too.

**Check:** before the update sign in to a test site in the app. After it open the site with **+**: it is signed in. Ask the session to download a file from it: the file is in `.temp/downloads/` and in the row under the page. Download another by hand: Windows asks where to save it. Ask a session of another chat for its tabs: this one is not among them. Restart the hub, then the app, and look at the tab each time.

If it is wrong: the session's answer says that no such tab is open, or the site asks to sign in. Sign in again, or tell the session to open the page itself.

## Large test runs waiting for each other on Windows (BTN-2428)

A large vitest run waits until no other one is at work on the machine ([how](../tests.md#large-runs-wait-for-each-other-btn-2428)). On Linux the wait, a killed run, a small run and two shards were checked live, on Windows a wait of the full 10 minutes and a hung run passed by ([verified](../verified/platforms.md)). Not seen on Windows and macOS: two runs seconds apart, a small one beside them, and a killed one. Assumed on Windows: other runs read `run.json` while its owner replaces it, and the retry of the rename covers that; a run killed with `taskkill` stops counting at once.

**Check:** in two worktrees start `npm test` a few seconds apart, and a single test file beside them. The second prints whose run it waits for, the small one goes at once. End the first with `taskkill /T /F`: the second starts within seconds.

If it is wrong: a run fails at its start with an error of `run.json`, two large runs go together as before the queue, or one waits for nobody, 10 minutes at most.

## The collector's git beside a session that starts on Windows (BTN-2426)

Tally's collector starts `git` from a thread of the service. On Windows a session the service starts at that moment can inherit the pipes of that `git`, and the collector used to wait until the session exited. Now it waits for the exit of `git` and a second without output ([how](../tally/collector.md)). It was found in the code and never seen in a service; the leak itself was measured with bare threads (BTN-2425). `tally/src/git-output.test.ts` hands the pipes to another process on purpose and ran on Linux. Assumed on Windows: closing the pipe from the service's side ends the wait there too.

**Check:** on Windows run `npx vitest run tally/src/git-output.test.ts`. In a hub's `logs/even-keel.log` the lines `tally: … files …` come about every 5 minutes through hours of sessions starting; the number of seconds at a line's end is the length of the run.

If it is wrong: those lines stop while an agent's session works and go on after it exits, and `/stats` stands still meanwhile. Restart the service.

## The real git.exe in a running service on Windows (BTN-2546)

The service starts `mingw64\bin\git.exe` instead of the wrapper `cmd\git.exe` ([how](../service/platforms.md)). Hooks, SSH, the credential manager and LFS were checked from a script on the service's code, not from the installed service, and how many processes the service starts a minute was not counted: a trace of process starts needs an administrator. Git installed or updated under a running service was checked only in unit tests.

**Check:** as administrator, trace process starts for a minute while chains work (`Register-CimIndicationEvent -ClassName Win32_ProcessStartTrace`) and count `git.exe` by path: the service's own come from `mingw64\bin`.

If it is wrong: a git action of the service fails where the same command in a terminal works, or the starts still come in pairs.

## A field's suggestions in the app's tabs outside Windows and in the whole app (BTN-2634)

The app draws the list of a field with a `<datalist>` itself, having taken the site's owner window away for the time ([how](../desktop/tabs.md#a-fields-suggestions)). It was checked on Windows, with the app's tab in a window of a script and input sent into it ([verified](../verified/platforms.md)). Assumed:

- in the installed app over a real hub, a real mouse and keyboard and an input method do the same, and nothing of the tab is lost while the field has the focus and the window has another view over it;
- on Linux and macOS taking the owner away silences Electron's list too and the site keeps drawing and taking input;
- on macOS Cmd+C and Cmd+V, which are items of the menu there, still work in such a field.

**Check:** in the app open a page with a `<datalist>` field, type by hand, choose with the mouse and with the arrows, copy and paste in the field; on macOS and Linux run `desktop/src/site-list.test.ts` as well.

If it is wrong: two lists, or one out of place, or the keys of the menu do nothing in the field. Leave the field, or use "Open in your browser".

## Held keys after Alt+Tab and the Start menu in the app's tabs (BTN-2648)

The app ends what the person holds in a tab when the site loses the keyboard ([how](../desktop/tabs.md#the-mouse-and-the-keyboard)). It was checked in the real Electron on Windows with input sent into the view and the focus moved to the hub's page in the same window ([verified](../verified/platforms.md)). Assumed:

- a real Alt+Tab with Alt let go last, and Win opening the Start menu, take the focus from the site the same way, and the site hears `keyup` for Alt and Win;
- a button held in a drag at that moment is let go, and no menu of the window opens;
- on Linux and macOS the same holds.

**Check:** in the installed app open a page that writes its key and mouse events, press Alt+Tab and let go of Alt last, come back; then hold Win until the Start menu opens and close it. Each held key has its `keyup`.

If it is wrong: the site goes on as if the key were held; press and release the key once more in the tab.

## A pick in the app's tab without a flash, in the whole app (BTN-2643)

The picture of a picked element or area in a tab on view is taken by the app from the view itself ([how](../desktop/tabs.md#the-marks)). A stand of the real Electron on Windows, its window off screen, showed no frame of the window behind the view during a pick, and a person who picked an element and an area on an ordinary site in the installed app found it in order by eye ([verified](../verified/platforms.md)). Assumed:

- in the installed app, over a hub, the frame follows the pointer in Element and no pick flashes, on a local file and on a heavy site, and frame by frame on an ordinary one;
- the same while the tab is also watched from a browser;
- on Linux and macOS the same holds.

**Check:** in the installed app open a local page and a site, pick an element and an area in each, with a screen recording to look through frame by frame; repeat with the same tab open in a browser.

If it is wrong: the tab goes dark for a moment at a pick, or the pick has no frame or a wrong picture; the pick itself still reaches the chat.

## An agent's picture of the app's tab unseen by the person, in the whole app (BTN-2655)

For the time of an agent's picture the app lays a still over the tab on view ([how](../desktop/tabs.md#the-agents-pictures)). A stand of the real Electron on Windows, its window off screen, showed no frame of the window behind the view and no jump, at `tab_shot` of an element, of one taller than the tab and of the whole page, and at `tab_motion`; on a dark page no frame of the window differed from the page at `tab_shot` of an element, of the view and of the whole page ([verified](../verified/platforms.md)). Assumed:

- in the installed app, over a hub, the person watching a tab sees nothing of these pictures, on an ordinary site and a heavy one too, dark or white, with a menu of Even Keel over the tab and without. The grey turn and the frame with a broken image's icon a person saw on a dark site are gone on the stand (BTN-2662), not yet looked at in the installed app. Every kind of picture, in the app and in a browser, is for BTN-2663;
- typing into the site goes on through them, and the keyboard stays where it was;
- on Linux and macOS the same holds.

**Check:** in the installed app open a long page in a session's tab, have the agent take an element, the whole page and a `tab_motion` while you type into a field of it, with a screen recording to look through frame by frame.

If it is wrong: the tab goes dark, jumps or freezes for a moment at the agent's picture, or a key or a press is lost; the agent's picture is as before.

## `tab_motion`'s frames of the app's tab on a scaled screen (BTN-2661)

The sheet sizes each frame in CSS pixels ([how](../browser/motion.md#the-pictures)). Tests on a headless Chromium with a forced screen scale of 125 % showed the far corner of the tab in both kinds of frames. Assumed: the desktop app's tab on such a screen gives the same, the whole tab without `on` and that element with it.

**Check:** on a screen scaled to 125 % or more, in a session's tab of the app scrolled to nothing special, have the agent run `tab_motion` without `on` and with `on` on an element near the right bottom corner, once on a CSS transition and once on a script's movement, and compare the frames with `tab_shot`.

If it is wrong: the frames are cut at the right and bottom, or show another place than `on`; `tab_shot` still shows the tab as it is.

## "Continue with Google" in a tab of the installed desktop app (BTN-2651)

The app's tabs now show the sites `EvenKeel/<version>` in their user agent ([why](../desktop/tabs.md#what-a-site-may-do)). Windows of the real Electron with clean profiles let the Google sign-in through under such a name and refused the bare one, and in the installed app the sign-in passed on Cloudflare after "Sign out of every site", in a tab the agent had opened ([verified](../verified/platforms.md)). Assumed:

- the same in a tab the person opens with the `+`, and on other sites;
- no site in use refuses the app because of its name.

**Check** (BTN-2366): in the installed app, after "Sign out of every site", open a tab with the `+` and press "Continue with Google" on a third-party site other than Cloudflare.

If it is wrong: Google says "Couldn't sign you in", or a site calls the browser unsupported. Signing in to Google itself in that tab first (through Gmail) lets the sign-in of other sites pass.

## The keys of pointing and the row's menu in the app's tabs (BTN-2701)

The app gives Alt+E and Alt+A pressed in a site back to the page ([the keys](../desktop/tabs.md#the-mouse-and-the-keyboard)), and the row's ⋯ menu is a popover, so it should stand over the site as other menus do ([how](../desktop/tabs.md#over-the-tab-and-under-it)). Covered by tests of the rules and the page, never run in the app. Assumed:

- with the keyboard in the site, under an English and a Russian layout, each combination turns its mode on and the site does not get the key; Escape ends the mode;
- Alt let go after the combination opens no menu of the window;
- a combination changed in the window of hotkeys applies without a restart;
- the ⋯ menu opens over the site and both its lines answer a press.

**Check** (BTN-2741): in an app built with BTN-2701, click in a site in a tab, press Alt+E and Escape, then Alt+A and frame an area; repeat under a Russian layout; open ⋯ over the site.

If it is wrong: the site gets the keys, or the window's menu takes the keyboard, or the menu is hidden under the site; the buttons of the row still work, and a tab watched from a browser has both.

## A sign-in in a tab left to the person (BTN-2714)

`tab_leave` takes the debugger off a tab of the app and loads the page again ([how](../browser/app.md#left-to-the-person)). A test in the real Electron covers the debugger, the reload, the windows and what the person can do, with presses made by the page's own code: a test's window has no focus of the system, and an input event sent to it does not arrive. Never run with a person and a real sign-in. Assumed:

- the same sign-in page loaded again shows no captcha (the trial of 2026-12-30 saw a clean one only on the page after), nor does the sign-in through Google in its window;
- the person's own mouse and keyboard work in the left tab and in the windows it opens;
- the agent takes the tab back with the person signed in.

**Check** (BTN-2743): in the installed app, have a session open `claude.ai/login` in the app and leave it, sign in through Google, answer in the chat, and let the session look at the tab.

If it is wrong: the captcha comes all the same, or the page does not take the presses and the typing. Sign in in your own browser.

## The sign-ins of the app's sites, one by one (BTN-2704)

**Site sign-ins…** in a tab of the app reads and clears the app's own store ([how](../browser/sign-ins.md)). The rows, the choice and the window are covered by tests, the sign-out itself on a machine's real Chromium; `desktop/src/site-books.ts` was never run in Electron. Assumed:

- a site a tab was at is listed with its address, after a sign-in inside a single-page site too;
- **Sign out** of one site ends its sign-in (cookies and storage), its tabs load again, and another site of the same project stays signed in;
- **Sign out of all** with a locked site keeps that one, and with none clears the store and the answers about the camera and the location.

**Check**: in an app built with BTN-2704, sign in to two sites in tabs of one project, sign out of one, restart the app, open the list; then lock the other and sign out of all.

If it is wrong: the list is empty or a site stays signed in. The sites' own sign-out button still works.

## The panel's tabs reordered in the desktop app (BTN-2720)

The tabs of the panel beside a chat are dragged into any order ([how it works](../web/session-panel/side-panel.md#tabs)). On `dev:fake` in Chromium the shown tab's content was neither drawn anew nor moved through reorders, so by the code the app is asked nothing about its view of the site. Never seen in the installed app, where the site is a view of its own.

**Check**: open two sites in tabs of a chat in the app, type into a form on one, drag the tabs both ways, the pointer straying down over the site too. The site keeps the text and does not blink, and the tab drops where it was let go.

If it is wrong: the site loads again or flashes at a move, or a tab let go over the site goes back; drag along the strip, or move it by Ctrl+Shift and an arrow.

## A dev server's page in a tab of the installed app (BTN-2779)

The machine's end of the tunnel to its `localhost` takes any number of stream resets ([how it works](../browser/app.md#traps)). Checked with the real proxy, the machine's end and a Vite server's 1552 modules on one computer; before the change the installed app answered 502 there. Not seen in the app since.

**Check**: once the machine's Even Keel has this change, run `npm run dev:fake` on it, open `/stats` with `tab_open` and `where: app`, and reload twice. The page is whole each time and no request fails.

If it is wrong: something else ends the tunnel too; open the page with `where: machine` and read the service's log.
