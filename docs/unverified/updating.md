# What has not been verified: Updating

One area of [What has not been verified](../unverified.md), which says what an entry is, how to report a run into one and where a new one goes. What has been checked in this area is in [What has been verified: Updating](../verified/updating.md).

## The update button on the page (BTN-163)

Checked live on Linux (BTN-272, 2026-10-22): a real Even Keel under its systemd user unit (`install.sh`, Ubuntu 26.04 in WSL), the button pressed through the page's API, updating to the latest GitHub release with the tag served by a local origin. An update whose build failed and one whose service never answered were both rolled back to the commit they started from, an update that went through offered "Revert", and the revert went through; the process outlived the stop of the unit each time, and the page showed every outcome (`docs/guide/updating.md`, "From the page"). On Windows the CI's rebuilds by `service/rebuild.ps1` (2026-10-22, three times) stopped and started the real service `EvenKeel` from the update process and waited for the chains, without new dependencies.

Checked live on Windows (BTN-287, 2026-10-22): the same targets in Windows Sandbox, the service `EvenKeel` installed by `install.ps1` under a local user that is not an administrator, the button pressed through the page's API. The update process the service started outlived `Stop-Service` every time, the service's own account stopped and started it (the right `install.ps1` grants), and `npm ci` ran with the service stopped without EPERM. A failed build and a service that never answered (120 s) were rolled back, an update that went through offered "Revert" and the revert went through, an update to a release with a new dependency installed it, and `rebuild.ps1` on a commit with one more dependency ran `npm install` with the service stopped and brought it back. "Update" pressed while a chain launched a Codex task (a 90 s `beforeStart`) waited 84 s in "waiting for" the project until the session had its id, and only then stopped the service; the session's first turn ended while the service was down, and the new service read it and closed the task.

Checked live under a launchd agent on a rented Mac (BTN-312, 2026-11-03, [verified](../verified/updating.md)): the same targets, and the update process outlived `launchctl bootout` every time.

Not checked: a revert release (`### Reverted` in its notes) shown on the page, since GitHub has none yet.

If it is wrong: the page stays on "updating…" and the service does not come back. Start it by hand (`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.even-keel.plist`), see `logs/update.log`, and if the checkout is on the new tag but the build failed, finish by hand: `npm ci`, `npm run build`, start.

## Installing and updating with npm (BTN-265)

