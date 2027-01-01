# What has not been verified: Packages

One area of [What has not been verified](../unverified.md), which says what an entry is, how to report a run into one and where a new one goes. What has been checked in this area is in [What has been verified: Packages](../verified/packages.md).

Checked live on 17.10.2026 (BTN-174) from a second instance in a terminal: plugins installed into Even Keel's state, a Claude chain session with `--strict-mcp-config` and `--plugin-dir` called the Huly server through the gateway, a plugin's hook ran. On 18.10.2026 (BTN-161) the gateway's server (`npx @firfi/huly-mcp`) also started and answered from the Windows service's session 0 of a fresh install, and its chain sessions called the remote GitHub server (a Claude session) and the Linear one (a Codex session) through the gateway, with the headers filled from the tracker profile. The rest:

## "Add to Claude Code" on /tools (BTN-226)
<!-- checked against: BTN-802, EKR-62 -->

The button "+ Even Keel marketplace" sits on a Claude account's card in Accounts since EKR-62 (before it, "Add to Claude Code" on `/tools`), for Claude Code sessions started by hand; it runs `claude plugin marketplace add <checkout>` from the service in the default config through the same `packages/marketplace` call. That call was checked live from `/tools` on a second instance with an empty default config and from the Windows service (session 0) of an npm install ([`verified/updating.md`](../verified/updating.md)); the button on the account card was seen only on the fake page ([`verified/page.md`](../verified/page.md), EKR-62). Not from systemd or launchd. If the CLI fails from the service, the page shows `packages.marketplaceAdd` (`packages.marketplaceCliMissing` without the CLI); if it adds the marketplace to another folder than the one your terminal uses, the card keeps the button instead of "✓ Even Keel marketplace". **Workaround:** run the command of the button's tip in your own terminal; chain sessions do not need it either way.

## Packages on Linux and macOS

Installing a package and the gateway's server processes were run on Windows and, for `huly@even-keel`, on Linux (2026-10-31, [verified.md](../verified/packages.md)), and for the GitHub and agent-bridge packages on macOS (BTN-312, 2026-11-03). On Linux an npm stdio package (`@modelcontextprotocol/server-everything`, with a key) installed and answered through the hub's gateway, and the tasks and memory packages ran, on the Docker machines bench (2026-11-29, [verified](../verified/machines.md), BTN-1911). A stdio server run by the system's `python3` answered a chain session's calls through the gateway of a hub under a systemd user unit, and a server whose command is missing showed "no response" in its cell (2026-12-07, [verified](../verified/packages.md)). A binary server ran on Linux too: the `forgejo@even-keel` package's `gitea-mcp`, a Go binary, answered a chain session's calls through the gateway of the bench hub's Linux container ([verified](../verified/machines.md), entry 177's FJC row). The other packages on macOS were not run. If `npm` or a server does not start there, the cell shows "install failed" or "no response" and the chain waits.

## The bridge rename with running tasks (BTN-999)

The startup transition from `checkpoint@<own marketplace>` to `agent-bridge@<own marketplace>` is covered by unit tests: retirement and project choices, a single old plugin for pinned tasks across launches and restarts, new tasks on agent-bridge, pruning after release, first seeding and idempotence. Codex's arguments disable a configured old plugin and trust hooks under the new name. An update from 0.2.4 with no task running replaced the project's `checkpoint@even-keel` by the bridge at the first start, and the button's update from 0.2.4 in the middle of a task's turn let that turn end with its Stop hooks and no error, the task close and a new task run after it (2026-11-14, [verified](../verified/updating.md)). Not run live, and left so by choice (2026-11-14): a handoff of a task pinned to the old package, and a restart while such a task is still open; it touches only an update from 0.2.x made in the middle of a long task. If the assumption fails, a task loses its hooks or gets duplicate mail and merge checks. **Workaround:** finish the running tasks before upgrading; use Update or Check on agent-bridge's row in Settings → Packages. For manual Claude configurations, uninstall the old plugin as [setup](../guide/updating.md#plugins) says; installing the bridge by hand is unnecessary.

## Tracker deletes refused by the gateway (BTN-541)

