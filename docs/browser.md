# The browser of the sessions (BTN-2207, `src/browser/`)

The `browser` package gives a session a headless Chromium on its own machine and nine tools to open a page, act on it, read what changed and see how it looks and moves. On Even Keel's page a person sees what keeps the browser from starting, and the cards of what it waits for their yes to: risky presses and sends on foreign sites, and opening one if they asked for that ([browser/consent.md](browser/consent.md)). A person sees the tabs live in the chat's side panel, drives them and opens their own ([web/session-panel/live-tab.md](web/session-panel/live-tab.md)); the page's markup drawn by their own browser: [browser/mirror.md](browser/mirror.md); how the picture and the input travel and who drives the tab: [browser/live.md](browser/live.md). A tab that stands in the person's desktop app instead of the machine's browser: [browser/app.md](browser/app.md). A place of the page they point at, for a remark: [browser/places.md](browser/places.md). A movement as a sheet of frames and one address in many cases: [browser/motion.md](browser/motion.md). A kept secret typed by its name: [browser/secrets.md](browser/secrets.md). Files both ways and a session's HTML as a tab: [browser/files.md](browser/files.md).

## Why

A browser server that answers every step with the page's whole accessibility tree costs more context than the work itself, and gives the value of a password field in plain text. Here one call takes several steps, and its answer is only what they changed.

### The measurement

One scenario on 2026-12-22, Linux, `playwright-core` 1.64.1: a page with a menu of 12 links, a form (name, e-mail, password, plan, a box) and a table of 25 customers; open it, fill the form, submit, see that the customer is added. Characters of the answers, the tools' descriptions aside:

| How | Answers | Characters |
| --- | --- | --- |
| the full tree (`page.ariaSnapshot({ mode: 'ai' })`) after each step | 8 | 97,626 |
| these tools, a step a call | 8 | 4,440 |
| these tools, all the steps in one `tab_act` | 2 | 3,676 |

The list of the opened page is 3,459 characters of it, against 12,122 of the tree; the answer to the whole batch is 217. The descriptions of the eight tools with their parameters are 6,417 characters (2026-12-24), 1,966 of them for `tab_motion` and `tab_grid`. The tree of the fourth step held the typed password.

## The package

