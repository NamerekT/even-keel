# The desktop app

`desktop/` (BTN-2363, the frame is BTN-2362) is an Electron app around the hub's page: a window with its own strip, the hub's address, a tray icon, notifications without a push service, an installer and updates. What a person sees is in [the guide](guide/desktop.md). Only Windows is built for now; the paths, menus and keys are written for macOS and Linux as well.

On its first start the app looks for the hubs this computer knows of and lists them ([`desktop/search.md`](desktop/search.md)). A step further it can set a new one up on the computer, Node.js included ([`desktop/setup.md`](desktop/setup.md)), or in Docker, alone or with machines ([`desktop/docker.md`](desktop/docker.md)).

The tabs in the chat's side panel, sites in views of the app, are in [`desktop/tabs.md`](desktop/tabs.md); how the agent drives them from any machine, in [`browser/app.md`](browser/app.md).

- [The parts](#the-parts)
- [The page and the app](#the-page-and-the-app)
- [Notifications](#notifications)
- [The window](#the-window)
- [From the sources](#from-the-sources)
- [The installer](#the-installer)
- [Traps](#traps)

## The parts

The folder has a `package.json` and a lock file of its own: Electron gets neither into the npm package nor into the Docker image. Its version is its own too, not the release's.

| File | What |
| --- | --- |
| `src/main.ts` | the start: one instance, permissions, IPC, the tray |
| `src/window.ts` | `AppWindow`: the window, its strip and the hub's page in a `WebContentsView` under it |
| `src/hub.ts` | what answers at an address (`checkHub`), the addresses to try for what a person typed (`originsOf`) |
| `src/rules.ts` | where a link opens, what the page may use, the strip's colours |
| `src/notifications.ts` | the hub's pushes as the system's notifications |
| `src/settings.ts` | `app.json` in the app's `userData`: the hub, the window's place, the language, the app's device id, the downloads folder, whether a site's passkey window is held back |
| `src/updates.ts` | `electron-updater` |
| `src/menu.ts`, `src/context-menu.ts`, `src/texts.ts` | the menus and the app's own words, English and Russian |
| `src/shell.cts`, `assets/shell.html` | the window's own page: the strip and the screens shown while the hub's page is not there |
| `src/here.ts`, `setup.ts`, `steps.ts`, `run.ts`, `connection.ts`, `setup-screen.ts`, `setup-texts.ts` | [Even Keel set up from the app](desktop/setup.md#the-parts) |
| `src/docker.ts`, `docker-here.ts`, `compose.ts`, `docker-screen.ts`, `docker-texts.ts` | [the same in Docker](desktop/docker.md#the-parts) |
| `src/search.ts`, `hub-start.ts`, `search-screen.ts`, `search-texts.ts` | [the hubs found on this computer](desktop/search.md#the-parts) |
| `src/page.cts` | the preload of the hub's page: the bridge |
| `src/site-tabs.ts`, `site-tab.ts`, `site-permissions.ts`, `site.cts`, `stage.ts`, `mark-layer.ts`, `tab-rules.ts` | [the app's own tabs](desktop/tabs.md#the-parts) |

The build puts the folder's layout from the repository's root into `dist/` (`dist/desktop/src/main.js`, `dist/src/browser/…`): the app takes part of `src/browser/`.

The unit tests run in the root `npm test` without the folder's packages: a tested file imports nothing from `electron`. Two exceptions start the real Electron with an app of their own (`<name>.fixture.ts`, `test/electron.fixture.ts`), and are skipped where there is none, on CI too: run `site-passkeys.test.ts` after a change of the tabs' preload or preferences, `agent-seen.test.ts` after one of the session's tabs, once `npm run desktop` has installed Electron. On a Linux server: `ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a npx vitest run desktop/src/agent-seen.test.ts`. `npm --prefix desktop run typecheck` needs them; the job `test` of `.github/workflows/test.yml` runs it.

## The page and the app

The page is loaded from the hub, so an update of the hub changes it in the app at once, and the app itself is updated rarely. The two meet in `window.evenKeelApp` (`web/src/desktop/bridge.d.ts`): the page asks `can` before it uses an ability, and what is not there works as in a browser. An ability keeps its meaning for good; a changed one gets a new name.

- **Who gets the bridge.** Only the hub's origin, in the main frame: the preload checks `location.origin`, and `main.ts` checks the sender of every message again (`fromHub`). A sign-in of another site in front of the hub gets nothing, a popup (`even-keel-oauth`) has no preload.
- **Permissions** (`mayUse`): notifications, microphone and camera, clipboard and full screen, for the hub's origin alone. Everything else, geolocation too, is refused.
- **Links** (`opensIn`, `staysInWindow`): the hub's own `_blank` links open a second window of the app, a foreign site goes to the person's browser, `about:blank` is the popup of a tracker's sign-in.
- **The `User-Agent`** is Chromium's with `EvenKeel/<version>` instead of Electron's marks (`appAgent`). The hub names the device by it (`deviceNameOf`, "Even Keel app on Windows"); [the sites in the app's tabs](desktop/tabs.md#what-a-site-may-do) get the same.
- **The strip's colour** is the page's `theme-color`, the app's language the page's `lang`; both are kept for the next start.

The address: `originsOf` tries https, http and port 4747 at once, and the first that answers with the manifest of Even Keel wins. Once any has answered, the others get 1.5 s more: a closed port is often silence, not a refusal. The answers a person sees apart: nothing there, not Even Keel, a name the hub does not take (`allowedHosts`), a certificate not trusted, a sign-in of another site first ("Open anyway").

A hub that does not answer, or a proxy's 502–504, gives the "does not answer" screen, and the app asks again every 5 s.

## Notifications

Electron has no push service, so the pushes of the channel "Browser and phone" come over the page's own event stream:

- **The device.** Its endpoint is `app:` and a uuid (`isAppEndpoint`, `src/notify/webpush/devices.ts`), without keys. Plain `http://` does as well.
- **The stream.** In the app the page opens it with the query `app` (`appEvents`), and the hub joins it to `AppPushes` (`src/notify/webpush/app.ts`).
- **A push** goes there as the event `appPush`. With no page of the app open it is kept for a day, 50 at most, in memory: a restart of the hub loses it.
- **The answer.** The page hands the push to the app (`notify`), gets what the person did back (`onAnswer`) and posts the same routes as the service worker does (`answerNotification`).

The closed window is hidden, not destroyed, so its stream stays open in the tray. The rules of `AppNotifications` are those of `web/public/sw.js`: nothing while a window of the app is in front, a replacement by the tag, a silent word about a closed event only over a notification still there. Two windows get every push twice; the second within 10 s is dropped.

Quitting takes the app's notifications off the screen: a button pressed later would lead nowhere. After a crash they stay, and a press on one starts the app.

## The window

- **The strip** is 36 px: `titleBarStyle: 'hidden'` with `titleBarOverlay`, the system's own buttons in the page's colour. In full screen of the page the view takes the whole window.
- **The place** is saved on every move and size and put back on a display that still exists (`boundsOn`).
- **Closing** hides the window; the first time a notification says so. Quitting is in the tray's menu and in the strip's.
- **The tray icon** is the sail alone in one colour, light or dark after the taskbar. The service's own icon (`service/EvenKeelTray.cs`) is the whole badge with a dot of its state: a computer with both shows two different ones, and they do different things.
- **Keys** work after the page's own. The menu is set by the app, not Electron's default one, whose Ctrl+M minimizes the window: in a chat it is the microphone.

## From the sources

```sh
npm run desktop -- http://localhost:4747
```

`scripts/desktop.ts` runs `npm ci` in `desktop/` when its packages are not those of `package-lock.json`, as the installer does, builds and starts the app over any hub: the service, a bench or `npm run dev:fake`. Without an address it takes the last one. The app from the sources keeps its settings and sign-ins apart (`Even Keel (dev)` in the user's application data) and runs beside an installed one; it looks for no updates.

A change in `web/` or on the server needs no rebuild of the app, only a reload of the page; a change in `desktop/src` needs a new run of the command, and a new installer only to reach people.

Electron makes a shortcut `Electron.lnk` in the Start menu for a run from the sources, since Windows shows notifications only for a program with one. Delete it by hand.

## The installer

`npm --prefix desktop run installer` builds `desktop/release/Even-Keel-Setup-<version>.exe` (NSIS, one click, for the current user, about 113 MB), its `.blockmap` and `latest.yml` (`desktop/electron-builder.yml`). It is not signed, and Windows warns about it; a paid signature is the maintainer's decision.

Before the build `scripts/desktop-packages.ts` compares what is installed in `desktop/node_modules` with `package-lock.json` and with the dependencies of `package.json`, and runs `npm ci` when they differ; a package still not there then fails the build with its name. electron-builder alone only prints `cannot find path for dependency` and builds an app that dies at its start.

Of the service's code the installer packs only what the app loads, by the `files` list of `electron-builder.yml`. `desktop/src/package.test.ts` fails when the list and the imports part, or when a package the code imports or only resolves (`createRequire(…).resolve('…')`) is missing in `desktop/package.json` or has another version than the service's. From the sources a missing one goes unseen: it is found in the root `node_modules`.

On a release tag the job `desktop` of `.github/workflows/publish.yml` puts the three files into the GitHub release of the tag: built on `windows-latest`, or those of the release before when the app is the same. How it decides, the app's version and a failed job: [`releases.md`](releases.md#the-desktop-app).

**Updates** (`src/updates.ts`): 15 s after the start and every 6 hours the app asks the latest published release for `latest.yml` and downloads a newer version in the background. Then the strip has a button, "Restart to update to …", and so have the menus. Nothing restarts by itself; a person who quits gets the update installed on the way out. The cross beside the button puts the version off (`updateLater` in `app.json`): the strip does not offer it again, the menus do. What counts is the app's version in `latest.yml`, not the release's tag.

Two settings keep the candidates apart. `allowPrerelease` is set to `false` in the code, since the updater turns it on by itself in an app of a version such as `0.3.0-rc.1`, which would then follow the candidates and miss the release. `detectUpdateChannel: false` keeps the candidate's file named `latest.yml`; otherwise that app asks every release for `rc.yml`.

**No signature:** `win.verifyUpdateCodeSignature: false` in `electron-builder.yml` is needed from electron-updater 7, which refuses an unsigned update without it; with 6 it changes nothing. The first update after a download by hand takes the whole installer, the later ones only the changed parts.

To try an update without a release: build a second installer with `-c.extraMetadata.version` higher and another `-c.directories.output`, serve that folder over http, and in the installed copy change `resources/app-update.yml` to `provider: generic` with that `url`.

## Traps

- **At 125 % scaling the window grows** by a few pixels on every start if the place is saved as `getBounds` gives it: the sizes are rounded both ways. `placeToKeep` saves what was asked when the window still has what it got for it.
- **A minimized window goes on saying it is focused**: "in front" asks `isMinimized` too, or its notifications are swallowed.
- **Windows keeps a dismissed or timed-out toast** in its notification centre and tells of a press there through `Notification.handleActivation`, sometimes through the toast itself as well. So a dismissed one stays answerable, and one press counts once.
- **The toast activator's CLSID is fixed** in `main.ts`, one for the installed app and one for the sources. Electron otherwise makes a new one for every run, and a press on a toast of an earlier run starts nothing. Its registry key under `HKCU\Software\Classes\CLSID` stays after an uninstall.
- **`Notification.remove` works on macOS only**; elsewhere a notification is taken off by the object that showed it.
- **A terminal of an Electron editor** hands down `ELECTRON_RUN_AS_NODE`, and Electron then starts as plain Node.js: the script drops it.
- **Never use the `webview` tag**: text typed by an agent went into the chat's field where the person's cursor stood. `WebContentsView` does not do this, but it covers the page's own menus and dialogs: [how the two take turns](desktop/tabs.md#over-the-tab-and-under-it).