Protection's tracker switches are enforced in the MCP gateway (`docs/packages/gateway.md`, "The gateway"), checked by unit tests; live, Claude's and Codex's deletes on GitLab (`delete_issue`) and GitHub (`label_write`), Codex's Huly `invoke_tool` with `toolName: "delete_comment"` and Codex's Linear `delete_comment` were refused, and Claude never sees Huly's delete tools (2026-11-01, [verified log](../verified/packages.md)); an OpenCode chain session's Huly `invoke_tool` with `toolName: "delete_comment"` was refused on Linux (2026-11-02), also after it had read the tool's schema by `get_tool_schema`, which passes (2026-12-31). Jira's Rovo server has no tool named `delete` at all: whatever deletes or irreversibly changes data goes through `executeDestructive` with an operation `name` from `discover` and its `inputs`. On 2026-11-01 Rovo offered no Jira delete operation (`discover` for deleting an issue, a comment or a link returned none; its destructive ones were `manageJiraProjectVersion` and Confluence's `removeConfluenceContentPermissions`). Since BTN-659 `executeDestructive` is refused whatever it runs, so with Jira's switch on archiving a version is refused too; and a tool name in the arguments of a tool that is no dispatcher (`get_tool_schema` with `toolName: "delete_comment"`, which an OpenCode session was refused before) is a read and passes. Assumed: a tracker's server reaches the session under the adapter's `mcpServer` name; a deleting tool has the word `delete` or `destructive` in its name, or takes `method: "delete"` (GitHub's `label_write`, from memory, not read from the server's tool list); Linear's tool list, read on 2026-11-01, has `delete_comment`, `delete_attachment` and `delete_status_update` and nothing else that deletes. A dispatcher — a tool with `invoke`, `call`, `execute` or `run` in its name — is judged by the tool it calls, named in `toolName`, `tool_name`, `name` or `tool`, with its arguments in `arguments`, `args`, `params`, `input` or `inputs` (Huly's `invoke_tool`, BTN-641); Huly's and Rovo's are the only ones seen, GitHub's, GitLab's (`@zereight/mcp-gitlab` 2.3.11 has none) and Linear's have none. Agents other than Claude and Codex are assumed to show the refusal as a failed tool call and to stop there, as those two did. If an assumption is wrong, a delete goes through (a tool named otherwise, a server under another name) or a call that deletes nothing is refused (a tool named with `delete` that only reads). **Workaround:** for a delete you want, turn that tracker off in Sessions → Protection (a Claude session's auto mode may still refuse it: then delete it yourself); for one you do not, keep the tracker's own permissions narrow. To check (after BTN-659): a session on Jira calling `executeDestructive`, with the log line `Protection refused`.
## Update all on a stalled service (BTN-1480)

On 2026-11-22 Update all updated `agent-bridge` and the service never logged `installing tasks@even-keel`, while its event loop stalled 5–8 s at a time and tracker calls timed out. Why the second command did not reach `Packages.update` was not found: a request waits for `catchUp(true)` before the command runs, and a command refused before the log (`packages.busy`) or a `fetch` the page lost left no trace once the section was left and its result reset. Since BTN-1480 the run and its failures outlast the section (`web/src/tools/updateAll.ts`), checked by unit tests and on `dev:fake` (`?packages=updateFails&delay=…`, leaving for Interface and back); not seen live on a stalled service. If it is wrong, the button keeps saying "Updating 2 of 2" for as long as the request hangs, or a row is left with its Update and no band. **Workaround:** press the row's own Update; the band, when there is one, names what refused it.

## A waiting chain's server asked again within a minute (BTN-1518)
<!-- checked against: BTN-1565, BTN-1691 -->

In the BTN-1441 check (2026-11-22, `0.4.0-rc.1`, a hub in Docker) the hub's own machine was put back into a project's pool after a long time out of it: the hub had refused its probes of `memory` and `tasks` with 403 all that time, the probes had backed off to once an hour, and the chain stood "active" with no task for 15 minutes until a restart, while `initialize` on the same route answered in 56 ms. Since BTN-1518 a failing server of a project whose chain runs is asked at least once a minute, and at once when a brief brings a chain started or resumed (`Probes.result`, `PackagesDeps.waited`, `wireMachineSide`); checked by a unit test of the probes over a real HTTP server, not live. If it is wrong, a chain whose package answers again still waits on it for up to an hour. **Workaround:** stop and start the chain, or restart the service.

## A bridged server through a service restart (BTN-1544)

The CLI 2.1.330 gave a bridged server up about 18 s after its stream dropped, and a restart of the Windows service was down 19–27 s, so a live session lost the server until a resume ([packages.md](../packages.md), "The gateway"). Since BTN-1544 the new process holds the gateway's port from its first seconds and answers what waited once the gateway is ready; checked by unit tests over real sockets, not with a live session through a restart. The assumption is that a request held for the rest of the start is no error to the CLI and its reconnects land in time; if it is wrong (the CLI times a held request out, or node itself takes longer than ~18 s to start), the server's MCP log still ends in `Maximum reconnection attempts` and the server stays `failed`. **Workaround:** resume the session.

A machine's update after its hub (`follow`) was seen live on 2026-11-28 and lost the server every time: it stopped the service before the build, so the port stayed closed ~48 s and the CLI gave up after 18 s ([verified/packages.md](../verified/packages.md), BTN-1823). Since BTN-1823 a follow whose checkout keeps `package-lock.json` builds before the stop (`docs/service/updates.md`, "The steps"); checked by `src/e2e/follow-update.test.ts` on a git fixture, not live. The assumption is that the machine is then down only for the restart, within the CLI's ~18 s like a plain restart, so a session keeps its bridged servers through the hub's merges; a follow with a changed lock still builds under the stopped service and loses them. If it is wrong, `update.log` shows `build` before `stop` and the session's MCP log still ends in `Giving up after reconnection attempt 5/5`. Still unchecked: a plain restart, a `rebuild` that builds before the stop and such a follow. **Check:** a long chain session on a machine with Playwright, a merge on the hub that leaves the lock; after the machine's follow `update.log` has `build:machine` before `stop`, and the session's next Playwright call works without a resume.

## Your own skills for Codex, Copilot and OpenCode from ~/.agents/skills (BTN-1691)

`docs/packages/files.md`, "The user's own skills". Without the package `my-skills@even-keel-skills` the user's skills reach Codex, Copilot and OpenCode only through `~/.agents/skills/<name>`, the links `ConfigCopy` lays into the skill store. Covered by `src/account/agent-skills.test.ts` (links laid, the user's own folders and links elsewhere kept, a link to a deleted skill removed) and `src/memory/git/config-copy.test.ts` (a skill synced from another copy linked after the sync); `skillDirs` passes the home folder's `~/.agents/skills` to OpenCode through `skills.paths`, and `copilotEnv` to Copilot through `COPILOT_SKILLS_DIRS` (`src/copilot/home.test.ts`, BTN-1735).

Assumed: each of the three reads `~/.agents/skills` of the home folder outside the project, its own account folder notwithstanding: Codex with its `CODEX_HOME` set to an account folder, Copilot with its `COPILOT_HOME` through `COPILOT_SKILLS_DIRS`, OpenCode with `OPENCODE_DISABLE_EXTERNAL_SKILLS` through `skills.paths`; and each follows a link (a junction on Windows) to a skill's folder. Only the project's `.agents/skills` was seen read by all three (2026-10-24, `docs/sessions/protection.md`). If not, an agent's chain sessions miss the user's own skills: its sessions' skill listing has none of them.

Seen on the bench hub on 2026-11-26 (`dev` `1a6e64a4`, [verified/packages.md](../verified/packages.md)): the link laid and removed with the skill, Codex listing and loading it, OpenCode's `opencode debug skill` listing it through `skills.paths`. A Copilot chat listed only the built-in skills, since under `COPILOT_HOME` the CLI does not read `~/.agents/skills`; BTN-1735 passes the folder in `COPILOT_SKILLS_DIRS`, seen with `dev` `9e7119c8` in a Copilot chat, which listed and loaded the skill. A skill deleted in one place stayed half-deleted: BTN-1736 made a deletion from `~/.claude/skills` the skill's deletion (the entry below).

To check, on the bench hub: with a skill in `~/.claude/skills`, ask an OpenCode chat (on a plan with turns left) for the list of its skills and to load the skill, and see it there.

## A live chat's tools through a package update (EKR-215)

A project chat pins the installs its session starts on, and lets them go when it is stopped or archived (`docs/sessions/project-chats.md`, "The launch"). Checked by the scripted agent only (`src/e2e/chats.test.ts`, `src/e2e/elsewhere.test.ts`): its calls keep the address of the start. Assumed: a real `--bg` chat whose process comes up again after an update of Even Keel's own `tasks` plugin and the end of the last task on the old install keeps its tracker tools, with no `ENDPOINT_NOT_FOUND`; the old install's folder goes once the chat is archived. A live chat on the old flags, its resume through Even Keel on the new install and the pin's end at the archive passed on 2026-12-16 ([verified](../verified/packages.md)); still open: the daemon reviving the process by itself with the old flags, and the old install held while a task on it ends.

To check, on the bench hub: start a project chat and have it call `tasks_list`; raise the `tasks` plugin's version so the hub installs it, with a chain task running on the old install; let that task reach Done; have the daemon bring the chat's process up again by itself, not through a message of Even Keel's, have the chat call `tasks_list` again and look in `state/packages.json` for its `chat-…` pin.

## The sessions' browser under a service and on macOS (BTN-2207)

The `browser` package starts a headless Chromium on the session's machine (`docs/browser.md`). Its tests run on the real headless shell on Linux, and CI runs them on macOS too, from a plain process, not under a service; on Windows they pass from a terminal. Assumed: the browser starts under the Windows service (session 0) and under launchd; Chromium quits by itself when the service is killed with `Process.Kill()`, since its pipe to the service breaks, and what stays is ended by the next start through `state/browser/running/`; the page's row shows the download and clears once the engine is there; a session of each agent reads the sheets of `tab_motion` and `tab_grid` (`docs/browser/motion.md`), their text too. Seen on Linux in Docker: all four agents use the tools, and restarts leave no process ([verified](../verified/packages.md)).

To check, on the bench hub: turn `browser` on in one project, watch its row until the download is over, and have a task take a picture, a sheet of an animation and a grid of six cases; on Windows kill the service in the middle and look for processes of the headless shell left behind.

## A tab's live picture between two machines (BTN-2208)

A person's page gets the picture of a session's tab and types into it (`docs/browser/live.md`). Checked by unit tests on the real headless shell and over real HTTPS, by the scenario `elsewhere-tabs`, by a measurement of two processes on one computer and of a hub and a machine in two containers there ([verified](../verified/packages.md): the mirror answers a click later than the video, BTN-2753). Assumed: over a real network, a proxy with TLS among it, frames and input come as fast as the network lets them, and nothing on the way holds the stream back; the hub's page behind a proxy gets the frames at once too; on macOS Ctrl and Cmd combinations typed in work in the page (Chromium may want the editing `commands` named with the key there). Typing, pasting, the wheel and, in phone emulation, a finger's tap and swipe were seen in the chat's panel on one Linux computer ([verified](../verified/packages.md)); real phones are entry 506 ([the page](page.md#the-live-browser-tab-on-a-real-phone-and-a-mac-btn-2221)).

To check: with the session on a machine elsewhere, open its tab from another computer and from a phone, click, type, paste, scroll by wheel and by finger; cut the machine's network with the button held and see the state on the page, the tab back by itself and nothing dragging; the same with the hub behind a proxy; on a Mac machine, Cmd+A and Cmd+C in a field.

## The browser's consent on real sites (BTN-2209)

A risky press and a send on a foreign site wait for a person's yes, and so does opening one with `browser.askForeign` on (`docs/browser/consent.md`; off by default since BTN-2447, after a first live day of 7 cards in 15 minutes on one portal). Checked by unit tests on the real headless shell with two local sites, the card on the page's fake data, and live with all four agents on a made-up foreign site ([verified](../verified/packages.md)). Assumed: each agent's CLI waits for a call the 10 minutes the plugin's timeout gives it (OpenCode 2 held one for 10, and since BTN-2455 Claude Code, Codex and both OpenCode versions held one for 7 through the gateway, answered as an event stream; Copilot not seen: [verified](../verified/opencode.md)), and one that gives up earlier makes the same call again; a model told "Still waiting" repeats the call and one told of a refusal does not look for a way around; real sites do not send so much to their own site right after a press that harmless clicks ask too (counters of third sites are not asked about with the question off); a site whose own API is under another registered domain sends nothing that matters without a word of the list on the button; a frame of another process is told to be of the right tab; a card of a machine elsewhere comes to the hub's page and its answer back; a Claude chat whose call went to the background stays `waiting` while its card is open and is not stopped (BTN-2399, unit tests only); in the desktop app the menu "Don't ask…" of a card over the tab stands over the site and not under it, as any open popover does, and a change of the settings reaches a call under way there (BTN-2448, unit tests and fake data only); a dev server under the machine's network address or its hostname asks nothing on a real network with a VPN or Docker's interfaces beside it.

To check, on the bench hub, with a session of Claude Code and one of Codex: open the dev server by the machine's network address and press in it without a card; let a card come on a foreign site, choose "Don't ask…" for it and see the session go on, then "Ask again" and see the next card; the same in the desktop app with the chat folded, the menu over the site; turn "Opening a foreign site" on, open a foreign site and answer after 2 and after 12 minutes, the chat `waiting` all that time; allow it for the project, open it again, remove it in the settings and see it ask; turn the question off and, in a tab that is open, press harmless links and buttons on three well-known sites and count the cards; decline a send and read what the session does next; the same for a task with the chain unattended, and for a session on a machine elsewhere, once with the machine cut off while the card is open.

## A kept secret typed on real sites (BTN-2210)

A session types a kept secret by its name, only on an address a person allowed (`docs/browser/secrets.md`). Checked by unit tests on the real headless shell with two local sites and a hub played by the test, the card and the list on the page's fake data, and live by a sign-in on a made-up site ([verified](../verified/packages.md)). Assumed: the sign-in forms of real sites take a value set with the events `input` and `change` and no key pressed; a model finds the step in the description of `tab_act` and does not ask for the password in the chat; from a machine elsewhere the value comes over the hooks receiver, and nothing on the way writes it down.

To check, on the bench hub, with a test account of a real site: have a session ask for the password with `secret_request` and sign in by its name, allow the address, sign out and sign in once more without a card; take the address off in the settings and see it ask; the same on a machine elsewhere, once with the hub cut off; then look for the value in the transcript, both logs, the event log and Tally.

## A site in the way, in the running service (BTN-2705)

The tab tells a captcha from a refusal of the browser and says so in a band and in the agent's answers (`docs/browser/live.md`). Checked by unit tests, on real sites by a script over `Tab` ([verified](../verified/packages.md)) and the band on the page's fake data. Assumed: the band comes over a real site in the running service; a person passes a captcha in the video, though the browser calls itself `HeadlessChrome`; a site that refuses the sessions' browser opens in the desktop app, at least sometimes.

If wrong, the band or "Show video" leads nowhere: the captcha comes again, or the app is refused too. The own browser still opens the address.

To check, with the `browser` package on: open reddit.com in a session's tab from a computer and from a phone, pass the captcha in the video and see the band gone; open old.reddit.com and see the band, with the app offered on Windows; open the same address in the app.

## Files of the sessions' browser on real sites and devices (BTN-2211)

A session and a person give files to a page and get those it gives, and a session's HTML opens as a tab (`docs/browser/files.md`). Checked by unit tests on the real headless shell with 30 MB each way, by the scenario `elsewhere-tabs` over a real link, and the card on the page's fake data; 30 MB each way was seen in the chat's panel on one computer ([verified](../verified/packages.md)). Assumed: the upload fields of real sites, their own drop areas among them, open a chooser the browser sees; a model finds `attach` and the file of a download by the tools' descriptions; a phone's picker gives the page its file after the watch connected anew; a proxy before the hub passes a body of hundreds of megabytes without gathering or cutting it; `localhost` names with a token open under the Windows service and on macOS.

To check, on the bench hub: have a session attach a file on a foreign site and answer the card, and download one; press the site's upload button in the live picture and send a video from a phone and a file over 100 MB from a computer, cancel once; fetch a download to the phone; open a report with pictures from the panel; the same with the session on a machine elsewhere, once with its network cut in the middle of a file.

## Packages changed in a live session (BTN-2319)

A package turned on or off reaches the running sessions without a word to them (`docs/packages/gateway.md`, "A set that changes while the session lives"). Checked by unit tests, by a scenario of `src/e2e/chats.test.ts` with the scripted agent, and by probes of the CLIs on 2026-12-23: `setMcpServers` between turns and mid-turn, `list_changed` to a `--bg` session mid-turn, Codex and OpenCode with the next message. Live on 2026-12-24 ([verified](../verified/packages.md)) the switch reached Claude `--bg` sessions idle and mid-turn, Codex and OpenCode, on and off. Assumed:

- the CLI opens a `GET` stream to a server whose `initialize` answer named no session id; if not, such a server changes with the next message;
- `reloadPlugins` loads an added plugin's skills and hooks into a live SDK session and leaves the plugin's own MCP servers off, as at a start;
- Copilot keeps its prompt cache over a change when its MCP tools are `deferred` (tool search, Claude models and new GPT ones), and loses it once per change otherwise.

The menu under a chat's `+` (BTN-2320) warns of the reread by the last assumption: a Copilot chat's price line was seen only as the fold's answer on the fixtures `test/fixtures/cli/copilot/`, whose baselines hold no MCP tool, never on a real session. If wrong, the line is missing where the cache is lost, or shows where it is kept.

If wrong, the session goes without the package's tools, or sees ones that answer "turned off", until its next start; a message after a stop of the session brings the current set.

To check, on the bench hub: a Claude chat over the Agent SDK with a plugin package that has skills and a server; a Copilot chat on a paid plan, the cached tokens of the turn before and after a switch, and the price line in its `+` menu against them.

## A page opened in the sessions' browser without being told to (BTN-2398)

With the `browser` package on, the server's `instructions` and the description of `tab_open` tell a session to open pages there (`docs/browser.md`, "The package"). Checked by a unit test: the text is sent and is under the length Claude Code cuts at. Assumed: a model follows it when the user says only "open this address"; it does so also with another plugin's browser among its tools; it still fetches a text to read with its usual tools and does not open a foreign site for it, which would wait for a person's yes.

If wrong, the page opens in the system browser of the session's machine, or a card asks for a site the session only wanted to read. Tell the session to use its own browser, or write it into the project's instructions.

To check, on the bench hub: a project chat with the package on, asked to open the address of a local site with no word of a browser, on Claude, Codex, OpenCode and Copilot: the page has to come by `tab_open`. Then the same with another plugin's browser on, and a question that needs a page of public documentation read.

## The downloads of a chat, live (BTN-2479)

The download button and its list are checked on the fake data, by tests with made-up computers, and live for a tab of the desktop app and of a machine on the app's own computer ([verified](../verified/packages.md)). Assumed: a phone saves a file of both, another computer saves one in parts from an app, the list stands while the computer is off, and cancel and "Download again" act on a real site.

If wrong, a file is missing from the list or does not save: it is in the session's `.temp/downloads/` (the agent's) or on the computer of the app.

