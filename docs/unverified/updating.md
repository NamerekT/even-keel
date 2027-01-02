# What has not been verified: Updating

One area of [What has not been verified](../unverified.md), which says what an entry is, how to report a run into one and where a new one goes. What has been checked in this area is in [What has been verified: Updating](../verified/updating.md).

## The update button on the page (BTN-163)

Checked live on Linux (BTN-272, 2026-10-22): a real Even Keel under its systemd user unit (`install.sh`, Ubuntu 26.04 in WSL), the button pressed through the page's API, updating to the latest GitHub release with the tag served by a local origin. An update whose build failed and one whose service never answered were both rolled back to the commit they started from, an update that went through offered "Revert", and the revert went through; the process outlived the stop of the unit each time, and the page showed every outcome (`docs/guide/updating.md`, "From the page"). On Windows the CI's rebuilds by `service/rebuild.ps1` (2026-10-22, three times) stopped and started the real service `EvenKeel` from the update process and waited for the chains, without new dependencies.

Checked live on Windows (BTN-287, 2026-10-22): the same targets in Windows Sandbox, the service `EvenKeel` installed by `install.ps1` under a local user that is not an administrator, the button pressed through the page's API. The update process the service started outlived `Stop-Service` every time, the service's own account stopped and started it (the right `install.ps1` grants), and `npm ci` ran with the service stopped without EPERM. A failed build and a service that never answered (120 s) were rolled back, an update that went through offered "Revert" and the revert went through, an update to a release with a new dependency installed it, and `rebuild.ps1` on a commit with one more dependency ran `npm install` with the service stopped and brought it back. "Update" pressed while a chain launched a Codex task (a 90 s `beforeStart`) waited 84 s in "waiting for" the project until the session had its id, and only then stopped the service; the session's first turn ended while the service was down, and the new service read it and closed the task.

Checked live under a launchd agent on a rented Mac (BTN-312, 2026-11-03, [verified](../verified/updating.md)): the same targets, and the update process outlived `launchctl bootout` every time.

Not checked: a revert release (`### Reverted` in its notes) shown on the page, since GitHub has none yet.

If it is wrong: the page stays on "updating…" and the service does not come back. Start it by hand (`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.even-keel.plist`), see `logs/update.log`, and if the checkout is on the new tag but the build failed, finish by hand: `npm ci`, `npm run build`, start.

## The page's address after install and update (EKR-111)

`even-keel install` (and the first install from `npx`) and `even-keel update` print the page's address from `EVEN_KEEL_HOST`/`EVEN_KEEL_PORT` of the environment and the data folder's `.env`, once the page answers or after 30 s with the log's place; the first install from `npx` then opens the browser (`cmd /c start`, `open`, `xdg-open` only with a display and not by SSH). Checked from real installs on Windows and Linux, over SSH and without systemd ([verified](../verified/updating.md)); on Linux the opener was a stub that logs its argument. Not checked: anything on macOS (`open`, an SSH session to a Mac), a real browser opened by `xdg-open` on a Linux desktop, and the 30 s wait running out.

If it is wrong: the terminal says nothing after the install, gives a wrong address, or the browser does not open. Open `http://localhost:4747` (or the host and port of your `.env`) by hand; the log is in `logs/` of the data folder, `journalctl --user -u even-keel` on Linux.

## Huly's client installed on demand (BTN-666)

An npm install carries no Huly client; the service installs it into `state/huly-client` of the data folder when a Huly profile exists or the first Huly call finds nothing (`docs/trackers/huly.md`, "Huly"). Checked in a terminal: the package without it, the install and the load through it ([verified.md](../verified/updating.md)). On a Linux service of an npm install (2026-11-02): the Huly profile's first check answered "being installed", the install took 9 s, the second check passed and the profile saved, and a chain on Huly ran a task to Done. Not checked: the "Huly client" tile on `/status` while installing (it was gone before the page was looked at) and its Retry after a failed npm, Tally's Huly step waiting for the service's install; an install behind a proxy or without the registry. Since BTN-698 the install carries the Tiptap overrides (`docs/trackers/huly.md`, "Huly"). Their npm install in an empty folder ran in a terminal, giving Tiptap 3.32.2, no `npm audit` finding and a working markdown round trip. Not checked: a service update that finds a `state/huly-client` from before BTN-698 and installs it again, and a chain on Huly afterwards.

If it is wrong: a Huly project's chain waits on a tracker that stays `down`, or the profile cannot be saved. Install the client by hand: run `npm install --omit=dev` in `<data folder>/state/huly-client`, whose `package.json` the service has written with the pinned versions and the Tiptap overrides; packages named on the command line would skip the overrides, and the service would not take that folder. Then restart the service, or run Even Keel from a clone.

## Restoring a hub after a failed rebuild (BTN-1276)

The automated scenario uses a temporary checkout, real git and npm, and a simulated service answer. Under systemd the rollback is [checked live](../verified/updating.md) (BTN-1277, 2027-01-02). Still to check: the same through `service/rebuild.sh` under launchd and through `service/rebuild.ps1` on Windows, as a service and under the tray. Let the hub rebuild at a commit that builds and cannot answer: it returns to its actual previous commit, the page names both commits, a machine gets the restored one at a version refusal and a later good commit succeeds. If the hub stays down, inspect the failed step in `logs/update.log`, restore the last working commit, install its locked dependencies, build and start the service.

## A rebuild catching up with a chain's merge (BTN-1426)

