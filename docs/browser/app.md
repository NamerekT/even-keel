# A session's tab in the desktop app

A tab of a session may stand in the person's desktop app instead of the headless browser of the session's machine (BTN-2365): the agent and the person then work in one real tab, on the person's computer, whatever machine the session runs on. The agent has the same nine tools with the same answers ([browser.md](../browser.md)). A tab the person opened there with `+` is such a tab too, from its first moment (BTN-2473), with [no debugger](#left-to-the-person) until the agent's first call of it. The view itself, whose tab it is and what a site may do are in [`desktop/tabs.md`](../desktop/tabs.md).

- [Where a tab opens](#where-a-tab-opens)
- [The way of a call](#the-way-of-a-call)
- [When the app goes away](#when-the-app-goes-away)
- [Open here](#open-here)
- [`localhost` of the machine](#localhost-of-the-machine)
- [The bridge to one tab](#the-bridge-to-one-tab)
- [Two pairs of hands](#two-pairs-of-hands)
- [Left to the person](#left-to-the-person)
- [Out of sight](#out-of-sight)
- [Seen elsewhere](#seen-elsewhere)
- [What stands where](#what-stands-where)
- [Traps](#traps)
- [Measured](#measured)

## Where a tab opens

`tab_open` has the parameter `where`: `app`, `machine`, or nothing, and then Even Keel decides (`notInApp`, `src/browser/app-call.ts`). The first line of the answer names the place and, for the machine, why.

| `where` | In the app when |
| --- | --- |
| nothing | an app is connected, its computer awake and unlocked, and either the person's last message in this chat came from it, or they are at it: its window in front, the mouse or the keyboard touched in the last 2 minutes (`HERE_MS`), the session's chat open in it |
| `app` | an app is connected, its computer awake and unlocked |
| `machine` | never |

- **Where the person wrote from** (BTN-2572, `Apps.wrote`): a page in the app sends its app's id with an answer and a chat message. It has no term: a message from a browser, a phone, a notification or a tracker forgets it. The id is checked when used, by the device that signed in and its right to the project. The hub keeps it in memory, so after a restart only "they are at it" counts.
- **A press of the person in the app** (**Open again**, a page's **Show the tab** card) opens the tab there, whoever opened it before; one that stands on the machine moves as by [Open here](#open-here). A file opened from the chat, and any press in a browser or on a phone, opens on the machine.
- **A closed tab of a file the agent opened** (BTN-2566) opens again with that file: the card carries its path from the session's folder (`ChatTab.pageFile`), and pressed in the app it stands there, as a tab of the person's. `againOf` (`web/src/pages/liveTabs.ts`) decides what a press opens; with neither an address nor a file there is no button, and the tab says to ask the session.
- **A tab the person closed from a page** frees its name at once, and the agent's next call of that name, other than a new `tab_open`, goes once to that app, which answers that the person closed it (`Apps.closed`). A name the person then opens on the machine is the machine's from there on (`Apps.reopened`, `BrowserRoad.forget`).

- **The other tools go where the tab of that name lives.** `tab_list` names the tabs of both places, and a call to a tab the machine knows nothing of asks the hub: the person may have opened it in the app a moment ago. `tab_grid` always works on the machine.
- **Two computers with the app**: the one the person wrote from, else the one whose person touched the mouse or the keyboard last, a locked one after the others (`Apps.nearest`). An app counts only if the person of its device may work in the project.
- **Presence** (`desktop/src/presence.ts`): the app tells the hub of what changes the answer, and once a minute while the person is there. The page tells the app which chats are open (`useOpenChat`). Lock and sleep come from Electron's `powerMonitor`; the lock events exist on Windows and macOS only.

## The way of a call

One whole call of a tool travels, never a single touch of the page:

- **The machine**: `BrowserRoad` (`src/browser/road.ts`) on the session's machine asks the hub by the road of the gateway (`end.mcp`, path `/browser-app/<project>`), where the hub knows the machine and its projects.
- **The hub**: `Apps` (`src/service/apps.ts`) remembers which app has the tab, by the machine, the task or chat, and the tab's name, so another session does not get it. It adds what the project allows: its sites, the question about foreign ones, the risky words, unattended mode and Even Keel's own addresses.
- **The app**: `AgentTabs` (`desktop/src/agent-tabs.ts`) runs the same `src/browser/` code beside the tab: the steps, the lists, the gate, the consents and the hiding of passwords have no second copy.

What goes along with it:

- **The app's line** (`HubLine`, `src/server-app.ts`) is held by the app's main process with the sign-in of the hub's page: one long answer down, posts up. A page loaded anew does not break it.
- **Files** go as base64 beside the call, 64 MB together (`CARRIED_LIMIT`): those of `attach` there, a page's downloads back into the session's folder. A download that ends after the answer comes with the next one. The person finds its files under the download button, from the app and from anywhere else they watch the tab ([files.md](files.md#the-downloads-of-a-chat)).
- **A consent** asked in the app joins the cards of the machines and is answered in the chat as any other. What asks and what does not comes with each call and at each change of the settings, so a call under way goes on by the new ones; the addresses that are "this machine" are those of the session's machine, sent along ([consent.md](consent.md#where-an-address-is), BTN-2448). **A secret** is asked of the hub over the app's line and only for the sessions whose calls that app has had.

## When the app goes away

- **A line broken for up to 15 s** (`BACK_MS`) loses nothing: what the hub says meanwhile waits for it.
- **Longer, or the app is closed**: the call in the middle is answered as lost. The agent is told that what the call did is not known, that it was not repeated, that the tab is gone and how to open its address on the machine.
- **A call is never sent twice**, by any part of the way.
- **A hub that is stopping lets no app in** (`Apps.close`, BTN-2853): the server still listens while the state database closes, so the line of an app that comes then ends without a `hello`, and the app tries again later. What an app's word starts and nobody awaits (`Apps.aside`) is logged when it fails, never left to end the process.
- An app that comes back later than that is told so (`hello` with `fresh`) and closes the tabs the agents opened. Those the person opened go on, and the app names them to the hub ([`tabs.md`](../desktop/tabs.md#whose-tab-it-is)); a hub from before BTN-2473 does not take them (`hello` without `keeps`), and they close too. A change of the hub's address closes all of them.

## Open here

The button **Open here** over a tab of the machine moves it into the app that shows the page. The page asks the hub (`POST /api/app/move`), the hub the machine, and the machine sends the tab by the road of the calls. It does not go as the result of the hub's command: that is written to the machine's disk, and the sign-in must not be.

- The address opens anew in the app, and the tab on the machine closes: a site that renews its sign-in at every visit would close the other copy.
- The next answer to the agent says so: the page was opened anew, the fields are empty, the old refs point at nothing. A step under way is not repeated.
- **The sign-in of that one site** comes along (`leftOf`, `bringIn`, `src/browser/left-tab.ts`): the cookies its address is sent and the local storage of its origin, only where the app has none of its own for the site. The values go into no log and into no answer. A site that binds a sign-in to a device asks to sign in again.
- There is no way back but the agent's own `tab_open` with `where: machine`. The button is not offered for a tab of a session's file, whose address ends with the tab.

## `localhost` of the machine

The dev server stands on the session's machine, so `localhost` in such a tab has to lead there, a WebSocket of its hot reload too.

- A project has one store of sign-ins for all its machines (`SiteSessions`), and a proxy in Electron is set for a whole store, not for a tab. So the proxy of the store (`LocalProxy`, `src/browser/local-proxy.ts`) tells by the request whose `localhost` it is for: the app puts the machine of the tab on each one (`MACHINE_HEADER`), and the header ends at the proxy.
- What cannot say its machine goes to the one whose tab asked that address last: HTTPS, where the proxy sees no header, and a service worker. An encrypted connection the browser keeps for one machine is closed when a tab of another asks the same address.
- **Two machines with one port have one `localhost`** for the cookies and the storage, as two sites on one computer do. Their answers are kept apart in the browser's cache (`vary`).
- The proxy listens on this computer and asks for a password only the app knows. `<-loopback>` in the bypass list is what makes Chromium give it `localhost`; with a PAC file that rule does nothing. All other sites open directly.
- From the proxy one tunnel a machine, HTTP/2 over a connection taken over by `Upgrade` (`src/browser/tunnel.ts`), goes to the hub and on to the machine ([`machines/link.md`](../machines/link.md)). The hub only joins two sockets.
- **At the machine** `serveLocal` (`local-door.ts`) opens its own loopback and nothing else; Even Keel's ports are closed there as they are to the browser on it.
- `0.0.0.0` and other names of "this computer" that Chromium does not give to the proxy are refused in the app: they would open the person's computer.

## The bridge to one tab

Playwright drives the tab through `BrowserBridge` (`src/browser/bridge.ts`), handed to `connectOverCDP` as an object: there is no port to find. The bridge answers for the browser by itself and passes on only the pages the app gave it, each through its own `webContents.debugger`. The hub's page and the tabs of other sessions do not exist for it.

## Two pairs of hands

Who drives the tab is decided as on the machine ([live.md](live.md#who-drives-the-tab)). The person's presses here are the system's own, so `AgentSide` (`desktop/src/agent-side.ts`) tells them from the agent's and reports them to the same `Drive`.

- The agent's pointer is drawn in the site while it works, and is taken out for its pictures, which the person [does not see](../desktop/tabs.md#the-agents-pictures). It has no label of the step, unlike the one on the page.
- The agent's clicks and typing leave the keyboard where the person has it, in the chat.
- A file field pressed by the person opens the system's dialog, not the card of the panel.
- What a site may use ([`tabs.md`](../desktop/tabs.md#what-a-site-may-do)) is answered once a project, for all its tabs. A `mailto:` or `tel:` link opens only on the person's own press.

## Left to the person

A sign-in with the debugger on a page meets a captcha every time (hCaptcha at Claude's sign-in), and the same page without it does not. Two kinds of tab therefore stand with the person without it (`src/browser/host-aside.ts`):

- **One the person opened with `+`**, until the agent's first call of it (BTN-2862, `BrowsersDeps.bare`, `SiteTabs.bare`). The same goes for one the page opens again by its address, after a restart of the app or a close. It begins with a blank document, as every page here, and gets its address as if the person had typed it. The agent's own tabs are born with the debugger.
- **One the agent left them** with `tab_leave`, when a page needs their sign-in or a captcha (BTN-2714): the app takes the debugger off and loads the page again, asking nobody whether to leave it. The answer tells the agent to ask the person and to make no call to the tab until they answer in the chat. There is no button for "done", no setting and no detection of sign-in pages: the agent decides.

What holds for them:

- **Only a tab of the app.** A tab of a machine answers that it cannot be left and names `where: app`; an app from before BTN-2714 gets an answer that it must be updated (`road.ts`). The captcha line of an answer is written by the host that has the tab, so an app's advice is as new as the app.
- **`tab_leave` is refused, with the reason**, while somebody watches the tab from a browser or a phone (that view is made through the debugger) and while a request of the tab waits for a consent.
- **The tab stays** under its name, at its place in the strip and among the 8. `tab_list` says whether the person opened it or it was left to them, and the 15 minutes of idleness do not close it. One the person opened is among their [20](../desktop/tabs.md#whose-tab-it-is) too.
- **The person has what a browser has**, taken from Electron, not from the library: the address, the title, back, forward, reload, their name for the tab, the file dialog, the site's `alert` and `confirm` (no `prompt`: the system has none), the question about leaving a page, **Element** and **Area**. A file they take goes to their own folder and is in the chat's list of downloads.
- **A window the site opens** (a sign-in of another provider) is born with no debugger, keeps its `window.opener` and stands beside the tab as `popup-<n>`.
- **Closed addresses stay closed.** No gate stands over the page, so `webRequest` asks what the gate would (`AsideHooks.barred`). Other sites open without a question: the person is the one who drives.
- **The next call of the tab connects the agent**: the debugger is on, the page is not loaded anew, and the windows still open become the agent's tabs with it. The answer says the person had the tab, or that they opened it.
- **Watched from elsewhere**, which takes the debugger, a tab the person only opened gets it then (`connectUntouched`). One left with `tab_leave`, also one the person had opened, answers "stands in the app" and stays without it.
- **The person closes it** as any tab, and nothing is put back on it for that. The agent's next call of the name is told that the person closed it.

## Out of sight

A hidden view is not drawn, and a picture of its page would never come. A tab nobody looks at therefore stands in a window of its own past the edge of the screen (`desktop/src/parked.ts`), one window a view. Steps, pictures and `tab_motion` work there, with the app's window minimized too.

## Seen elsewhere

In a browser or on a phone the person of that app sees the tab live and works in it, as in a tab of a machine (BTN-2435): the same markup, picture and input ([live.md](live.md)), with "stands in your app" in the foot's tip and no **Open here**.

- **Who.** Only the person whose app it is (`AccessBook.personOf`): their own sign-ins are in it. Anybody else, and anyone while the app is of an earlier version (`live=1` on its line says that it can), gets the calm state "stands in the app" with **Close the tab** and **Check again**.
- **The way.** The hub says `watch` with a channel over the app's line (`Apps.tabFor`), and the app brings the tab to that channel by `carryTabs`, the code a machine elsewhere uses, over `POST /api/app/tab`, `/api/app/tab/frame` and `/api/app/tab/file` with the sign-in of the hub's page (`desktop/src/hub-tabs.ts`). Not by the line itself: that is a queue, and a large answer in it would hold up the frames. Not by Electron's `fetch`: it shares six connections to the hub with the page.
- **The video** ([live.md](live.md#the-video), BTN-2542) is taken by a hidden page of the app's own (`capture-room.ts`), the same `CAPTURE` as in a browser of a machine. It takes a view by `getMediaSourceId`, whose id is good for one capture and ten seconds, so the page asks for one each time it begins anew. While it is taken, what we draw in the site is off. Where the capture fails, pictures go. The density is the one asked for, also above that of the computer's screen.
- **Who drives it** is decided as with two windows on one tab: whoever presses takes it from the agent, and after the silence it goes back. There is no lock for "somebody is at the computer".
- **The size** is that of who watches it only while the tab is out of sight. On view in a window of the app it keeps the size of its place there (`SiteTab.resized`), and who watches it elsewhere sees that one. The library must never set the size here: its `viewportSize()` would then differ from the view's, and `watch.ts` drops a frame of another size. It asks the app for the view's (`BrowsersDeps.sizeOf`): a picture taken of a part of the page comes as a frame of that part's size, and would stay in view in the place of the whole.
- **What opens on the computer** opens only for a press made there within the last 2.5 s (`AgentSide.byPerson`): the dialog of a file field, a `mailto:` link. After a press elsewhere the file is asked for in the panel there.
- **The files the page gave** are on the app's computer and are not offered elsewhere.
- **The marks of a chat** are kept apart by who watches (`Places`), so one who leaves takes only their own.
- **While a picture of the tab goes elsewhere** the agent's pointer and the marks are not drawn in the site; the mirror needs no pictures for most pages, and then they stay.
- **The theme** ([live.md](live.md#the-theme)). A tab of the app follows the app: its page tells the choice (`evenKeelApp.theme`, the ability `theme`) and the app sets `nativeTheme.themeSource`, for all its tabs. Only a tab out of sight takes the theme of who watches it elsewhere (`BrowsersDeps.paints`), and drops it on coming back into view; parked again, it has the app's until that viewer switches or another comes.

## What stands where

| Files | What |
| --- | --- |
| `src/browser/`: `app-call.ts`, `app-name.ts`, `road.ts`, `left-tab.ts`, `host-aside.ts`, `bridge.ts`, `local-proxy.ts`, `local-door.ts`, `tunnel.ts` | what both sides share |
| `src/service/`: `apps.ts`, `app-road.ts`; `src/server-app.ts` | the hub's side |
| `src/link/tunnel.ts` | the tunnel of a machine elsewhere |
| `src/link/tab-line.ts`, `tab-server.ts`, `tab-door.ts` | the way of a watched tab, one for a machine and an app |
| `desktop/src/`: `agent-*.ts`, `bridged-page.ts`, `capture-room.ts`, `hub-line.ts`, `hub-tabs.ts`, `hub-tunnel.ts`, `native-input.ts`, `parked.ts`, `presence.ts`, `site-sessions.ts` | the app's side |
| `web/src/desktop/agentTabs.ts`, `web/src/pages/LiveTab.tsx` | the page: which tabs stand in this app, "Open here" |

## Traps

- **A page that has loaded nothing has no process**, and a command of the debugger to it hangs for ever: every page begins with a blank document (`begin`, `agent-pages.ts`).
- **A capture of a view asks the view's own session** for `display-capture`, with the capture page as the origin: a session of a site that denies it leaves the video with "Permission denied" (`site-sessions.ts`).
- **A frame of another site must not be let go in the turn it is announced.** Electron (45.8.2) loses a `Runtime.runIfWaitingForDebugger` sent from the handler of `Target.attachedToTarget`: the frame stays empty and the page loads for ever, a captcha or an embedded sign-in with it. `bridged-page.ts` sends it a turn later; `desktop/src/site-passkeys.test.ts` has such a frame.
- **The tunnel takes any number of stream resets** (`serveLocal`). The proxy resets about a stream a request, and Node by default ends a whole HTTP/2 session past 1000 resets and 33 a second: a dev server's page of hundreds of modules stayed blank, with 502 on what was under way (BTN-2779). The end that counts is the machine's service, not the app.
- **An HTTP/2 stream may be answered once.** A dev server that broke off its connection made the machine answer twice, and the error ended the whole service: every answer in `local-door.ts` asks first whether there was one.
- **An empty last piece in a batch of writes to an HTTP/2 stream spoils the text before it.** Node (24.22 and 26.13) takes it for the end of the whole write and frees that memory before it is sent. `http.request` ends every body so, and a site on Linux answered a POST with 400; `local-proxy.ts` drops the empty pieces.
- **The app loads code the installer has to pack.** `src/browser/` brings packages of the root, which `desktop/package.json` has to name too, and its files stand in `files` of `electron-builder.yml`; `desktop/src/package.test.ts` fails on one that is missing.
- **Requests of a service worker** pass the closed addresses (`webRequest.onBeforeRequest`) but not the gate, so a site's worker is not asked about. In a tab with no debugger they come with no `webContentsId`, so only the hub's own addresses are checked there.
- **`debugger.detach` leaves the listeners of `message`**, and the next attach would hear every event twice (`AgentSide.release`).
- **`HubLine.id` is of one run of the app**: another run has none of the tabs.

## Measured

2026-12-25, Windows, one press in `tab_act`, the median of 12, the calls made at the gateway without a model: 192 ms in the browser of the session's machine, 189 ms in the app from a second machine joined to the hub, both on one computer. Almost all of it is the wait for the page to settle; a real network adds one trip from the machine through the hub to the app and back.