Checked live on Windows (2026-10-22), before the first publish: `npm pack` of the package (about 1 MB, `dist/src`, `dist/tally`, `dist/web`, the service scripts), its global install into a separate prefix, `even-keel --help` with the data folder, Even Keel run in the foreground from `dist` with its state in the data folder (the page's API answered, the Tally worker from `dist/tally/src` collected), and `even-keel update` to a missing version: npm failed and the service of a clone stayed untouched.

The Windows Sandbox run against a local registry (2026-10-23: `npx`, the service in session 0, the update button with its rollback and Revert, `even-keel update` and `uninstall`), the Linux systemd user unit (2026-11-02) and the Mac's launchd agent with the first rc publishes and updates (BTN-312, 2026-11-03) are in [verified](../verified/updating.md). npm 11 warns that two dependencies' install scripts (`msgpackr-extract`, `core-js`) are not allowed and skips them; Even Keel runs without them.

Not checked: the update button of an npm install on Linux, and `even-keel update` under systemd.

If it is wrong: `npx even-keel` fails or the service does not start. Install from a clone (the README's quick start, the second way), or install the package by hand — `npm install --global even-keel@<version>`, then `even-keel` in a terminal; a failed update is put back by `npm install --global even-keel@<old version>`. The service's log is in `logs/` of the data folder (`even-keel --help` names it) on Windows and macOS, in `journalctl --user -u even-keel` on Linux.

## The page's address after install and update (EKR-111)

`even-keel install` (and the first install from `npx`) and `even-keel update` print the page's address from `EVEN_KEEL_HOST`/`EVEN_KEEL_PORT` of the environment and the data folder's `.env`, once the page answers or after 30 s with the log's place; the first install from `npx` then opens the browser (`cmd /c start`, `open`, `xdg-open` only with a display and not by SSH). Checked from real installs on Windows and Linux, over SSH and without systemd ([verified](../verified/updating.md)); on Linux the opener was a stub that logs its argument. Not checked: anything on macOS (`open`, an SSH session to a Mac), a real browser opened by `xdg-open` on a Linux desktop, and the 30 s wait running out.

If it is wrong: the terminal says nothing after the install, gives a wrong address, or the browser does not open. Open `http://localhost:4747` (or the host and port of your `.env`) by hand; the log is in `logs/` of the data folder, `journalctl --user -u even-keel` on Linux.

## Huly's client installed on demand (BTN-666)

An npm install carries no Huly client; the service installs it into `state/huly-client` of the data folder when a Huly profile exists or the first Huly call finds nothing (`docs/trackers/huly.md`, "Huly"). Checked in a terminal: the package without it, the install and the load through it ([verified.md](../verified/updating.md)). On a Linux service of an npm install (2026-11-02): the Huly profile's first check answered "being installed", the install took 9 s, the second check passed and the profile saved, and a chain on Huly ran a task to Done. Not checked: the "Huly client" tile on `/status` while installing (it was gone before the page was looked at) and its Retry after a failed npm, Tally's Huly step waiting for the service's install; an install behind a proxy or without the registry. Since BTN-698 the install carries the Tiptap overrides (`docs/trackers/huly.md`, "Huly"). Their npm install in an empty folder ran in a terminal, giving Tiptap 3.32.2, no `npm audit` finding and a working markdown round trip. Not checked: a service update that finds a `state/huly-client` from before BTN-698 and installs it again, and a chain on Huly afterwards.

If it is wrong: a Huly project's chain waits on a tracker that stays `down`, or the profile cannot be saved. Install the client by hand: run `npm install --omit=dev` in `<data folder>/state/huly-client`, whose `package.json` the service has written with the pinned versions and the Tiptap overrides; packages named on the command line would skip the overrides, and the service would not take that folder. Then restart the service, or run Even Keel from a clone.

## Restoring a hub after a failed rebuild (BTN-1276)

The automated scenario uses a temporary checkout, real git and npm, and a simulated service answer. On the BTN-1277 bench, let a systemd hub rebuild at a green commit that cannot answer. Check that it returns to its actual previous commit, the page names both SHAs, the machine gets the restored SHA on a version refusal and a later green commit succeeds. The systemd, launchd and Windows rebuild scripts still need a live rollback. If the hub stays down, inspect the failed step in `logs/update.log`, restore the last working commit, install its locked dependencies, build and start the service.

## A rebuild catching up with a chain's merge (BTN-1426)

A chain session merging into the checkout while a rebuild after a green push runs makes the rebuild build again on the new HEAD instead of failing ("A chain merging meanwhile" under "Rebuild mode" in `docs/service/updates.md`). The automated scenarios run the updater on a temporary checkout with real git and npm, the merge played from the build or the service's start, and a simulated service answer. Not checked: a real rebuild on Windows with a chain merging mid-build — the hub coming up on the new commit, no "did not come up" window, no "not everything after it went through" warning on the project page — and the rollback going on to a merged commit.

If it is wrong: the page shows a failed rebuild or the project page a warning after a task's Done, and `logs/update.log` names the step. Restart the service once the next green push has rebuilt, or run `npm run build` and restart it by hand.

## The page's update on a host with a network address (EKR-167)

An update process of 0.3.x reads `/api/state` without a key by the address `EVEN_KEEL_HOST` names; the guard gives such a request from this machine the probe (`updateProbeOf`), and the process of this version sends `EVEN_KEEL_TOKEN` as well ("Its key" in `docs/service/updates.md`). Unit tests cover the guard's verdict, the server's answer and the runner's read. Not checked: in Windows Sandbox (`trials/install-trial`, the bare kit), `EVEN_KEEL_HOST` set to the sandbox's address, the update from 0.3.4 to a build with the fix through the page's button, and the same with `127.0.0.1` as the control. Nor a rollback into a version blocked on the newer state, whose answer should end with `even-keel update <version>` in `logs/update.log`. Nor the keep-warm post ahead of the stop with the same key (EKR-178, an e2e scenario of `rebuild-moved.test.ts` covers it): an update 0.4.x → 0.4.x+1 from the page in the same kit should log `keep-warm pinged` in `update.log`, not `HTTP 401`.

If it is wrong: the update window reports a failure at "the service answering" with HTTP 401 after 2 minutes, and the old version may come back blocked with only a storage error on the page. Run `even-keel update <version>` from a terminal.