A chain session merging into the checkout while a rebuild after a green push runs makes the rebuild build again on the new HEAD instead of failing ("A chain merging meanwhile" under "Rebuild mode" in `docs/service/updates.md`). The automated scenarios run the updater on a temporary checkout with real git and npm, the merge played from the build or the service's start, and a simulated service answer. Not checked: a real rebuild on Windows with a chain merging mid-build — the hub coming up on the new commit, no "did not come up" window, no "not everything after it went through" warning on the project page — and the rollback going on to a merged commit.

If it is wrong: the page shows a failed rebuild or the project page a warning after a task's Done, and `logs/update.log` names the step. Restart the service once the next green push has rebuilt, or run `npm run build` and restart it by hand.

## Restart from the stats notice (BTN-2275)

"Restart" on the notice of a Tally database newer than the running service restarts it through the update process ("Restart mode" in `docs/service/updates.md`), and the answer step takes any version. The command, the answer step, the button and the reload are covered by unit tests and `dev:fake` shots (`?stats=restart`); a press under a real service manager was not run. Check on a bench: build a checkout with one more Tally step and a higher version under a running service, let the collector run once, open `/stats` and press "Restart". The toast waits for the chains, the service comes up on the new build within two minutes, the page reloads and shows the stats, and `logs/update.log` ends without a failure.

If it is wrong: the service stays down or the page keeps the notice. Start or restart the service by hand (`docs/service.md`) and see `logs/update.log`.

## The recovery command on the blocked page (BTN-2019)

A blocked service after a failed update names the version to bring back and its command on the page, taking `logs/update.json` when the rollback writes it, up to two minutes after its own start ("Stored state from a newer version" in `docs/service/updates.md`). The reason's wording, the commands and the page are covered by unit tests and `dev:fake` shots (`?blocked=`); the watch of `update.json` in the blocked service and the page's reconnect were not run live. Check on the `trials/install-trial` bare set with a package whose `SCHEMA_VERSION` is raised and that exits 3 s after `listening` (EKR-164's "Ход"): after the rollback the page, left open, turns from "update Even Keel to its latest version" into "bring 0.4.3 back" with `even-keel update 0.4.3` within seconds of the line in `update.log`, without a reload.

If it is wrong: the page keeps the general text with `even-keel update`, which brings the latest version and gets out the same way; the exact command is in `logs/update.log`.

## A rebuild installing with npm ci (BTN-2674)

A rebuild over a changed `package-lock.json` installs by `npm ci` in `.update-install/` and swaps `node_modules` in by rename ("The update process" in `docs/service/updates.md`), so it leaves the checkout clean. The automated scenarios run the updater with real git and npm on a temporary checkout, and a simulated service answer. Not checked: such a rebuild of this repository under a real service manager (systemd, launchd, Windows), the packages' install scripts running in the staged folder included. Check at the next green push that changes the lock: the hub comes back, `logs/update.log` shows `ci` and no failure, `git status` of the hub's checkout is clean and the push after it rebuilds too.

If it is wrong: the rebuild fails at `install` and the hub runs the commit before, or the next rebuild is refused for tracked changes. See `logs/update.log`, restore the changed files with git, run `npm ci`, the build and a restart by hand.

## Copies and working folders closed to other users, on the working hub (BTN-2687)

The state's copies and working folders are closed to their owner ("Who can read a copy" in `docs/storage/backup.md`). Tests on Linux covered every kind of copy, the working folders, a copy's restore and a folder that refuses `chmod` (simulated); the hand `backup` and `export` were run on a scratch state. Not checked: the working hub, whose copies and folders an earlier version left open. Assumed:

- after its restart `state/even-keel/`, `state/machine/` and the `even-keel-auto-*` copies already there are `drwx------`, and `backup.dir` itself keeps its mode;
- the next copy is made, checked and closed the same way;
- on a real network disk or exFAT the copy is made and the log has one line.

**Check:** on the hub after the update, `stat -c '%A %n' state/even-keel state/machine <copies folder> <copies folder>/even-keel-auto-*`, then **Make a copy now** and the same for the new one; `sudo -u nobody ls <a copy>` is refused.

If it is wrong: another user of the computer can still read the keys, or a copy or the start fails on permissions; `chmod 700` on the folder and the log say which.

## Who can read a copy outside the profile on Windows (BTN-2687a)

Nothing sets access on Windows: a copy has what its parent folder hands down. Assumed: in a folder outside the user's profile other users of the computer may read it, and inside the profile they cannot. Neither was looked at.

**Check** (BTN-2693): `npm run storage -- backup <a folder at a disk's root>` on a scratch state, then `icacls` on the copy and a read as another user.

If it is wrong either way: the sentence about Windows in `docs/storage/backup.md` misleads; keep the copies' folder inside the profile.

## The database ports behind a password, on the working hub (BTN-2692)

The state database's and Tally's loopback ports ask for the password of `owner.json` ("The port asks for a password" in `docs/storage/database.md`). Tests on Linux and a run with the owner and the readers in separate processes covered both ports. Not checked: the service itself, whose Tally database is served from a thread of its own, and an update from a version without the password. Assumed: after the restart `/stats` shows and goes on collecting, and `node tally/bin/sql.mjs` and `npm run storage -- config-export <file>` answer while it runs.

**Check:** on the hub after the update, those three; `logs/even-keel.log` has no `password authentication failed`.

If it is wrong: `/stats` stays empty or errs, or a command is refused. The log says which; go back to the version before and report it.