- The plugin `browser` of Even Keel's marketplace (`plugins/browser`), off by default. The page offers to turn it on in the project over an HTML file ([media.md](web/session-panel/media.md#a-files-tile-and-tab)) and, once a project, over the field of a chat whose session named a local site ([composer.md](web/session-panel/composer.md#banners-over-the-field)). Its `.mcp.json` names `http://127.0.0.1:4748/browser`; the gateway knows a server entry with the path `/browser` on a local address (`isBrowserUrl`, `src/browser/server.ts`).
- **A preview in v0.5** (BTN-2667): `BrowserPreviewTag` (`web/src/pages/browserOffer.tsx`) marks it wherever its package is turned on — the package's rows in the catalog, the project and a chat, and the offers. A new such place takes the tag too.
- **It is answered on the machine of the session, never by the hub for it** (`GatewayDeps.browser`), so the browser is beside the session's dev server and works while the hub is away. The route is not in `hubRoutes`.
- **The caller** is `?task=` of a chain session or `?chat=` of a project chat, put into the address by `sessionPackages`. A call with neither is refused; the probe's `initialize` is answered to anyone.
- **The session is told to open pages here** (BTN-2398): not by a command that starts the system browser, nor by a browser of another plugin or MCP server, unless the user or the project's instructions name another tool. It stands in the server's `instructions` (`BROWSER_INSTRUCTIONS`), since Claude Code shows only the names of the tools until their schemas are loaded; whole in its first line, the only one Codex shows; and again in the description of `tab_open`, since Copilot shows no `instructions`. Both say that the user sees the tabs beside the chat: while `tab_open` spoke of "a headless browser", a session asked to open a page for the user started the system one. Nothing refuses such a command.
- **A chat's session that only named an HTML file by its path is reminded to open it** (BTN-2574): the package's one hook, a `Stop` ([browser/files.md](browser/files.md#the-reminder-about-a-file-only-named)).
- **The call's timeout** in the plugin is 720 s: a call waits up to 10 minutes for a person's yes ([browser/consent.md](browser/consent.md)). Without one a first call may wait 40 s for the engine and 20 s for the launch, and the steps of one call have 35 s in all.

## The engine

- `playwright-core` is a dependency of the build; it brings no browser. `BrowserEngine` (`engine.ts`) downloads the whole Chromium of the library's own build (`install chromium --no-shell`) into `state/browser/engine/` with the library's installer: about 200 MB to fetch, 400 MB on the disk. An update of the library that wants another build downloads it anew. It runs in the new headless mode: no window, but the same browser as one with a window.
- **Not the headless shell**, which took 270 MB and was the engine before BTN-2480: it cannot capture a tab, and the video of a live tab is a capture ([browser/live.md](browser/live.md#the-video)). A machine that had the shell gets the new engine by the same check, and its folder `chromium_headless_shell-*` is removed once the new one is there. The profile goes on: a cookie and `localStorage` written by the shell were there in the whole Chromium (Linux, 2026-12-25).
- **Not muted, not heard**: the start drops the library's `--mute-audio` and adds `--disable-audio-output`, so a live tab can carry the page's sound ([browser/live.md](browser/live.md#the-sound)) while the machine plays none.
- **The start is slower** by 0.2 s: 250–290 ms against 70–110 ms on an empty profile (i5-3470, Linux, 4 runs each).
- **The blank password of Windows.** The whole Chromium tries once a profile whether the user's password is blank, which is a failed logon, and a few of them lock the account. `settleOsPassword` (`local-state.ts`) writes into the profile's `Local State` before each start that it was tried already.
- **When.** The check of a project's packages (`projectPackages`, `CheckInput.browser`) asks for the engine once the package is on in a project, in the background; a call that comes first asks too and waits up to 40 s. A failure is tried again every 10 minutes by the check, and at once by a call or a person's press (`POST /api/tab/engine`). The hub's own machine downloads it as well, also when only another machine runs the project's sessions.
- **What keeps it** is a notice, `browser.installing`, `browser.offline`, `browser.installFailed` or `browser.noLibraries` with the library and the command to run. The page shows it in the package's row of the project (`PackageProblem` of the kind `browser`): a lamp on the folded row, the reason and the command to copy inside, a muted note while it downloads; the shared catalog shows nothing of it, a machine's problem being the project's. It never holds the chain and makes no entry in the event log. The session that calls a tool gets the same in words.
- **A machine elsewhere** sends the hub only the problems that hold a chain (`heldPackages`), so its browser's problem does not show on the hub's page; its sessions are told.
- **`npm run storage` and the backup** do not know the folder: a backup is a copy of the database (`docs/storage/backup.md`), and `config-export` writes settings and projects only.

### Docker

The image carries the libraries of Chromium and two fonts, which a container cannot add by itself; the engine is downloaded into the state folder in the volume, so an install without the package stays without its 400 MB and an update of the image does not lose it. A container usually refuses Chromium's sandbox (below). The image's `/etc/fonts/local.conf` names the Liberation fonts as `sans-serif`, `serif` and `monospace`: without it `system-ui` comes out monospace.

Seen on 2026-12-22 in an image of this build, as its user `node`: the engine downloaded and a form filled ([verified/packages.md](verified/packages.md)).

## The processes

`Browsers` (`host.ts`) keeps one browser a project, started by the first call that opens a tab or takes a grid, or ahead of it. The cases of a grid are contexts beside the project's own, closed with the call ([browser/motion.md](browser/motion.md)). Its parts by topic: the start and end of a project's browser (`host-life.ts`), the closing of what stands idle (`host-sweep.ts`), the opening of tabs (`host-open.ts`), the page files of a session's folder (`host-pages.ts`), the files a tab took (`host-downloads.ts`).

- **Ahead of a call** (BTN-2476). While an open chat shows the tile of an HTML file and the package is on in its project, the page asks for the browser every 10 minutes (`WarmBrowser`, `POST /api/tab/warm {session}`), a hidden page does not. `Browsers.warm` starts one only where the engine is on the machine already, and a failure goes to the log alone.
- **It closes** once it has stood for 15 minutes (`IDLE_MS`) with no tab, no call and nobody asking for it ahead; its cookies are kept as at any close. The desktop app's own goes with its last tab. A tab closes after 15 minutes without a call (`IDLE_MS`; not one [left to the person](browser/app.md#left-to-the-person)), when its session has ended (`liveCallers`: missing from two looks 30 s apart, since one look may fall into a restart of the session) and by `tab_close`.
- **With the service.** `Packages.close()` closes every browser; one that does not close in 5 s is killed with everything under it (`killBrowser`: `taskkill /T` on Windows, the descendants elsewhere). A service that was killed leaves nobody to do so: Chromium quits when its pipe to the service breaks, and for one that did not, the pid and start time in `state/browser/running/` let the next start end it, only on a sure match of both. A download at work is ended too.
- **The tabs outlive it** (BTN-2592). `state/browser/tabs.json` (`kept-tabs.ts`) holds the tabs that are to be there: whose, the last address, the person's name for it. Only a close on purpose takes one away, the page closing itself too, so one with no page in a browser was closed by a restart or a crash. It opens again when a person watches it (`restoreTab`, `host-open.ts`), the page loaded anew: a tab nobody looks at waits, listed by `tab_list`. A session's file opens at its old address, or says `browser.noFile` when it is gone. The agent is told: a call cut short is not repeated, the next one says the tab closed or was opened again (`host-kept.ts`). A service that stops cleanly ends a watch with `browser.restarting`; [what the page does](web/session-panel/live-tab.md#the-states).
- **The sandbox.** The first launch asks for Chromium's own; where the system refuses it (a container, a Linux that forbids unprivileged user namespaces) the browser runs without it, and the log says so once. A start that ran out of its 20 s was not refused: it is not tried again without the sandbox, which would double the wait and leave the browser without it. A page then has only the renderer's own limits between it and the service's user; a foreign site opens only after a person's yes, but that says nothing of what the site does to the renderer.
- **How long a start took** is in the log (`StartClock`, `launch.ts`): `started, pid …, in 640 ms (process … ms, connection … ms, downloads … ms, gate … ms, cookies … ms; the event loop was … ms late on average, … ms at most)`. A try that failed has a line of its own: the sandbox, the step it stopped at, the same times and Playwright's reason. The start is some 14 exchanges in turn on the event loop of the machine's process, so a loop busy for 400 ms a turn makes it take 5.6 s.
- **The environment** is `sessionBase`, without the credentials of the service.
- **No socket.** A Windows machine under load may have none to give for a moment, and the browser says `ERR_NO_BUFFER_SPACE` (seen in two large test runs, BTN-2451). Nothing was sent then, so `Tab.open` opens the address up to three times, half a second apart. A step that leads to another page and the address a person writes are not tried again.

### The pipe

Playwright runs inside the machine's process and makes one string of each message of the browser. A string of Node.js ends at 512 MB, and the error of a longer one is thrown where nobody catches it, so a page's script alone could end the process with every session in it (BTN-2313). `guardPipe` (`pipe.ts`) stands between the browser's pipe and Playwright:

- **A request's body** comes whole in `Fetch.requestPaused` and `Network.requestWillBeSent`, twice in the first; no option of CDP leaves it out. More than 1 MB of it is taken out as it streams by, its strings left empty: the request goes on whole from the browser, and nothing here holds it. The gate takes such a body for a sending one, a GraphQL query too.
- **Any other message over 128 MB**, as a page's `console.log` of one huge line, ends that project's browser. The log says so, and the next call starts another.
- **The browser's stderr** is read and dropped once it has started: the shell prints a page's console there at any log level, and Playwright keeps the last lines whole.

Playwright has no public way to its pipe, so `guardPipe` reaches it through the library's own fields. When an update moves them, no browser starts and the tests of `pipe.test.ts` and `files.test.ts` fail.

## The profile

- `state/browser/profiles/<project id>/`, a folder only its owner reads, one a project on each machine: a sign-in one session makes is there for the next. Chromium drops the cookies of a session when it closes, so they are kept in `session-cookies.json` beside it.
- **Tabs are not shared, sign-ins are**: two sessions of a project see one another's cookies, never a tab.
- **Signing out**: the person clears what one site or all but the kept ones saved in **Site data…**, which ends the sign-in there ([sign-ins.md](browser/sign-ins.md)). The profile is deleted whole only for all sites with none kept and no tab open.
- A removed project's profile stays on the disk until it is deleted by hand.

## The tools

| Tool | What it answers |
| --- | --- |
| `tab_open` | the list of the page: a line for each thing to read, a ref (`e12`) on what can be pressed or typed into; at most 6,000 characters. It takes `url`, or `file` for an HTML file of the session ([browser/files.md](browser/files.md)) |
| `tab_act` | what up to 20 steps changed; at most 3,000 characters |
| `tab_look` | the list again, with `find` only the lines with all the words, with `in` only one element's inside |
| `tab_shot` | a JPEG of the visible part, one element (`on`) or the whole page (`full`) |
| `tab_motion` | one movement as a sheet of frames and its missed frames, layout shifts and what did not end ([browser/motion.md](browser/motion.md)) |
| `tab_grid` | one address in up to 12 cases of size, theme, language, reduced motion and sign-in on a sheet or a few, a line for each case with something wrong |
| `tab_leave` | a tab of the desktop app goes to the person for a sign-in or a captcha, loaded again without the debugger; any later call of it takes it back ([browser/app.md](browser/app.md#left-to-the-person)) |
| `tab_list`, `tab_close` | the caller's tabs, at most 8 (`TABS_EACH`) |

- **The steps** (`steps.ts`): `click`, `type`, `press`, `select`, `scroll`, `hover`, `attach`, `wait`, `back`, `reload`. A batch is checked whole before its first step. It stops at the first that fails: the answer says which, why, how many were done and how many were not, and still tells what changed.
- **What changed** (`changesOf`, `snapshot.ts`): the new address, `~` changed, `+` new and `-` gone lines, then new console errors and failed requests, each told once. A new page, or one redrawn for the most part, is answered with its list.
- **A part the site drew anew is no change** (BTN-2682). Its elements have new refs: a gone line and a new one that read the same but for the refs are paired off, one to one, so one of two equal buttons that vanished is still told. One line says how many lines now carry other refs than the session has seen.
- **When it is read.** After the steps `Tab.settle` waits until the requests they started are over and the document has not changed for 150 ms, 3 s at most, 10 s while a new page loads or a tab the page opened is on its way. A page that changes later is what the step `wait` is for.
- **What is cut is named**: the count of lines left out and how to see them. A line over 200 characters, and a dropdown of more than 12 options, ends with the call that gives it whole (`tab_look` with `in`), where the element has a ref.
- **A dropdown asked for by `in`** gives a line an option; `find` alone reaches the options past the twelfth. Such an answer has the same limit of 6,000 characters as any list.
- **A picture taller than the view** (`full`, or `on` an element) is taken without the bars over it (`MARK_BARS`, `in-page.ts`): Chromium paints a sticky or fixed element where the page is scrolled to, which is the middle of such a picture. A sticky one goes back to its place in the page; a fixed one at the top or the bottom of the view, at most half its height, to the same end of the page. A bar that is or holds the element asked for stays, and so does a sticky header inside a box that scrolls by itself, unless the element is inside that box. The marks and the style are for the picture alone, and the page is not scrolled for them. A dialog in the middle of the view stays where it is seen.
- Every answer with a page's text opens with a line that marks it as data, not instructions.
- **A popup** becomes a tab of the same caller, `popup-1` and on; one past the limit is closed, and both the agent and the person are told ([browser/live.md](browser/live.md#the-tabs-a-page-opens)). A download is saved into the session's folder ([browser/files.md](browser/files.md)). Only http and https addresses open; which of them without a person's yes: [browser/consent.md](browser/consent.md).

## Passwords

- The accessibility tree gives the value of a password field in plain text, as the field's value and inside the name of an element it labels. `Hidden` (`hidden.ts`) collects the values of the password fields of every frame before and after each reading and replaces them with `•••` in every text a session gets: the list, addresses, titles, console errors, reasons of a failure. A field stays marked after the page's "show password" made it a text field.
- What is a password field, everywhere (`IS_PASSWORD`, `in-page.ts`): an `input` or `textarea` of type `password`, with `autocomplete` of `current-password`, `new-password` or `one-time-code`, or drawn as dots by the page (`-webkit-text-security`, or `data-secret` of Even Keel's own key fields, `web/src/ui/secret.ts` — BTN-2718). Our own covers draw dots too, so a field's style is read with them held off it (`data-even-keel-peek`). A `contenteditable` drawn as dots is not one.
- The mark is the attribute `data-even-keel-password`: the mirror reads it in the page's world, so it cannot live in another. Reading the passwords and covering them for a picture run in a world of their own in every frame, a frame of another site too (`own-world.ts`): a page's own `Symbol` or `CSSStyleSheet` breaks neither. In the desktop app the bridge gives a session to a page only, so there a frame of another site runs this code in the page's world, as before.
- A frame that did not answer in time leaves the reading *blind*: the values of all its text fields are hidden then.
- A picture draws a marked field as dots. **A password the page itself prints as plain text is in the picture**: text can be hidden, pixels cannot.
- What a step types is never repeated, neither in an answer nor in the log: a failure is told in words of our own (`reasonOf`), since the library's message holds the typed text.
- The session that types a password as `text` knows it all the same: it came through the model. A kept secret typed by its name did not ([browser/secrets.md](browser/secrets.md)), and a page that shows one in plain text gives no picture at all.

## Tests

`src/browser/*.test.ts` run on the real Chromium and a local page (`engine.fixture.ts`): `npx playwright-core install chromium --no-shell` once. `npm run shot` stays on the headless shell. A workstation without it skips them, CI has to have it (a run with such tests installs it on a GitHub runner that lacks it, `test/browser-engine.ts`): in the job `test (browser)`, which takes the files that import `testEngine` or `launchEngine` ([ci/workflows.md](ci/workflows.md#this-repositorys-workflows)). Do not raise `playwright-core` alone: it and `playwright` drive one build of the engine.

They run on GitHub's Macs too, which draw slowly and without a GPU (BTN-2292). Do not expect a number of missed frames or a movement's start unless the test itself holds the frame; to see a slow page here, send `Emulation.setCPUThrottlingRate` (20–60) to the tab. A shortcut is `ControlOrMeta+…`: Chromium on a Mac takes Cmd, and `Control+Enter` on a link opens it in the same tab.