To check, on the bench: save a file of a tab of the app from a phone; the same for a tab of a machine as a mirror and as a picture; a file of some 200 MB with a cancel; then switch the machine off.

## Downloads into one folder of the desktop app (BTN-2636)

Checked live on Windows with the app from sources ([verified](../verified/packages.md)). Assumed: an installed build and the apps of Linux and macOS do the same (the system's folder dialog, "Show in folder"), a folder chosen on another disk takes the file that waited for the answer, and a file of a second project's tab lands in the same folder.

If wrong, the file is not where the app says: look in the system's Downloads and in the app's `userData/downloads/kept`.

To check: in an installed app choose a folder on another disk at the first file, then download from a tab of a second project; on Linux and macOS download, choose a folder and press the row.

## Picking a place in a session's tab of the desktop app (BTN-2571)

The picking runs in an isolated world over a CDP session of the page (`own-world.ts`). Seen in a real Chromium by the tests. Not seen: the same calls through the app's bridge to Electron (`bridge.ts`), which forwards them to the page's debugger as it does those of the watching.

To check: in an app of a build with BTN-2571, open a session's tab on a page with `const CSS = ''`, pick an element and an area. Both make a remark. If wrong, each press says the place could not be picked: open the page on the session's machine (`tab_open` with `where: machine`); the app's log says why.

## The tab lines of the desktop app and of a watching page (BTN-2573)

The `tab:` lines ([browser/live.md](../browser/live.md#the-life-of-a-tab-in-the-log)) were seen on a machine's browser, the watching with a stand-in for the page ([verified/packages.md](../verified/packages.md)). Assumed: the app's lines reach the hub's log, `shown in the app window itself` comes when its view is placed and taken away, and a tab watched from the hub's page tells its turns.

If wrong, a fault of a tab in the app is missing from the log a session reads; the app's own log still has it.

To check, on a bench with the app: open a tab there, put it in view and away, watch it from a browser, close it there, open it again, then tell its life from one `grep` of the hub's log.

## The reminder about a file only named, in the app and on Copilot (BTN-2574)

A session that only named an HTML file by its path is reminded that it can open it (`docs/browser/files.md`, "The reminder about a file only named"). Seen on Claude and Codex with the tab on the hub's own machine ([verified/packages.md](../verified/packages.md)). Assumed: the desktop app's `tab_list` shows a session's file under the address the machine gives it, so a file open there brings no reminder; Copilot continues a turn its `Stop` hook has blocked and gives the hook the last message; a machine elsewhere answers its own sessions.

If wrong, the session is told once of a file the person already sees, or is never told on Copilot or on that machine.

To check, on a bench with the app: a chat whose tabs stand in the app opens an HTML file and then answers with its path alone, and nothing follows. A chat on Copilot, and one on a machine elsewhere, asked for an HTML file and only its path: the tab opens by itself. A Claude chat whose `browser` package is then turned off in its menu (BTN-2577, seen by tests alone) names another file by its path: no reminder follows.

## Passwords of a session's tab in the desktop app (BTN-2575)

Passwords are read and covered in an isolated world over a CDP session of the page (`own-world.ts`); a frame of another site gives no session through the app's bridge and is read by the library instead. Seen in a real Chromium by the tests, the bridge's refusal by a stand-in. Not seen: the same calls through the bridge to Electron.

If wrong, a list of a tab in the app hides the value of every text field (the reading is taken for blind), or a password the page reveals is told or pictured.

To check, in an app of a build with BTN-2575: open in a session's tab a page with a password field, its "show password" button and a frame of another site with the same; type, reveal, `tab_look` and `tab_shot`. Both values are `•••` and drawn as dots, the other fields keep their values.

## A session's tab watched from a hub on a real Mac (BTN-2690)

A headless Chromium on macOS cancels the list of a `<select>` and keeps a window frame of its own around the view. Both are answered in code (`NO_MENUS` in `picker.ts`, `WatchedPage.laid` in `watch.ts`) and seen only by the browser tests on GitHub's Mac runners, Intel above all. Not seen: a person watching such a tab on their own Mac, a window of a date or colour field that stays open there. The first small context opened after a browser's start is pictured stretched there (the tests open one first, `launchEngine`): a session's first tab was seen right at 1280×800, the first `tab_grid` of a freshly started browser was not looked at.

If wrong, the live tab of a session on a Mac freezes or stays blank after a new size, or a pressed list shows nothing to pick from; the session itself goes on.

To check, with the `browser` package on in a project whose sessions run on a Mac: open in a session's tab a page with a `<select>`, a date field and a colour field; watch it from a computer and from a phone, change the panel's size, pick from each list and go to another site. The picture follows every size, each list shows and closes on its pick.
