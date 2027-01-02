# A session's tab live: the picture and a person's input (BTN-2208)

A person looks at a tab of a session's browser ([browser.md](../browser.md)) and clicks and types in it from the page of Even Keel, whatever machine the browser is on. They see the page's markup drawn by their own browser ([mirror.md](mirror.md)), or the page as [video](#the-video) (BTN-2480), and where the video does not work, a stream of JPEG pictures. This is the way of both and of the input, and who drives the tab; the tab on the page is in [`live-tab.md`](../web/session-panel/live-tab.md). A tab that stands in the desktop app comes to its person elsewhere the same way, the app in the place of the machine: [`app.md`](app.md#seen-elsewhere).

## Why a way of its own

The link's events and commands are numbered and kept until they are confirmed, its posts end at 8 MB. A late frame is of no use to anybody, and a click sent again after a break may order something twice. So nothing here is numbered for a repeat, kept or sent again.

## The legs

| Leg | Frames | Input |
| --- | --- | --- |
| browser → machine, `watchPage` (`src/browser/watch.ts`) | `Page.startScreencast` in a CDP session of its own, JPEG at quality 60 | `Input.*` one after another |
| machine → hub, `carryTabs` (`src/link/tab-line.ts`) over `httpsTabs` (`pinned-tabs.ts`), `TabDoor` (`tab-door.ts`, `tab-server.ts`) | one post a frame to `/link/tab/frame`, over one connection kept open; the answer asks for the next | events of the answer to the machine's `/link/tab` |
| hub → page, `TabWatches` (`src/service/tab-watches.ts`), `src/server-tab.ts`, `watchTab` | the body of `GET /api/tab/watch?session=…&tab=…`, `&as=mirror` for the mirror, `&as=video&density=…` for the video | `POST /api/tab/input` with `{watch, ack?, drawn?, shown?, key?, sound?, input?}` |

The video has a way of its own on the first two legs: [below](#the-video).


- **The hub's own machine** has no middle leg: the hub watches the tab itself.
- **A machine elsewhere** gets the service command `browser.watch(tab, channel)` over the link and opens the channel from its side, as everything on the link: with the pinned certificate, or through a proxy with TLS. The hub answers a channel only to the machine it asked, and a frame only under the `Authorization` that opened it, checked before the body is read.
- **A record** of the frames is the same on every leg (`encodeRecord`, `recordReader` in `src/browser/live.ts`): the lengths of a JSON head and of the bytes, 4 bytes each, then both. The head is `{watch, assets}` first on the page's leg (`assets` is the key of [the mirror's pictures and styles](mirror.md#pictures-styles-and-fonts)), `{n, info}` with a picture, `{n, info, video}` with a piece of the video and `{video: null}` when there is none any more, `{sound: true}` with a piece of [the sound](#the-sound), `{n, mirror}` with a batch of the mirror and `{mirror: null}` when the page cannot be mirrored, `{files}` with what the tab asks for and gave, `{page}` with what the tab is and who drives it (`PageState`), whole at every change, `{place}` with a place the person pointed at and its picture ([places.md](places.md)), `{end}` with the reason as a notice, `{}` as a pulse; from a machine to its hub also `{done}`, the end of an upload or a choice, and `{asset}` with a picture, a style or a font the hub asked for.
- **The input and its check** are in `src/browser/tab-input.ts`, the shape of the page's state in `page-shape.ts`, apart from the records: the desktop app takes them for [its own tabs](../desktop/tabs.md) and must not bring in the notices. The rest of the code imports both through `live.ts`.
- **What the viewers want** goes the other way: `cast` tells the machine whether pictures, the video, the mirror or several of them are looked at, `key` asks for a key piece of the video, and `asset` asks for one of the page's files, which comes over connections of its own, so that a large picture holds up no press.
- **A person's files** go beside the frames: `POST /api/tab/file` and `/api/tab/files` to the hub, `/link/tab/file` to a machine elsewhere, which fetches the bytes over a connection of its own once the channel told it of the file ([files.md](files.md)). They are lost with the channel, never sent again.

## One picture on the way

Each leg has one unconfirmed picture at most, and keeps only the newest of those that came meanwhile: memory does not grow, and a slow viewer sees the present, not a queue.

- The browser is confirmed at once: Chromium drops frames past a few unconfirmed ones, the last too.
- The page confirms a frame with `ack` once it has drawn it (`onFrame` resolved). The hub takes the next one from the machine when some viewer took this one, or after `FRAME_WAIT_MS` (100 ms).
- A viewer that confirms nothing for `ACK_MS` (20 s) is let go.

A batch of the mirror goes the same way with `drawn` in the place of `ack`, but none of them is left out ([mirror.md](mirror.md#the-way-of-a-page)).

## The video

BTN-2480. The browser captures its own tab and encodes it: H.264, at the density of the viewer's screen, 2 at most. A screencast would give the page's own size however dense the screen, and up to ten times the traffic.

| Part | Where |
| --- | --- |
| the hidden page that captures and encodes | `capture-page.ts`, an extension written into the profile at the start (`captureFlags`), its own page `capture.html` |
| that page's life and its captures | `Capture` (`capture.ts`): opened for the first video, closed 10 s after the last |
| the video of one watched tab | `Video` (`video.ts`), begun by `WatchedPage.filmed` (`watch.ts`) |
| how many pieces may be on the way | `Pace` (`pace.ts`) |
| the way to the hub | up to 6 posts at once, put back in order by their numbers (`TabDoor.video`) |
| the viewers | `TabWatches.video`: each has a `Pace` of its own |
| the page | `showsVideo`, `VideoScreen` (`web/src/live/videoScreen.ts`): `VideoDecoder` into a canvas |

- **The tab is chosen by its CDP target**, not by its title, which a site may change: the extension asks `chrome.debugger.getTargets` for the tab and `chrome.tabCapture` for its stream. No site sees the extension, and its page is no tab of the session: neither the agent nor the list of tabs has it.
- **Two viewers get one video**, at the higher of their densities. One who wants pictures gets them beside it.
- **The capture has no `maxFrameRate`.** Chromium takes 30 frames a second by itself (28.8 measured with the cap of 30, 28.6 without). With the cap the track also dropped a frame that came within 33 ms of the one before, and of a page that then stood still no other followed: a press that woke the video stayed on the old picture, in 6 of 10 tries with the page redrawn 10–30 ms after it, in none of 10 without the cap (Windows, headless, BTN-2869).
- **A page to its edges.** As the capture of a tab behind another one begins, Chromium lays the tab out at the window's size again, though the page keeps the size it was given; the video would be the window's, with black around it. So each capture says it has begun (`opened`), `Emulation.setVisibleSize` gives the tab its size back, and only then its frames go. On a busy machine the window's size may come later than that, so the tab is given its size once more each time the page stands still: a wrong one is mended by a new frame, a right one changes nothing.

### Several pieces on the way

A piece needs the one before it, so none can be left out once encoded. A slow way gets fewer frames instead: a frame is encoded only once there is room for it, and what the page showed meanwhile is never made.

- **`Pace`** allows 3 pieces at first and 12 at most. It gives more room while they arrive in the way's own time, the shortest of the last 60 answers, and less once they come 150 ms later than that. Such a way counts as slow for 3 s, and the page moves at the plain density meanwhile.
- **A piece is confirmed** by `shown`, the number of the last one the page has drawn, and with it all before. The hub answers the machine once some viewer took the piece, or after 1 s.
- **A key piece** is the whole page. A newcomer begins with one, and so does a viewer who fell more than 15 pieces behind or whose decoder failed (`key` of `POST /api/tab/input`). They are at least 1 s apart, one for all the viewers.
- **A weak machine**: where a piece at the full density takes over 18 ms to encode, the page moves at the plain one for 30 s. Once it stops, the last frame goes again, whole and sharp.

### A page that stands still

450 ms after the last frame the capture is turned off, and nothing is encoded. A watchman stays: a screencast of 64 pixels at quality 10, whose first frame says how the page stands and any later one that it moves. It wakes the video. A viewer's `key` gets the last frame again without waking anything.

**A person's input wakes it before the page changes**, and it stays awake for 5 s after the last one (`HAND_MS`). Woken by the change alone, a click showed after 280 ms at the plain density and 420 at the double one, instead of the 80 and 120 below.

- **A capture that is off gives black frames**, and one may come after it is on again: such a one is left out until the first that is not black.
- **What changed during the sleep may bring no frame.** No frame in 80 ms after a wake begins the capture anew, for that always gives one. The first frame may be lost on a busy machine too: that is waited for 1 s.
- **While a picture of a part is taken** ([places.md](places.md#the-picture-of-a-part-and-the-stream)) the video is held: the tab shows that part at another size.

### Pictures in its place

The JPEG stream goes on where the video cannot:

- **the viewer's browser has no `VideoDecoder` or no H.264**: a page of Even Keel opened over plain `http://` from another machine, Firefox on Android. The page then asks for pictures from the start;
- **the capture failed**: the viewers get `{video: null}` and then pictures, and the log has `browser: a tab goes as pictures, its video failed: …`. It is not tried again until the tab is opened anew;
- **a machine or a desktop app older than this**: they pass the wish by. A tab of the app is captured by the app itself ([app.md](app.md#seen-elsewhere)).

Until the first piece comes a viewer sees pictures as well, so the tab is never empty.

## The sound

BTN-2481. Off until a person turns it on, and only for a viewer who did; it goes beside the mirror, the video and the pictures alike. The page's button is there only while the tab makes sound ([`live-tab.md`](../web/session-panel/live-tab.md#the-sound)).

- **The browser** is started without Playwright's `--mute-audio`, under which a capture hears silence and no tab counts as sounding, and with `--disable-audio-output`, so the machine plays nothing. It needs no sound card (Linux, 2026-12-27).
- **Whether the tab sounds** is `PageState.audible`: the hidden page reads `audible` of `chrome.tabs` and its changes (`Capture.listen`), from the moment the tab is watched. A tab of the desktop app is not told of: its view has no such thing.
- **One stream a tab**: Chromium refuses a second capture of a tab, so the sound is taken by the capture of the picture, or by one of its own where nobody wants a picture (`Video`, `Cast.sound`). While the sound is on, a still page does not put the capture to sleep: a wake with no new frame begins it anew, which would break the sound off.
- **The pieces** are Opus at 64 kbit/s, 3 packets of 20 ms each, every packet after its length of 2 bytes (`soundPackets`). Silence longer than 0.5 s is not sent: a sounding tone cost 5.9 KB/s.
- **The way** has no confirmations, for late sound is noise. A machine sends the pieces over a connection of their own, so that no frame holds them up, and drops new ones once 10 wait; the hub drops them for a page with more than 256 KB not yet taken.
- **The page** plays them by `SoundPlayer` (`web/src/live/soundPlayer.ts`): `AudioDecoder` into an `AudioContext`, made by the press, 80 ms ahead; sound more than 0.6 s behind begins anew. No `AudioDecoder` (a page over plain `http://` from another machine) — no button.

## No viewer, no stream

- A tab is watched once however many pages look at it (`WatchedTab.key`): two viewers are one stream from the machine. The last one to leave ends the screencast.
- A hidden browser tab is no viewer: `watchTab` closes its stream and opens it again when the page shows.
- A watched tab does not close for idleness.

## Input

- The points are the page's own CSS pixels. `pagePoint(info, box, clientX, clientY)` makes them of a click on the picture: every frame carries the size of the page's visible part and its zoom, so neither the panel's size nor the screen's DPI matters.
- The order is kept: one post at a time. What waits is merged only where nothing is lost: a move replaces the move right before it, a wheel turn is added to the one before at the same place.
- **After a break the waiting input is dropped**, and the hub, the machine and the browser each let go of the held button, key and finger on their own (`Held`), so a page does not drag for good.
- `size` sets the size of the page and stays after the person left, for the session too. `watchTab` sends the last one, and the last `marks`, again after it connected anew. The screencast is started anew after each: Chromium may send no frame of a new size ([places.md](places.md#the-picture-of-a-part-and-the-stream)).
- **The view is given the size too** (`Emulation.setVisibleSize`, BTN-2690) before a stream begins: a headless Chromium on macOS has a window frame 87 px high that Playwright does not count, so after `setViewportSize`, or in a tab that has gone nowhere yet, the view is that much short and every frame would be dropped for its size. There the window is made that much higher first (`Browser.setWindowBounds`): its own late resize would otherwise take the view's size back. A window takes no width below 500 px, so a narrower page gets the view alone. The view keeps the size over navigations and pictures.
- **A refused start of the stream is asked again**, for a second: while a navigation swaps the page there is nothing to attach to (`Not attached to an active page`). A tab opened again for a person is watched while it still loads, and on macOS the sizing before the start made it land there about every other time.
- A text longer than `MAX_TEXT` goes in pieces.

## Who drives the tab

BTN-2221: `Drive` (`src/browser/drive.ts`), `Person` (`person.ts`), `watchState` (`page-state.ts`).

- **A press, a key, a wheel or a finger takes the tab**; a mouse that only moves, a new size, a name and pointing at a place do not, but going to a marked place does (`takesOver`). It goes back after 2.5 s of quiet (`QUIET_MS`), never while a button or a key is held.
- **The agent's step waits** for it to come back and then goes on; it is neither refused nor pressed over the person. Its own clocks stand still meanwhile. The wait has the ceiling of a wait for a consent ([consent.md](consent.md)): past it the call answers that the person still works in the tab, and to call again.
- **The next answer tells the agent what the person did**, once: "the person in this tab meanwhile: pressed "Name"; typed in "Name"; pasted in "Name"", an address they wrote and the page's new size too (`Did`, `did.ts`: the same thing in a row is counted, the newest 12 are named). What was typed is never told, only where; a password's value stays hidden as anywhere, one in the name of a pressed element too.
- **The agent's cursor** is told with each step: the point, the step and the element's name. It goes there for `glideMs` before the press, only while somebody watches. The page of Even Keel draws it, so it is never in the agent's own pictures.
- **A person needs no consent**, neither for a press nor for the address they write. An address of Even Keel itself, of a cloud's metadata and of a file is closed to them too, and a failure to open is `PageState.failed`.
- **Their own tabs**: `POST /api/tab/open {session, tab?, url?}` opens a new tab, or one that was closed under its name; `POST /api/tab/close {session, tab}` closes one, and one that is gone already is no failure; `POST /api/tab/engine {session}` has the machine download the browser. An agent that calls a tab the person closed hears that it was them. The close of a tab on a machine that does not answer is not refused: the link keeps the command, over a restart of the hub too, and the machine takes it at its next connection (BTN-2623, `MachineNetwork.closeTab`).

## The tabs a page opens

BTN-2390. A link with `target=_blank` and `window.open` both make a tab `popup-N` of the same session (`page.on('popup')`, `host-tab.ts`). That event comes only once the new address answers, so the gate hears of the page from the browser itself (`Target.targetCreated`, `GateTab.opening`) and the agent's step waits for the tab, up to 10 s; one that has not come by then is told of as on its way (BTN-2411).

- **`PageState.tabs`** is every open tab of the session, told with the state of whichever of them is watched and again at each change (`OwnerTabs`, `owner-tabs.ts`). An `id` is a tab's own, while a name is given again once its tab is closed.
- **`opener`** says whose doing it was: `person` within the time a page's act counts as theirs (`persons`, `gate.ts`), otherwise `agent`, a page that did it by itself too; `null` for a tab no page opened.
- **Past the limit** (`TABS_EACH`, 8 a session) the new tab is closed at once. The agent hears it in its answer, the person as `PageState.failed` with `browser.popupFull`, on the tab whose page tried. It goes with the person's next act there or once a tab is closed, not with the key or the button let go.

## The theme

BTN-2441. A site answers `prefers-color-scheme` with the theme of the Even Keel page its tab is watched on, the system's resolved one when the choice there is the system's. The page says it as it connects (`?theme=dark|light`) and at each switch (`theme` of `POST /api/tab/input`); it goes on in `Cast.dark`, so a machine or an app older than this passes it by. `Browsers` sets it with `emulateMedia`, without a reload, and what was typed stays.

- **Of two viewers** the one who came or switched last wins; one who leaves changes nothing (`TabWatches`), or the site would blink between the two.
- **A tab nobody watches** takes the project's last theme: a new one, a popup, the agent's. The file `theme` in the profile keeps it over a restart; before the first viewer the site is light. So the agent's `tab_shot` is in that theme too, and `tab_grid` with `theme` shows either.
- A site with no dark theme stays as it is: no colour is inverted.

## Who may look

`tabPlace` (`src/service/tab-place.ts`) answers before the first frame, by the rule of the session's chat: the session is one Even Keel started, of a task not closed or of a project chat; otherwise `answer.closed` or `browser.noSession`. A task of a machine off the link is not asked there whether it is closed (`offLink`, `closedNow` in `machine-link.ts`): only what the hub knows counts, so the page gets `browser.machineOffline` at once. A reply from the chat or the tracker is refused with `answer.machineOffline`, since its delivery would hold the chain's queue until the machine is back; a tracker reply is tried again. The request itself passes the page's guard. The input is taken only from the device that opened the watch. A device signed out loses its stream with its events (`EventHub.alongside`).

A machine of another API version never joins the link, so its tab is refused at once with `browser.machineOld`; one that is away, with `browser.machineOffline`; one that does not open the channel in 10 s, with `browser.noPicture`. A machine that cannot show the tab says why over the channel, before it closes it.

## An open list, a calendar, a palette

BTN-2316: `Picker` (`src/browser/picker.ts`), `openField`, `OFFERS` and `PICK` (`person-page.ts`). Chromium draws the list of a `<select>` and the window of a date, time or colour field outside the page, so the screencast has none of them. The tab on the page draws its own from `PageState.picker`: the field's type, name, box, value and limits, and a list's options.

- **The press is not intercepted.** Chromium says of such a field that it is `:open` (a `<select>` on macOS aside, below), however it was opened, by a key too. After a person's input the machine looks for one in every frame, those of other sites too, 40, 120 and 300 ms later, and every 300 ms while it is open: it closes by itself, and the page may change it.
- **The answer** is the input `{kind: 'pick', id, value}`, `null` for nothing picked. The machine first closes Chromium's window, then sets the value and fires `input` and `change`; the other way round the close would put back the option the arrows stood on.
- **A list is closed without a key** (`CLOSE_LIST`, BTN-2321). On macOS it is a menu of the system: Escape reaches the page, which may close its own dialog on it, and the list stays `:open`, so the next read brings it back and the agent waits out `LIST_MS`. The `<select>` loses its layout box for a moment inside one task instead: Chromium closes either kind of list on that, and the page gets no event and keeps the focus. A date, time or colour window takes Escape, which the page does not get.
- **The tab stays the person's** while it is open, for `LIST_MS` (60 s) at most: they may have left it so.
- **The suggestions of a field with a `<datalist>`** (BTN-2317) are the exception: such a field is never `:open`, so whether they show goes by the person's inputs (`Picker.heard`). A left press or a tap in the field, typing, a paste, Backspace, Delete and the up and down arrows ask for them; Escape, Enter, Tab, another mouse button and a press outside the field send them away. `OFFERS` filters them itself: every typed word is in the value or in the label beside it, 500 at most, and none once the only one left is what the field holds. An empty list is read a few times more, for a page that fetches its suggestions as the person types. A suggestion's `value` in the `pick` is its text, not its index. Offered in text, search, address, phone, e-mail and number fields; not in an e-mail field with `multiple`, where a pick would replace all the addresses, nor in one that is read-only or disabled.
- **A `<select>` of a headless Chromium on macOS** (BTN-2690) goes the same way: its menu is the system's, such a window shows none, and Chromium cancels the list at once, so the field is `:open` for a moment or never (`NO_MENUS`). The person's press or key in a focused list that drops down asks for it; a list of several rows stands in the page. The calendar and the palette open as elsewhere.
- **The agent is told** `chose in "Colour"`, never the value.

## A site in the way

BTN-2705: `WallWatch` (`src/browser/wall.ts`) tells a captcha from a site that refuses the browser as a robot's, by the tab's main document and the frames on it. The signs are one list, `SIGNS`: a new site is a line there, and a block nobody knows stays unsaid. A captcha is not passed by Even Keel and the browser is not disguised (it calls itself `HeadlessChrome`, BTN-2206): a person passes it.

- **`captcha`**: the main document came with `cf-mitigated: challenge` (Cloudflare's own header of its challenge page), or a frame of reCAPTCHA, hCaptcha, Turnstile, Arkose or DataDome is on view and at least 140×55. Not one with `size=invisible`, and not one hidden, see-through or moved far above the page, where a widget waits for its turn. Further down the page counts.
- **`blocked`**: the main document answered 403 or 429 **and** its text is a known block page. The status alone is no sign: a page without rights answers 403 too.
- **When it looks**: at each answer of the agent's tools and, while the tab is watched, every second with the rest of the state, since a captcha may come by the page's own script. A look has 500 ms; a page that does not answer is said to have no wall.
- **The agent** reads one line in the answers of `tab_open`, `tab_look`, `tab_act`, `tab_shot`, `tab_motion` and `tab_grid` (`WALLED` in `tab.ts`), or it looks for the fault in its own code. The advice on a captcha goes by where the tab stands (BTN-2806, `Tab.stands`): in the app, leave the person the tab with `tab_leave` ([app](app.md#left-to-the-person)); on a machine, open it with `where: app` and leave it there, or do without the page.
- **The person** gets `PageState.wall` and a band over the page (`WallBand.tsx`), over the mirror and the video alike, except a captcha of a tab in the desktop app: there it has a band only over a mirror.
- **No captcha is promised to pass in the video** (BTN-2803): Cloudflare's check looped there and reCAPTCHA's demo went on past five rounds (2027-01-01), while the app passed both. The cause is not known; the machine's browser is headless and says so. So "Show video", offered over a mirror, is never the main button.
- **The ways out of the band**, the main one first: **Open here** where the person sits in the app and the tab can move there; **Get the app** on Windows outside it; else the own browser, where the address opens from the person's device. The app may open what is refused here, nothing is promised: a block may be by the IP address.
- The close button hides the band for that site while the page of Even Keel is open. Behind a wall the line about an inexact mirror is not shown.
- **"Get the app"** leads to the guide's page of the app on the docs site, until the site has a download of its own.

## The page's module

`watchTab({session, tab, onFrame, onMirror, onSound, onFiles, onPage, onPlace, onState, dark})` gives `{input, give, theme, sound, retry, close}`; `sound(on)` stays on through a new connection; with `onMirror` it asks for the mirror, and `onFrame` then gets only the frames with a part that no markup shows; `onPlace` gets the place of any viewer's `point`, known by its id; `give(ask, files)` answers a choice of files that `onFiles` told of and throws the notice to show. The states: `opening`, `live`, `lost` (it connects again by itself, after 0.5 s to 10 s), `hidden`, `over` with the notice to show, from where only `retry` goes on.

A browser holds six connections to one host over HTTP/1.1: a page has its events open, and each watched tab holds one more and takes up to two for a moment. Several windows with tabs may reach the limit, and then the whole page waits; a panel should watch one tab at a time.

## The life of a tab in the log

Every tab is told in `logs/even-keel.log`, a line an event (BTN-2573, `tab-log.ts`): `tab: <project id> <task key or chat id> <tab>: <event>`. It is always written: a fault here does not repeat to order. One tab's life, with the starts and ends of its browser:

```
grep -E "tab: <project> <task> <tab>:|browser: <project>:" logs/even-keel.log
```

| Event | Written by |
| --- | --- |
| `opened on the machine` or `in the app`, `by the session`, `the person` or `the page`, with the address; `again`, `moved from the machine` | the browser that has the tab (`host-open.ts`, `host-tab.ts`) |
| `not in the app: <why>`, with what was asked and what the hub knew of the person that second | the hub (`apps.ts`); `the hub does not answer` by the machine |
| `watched as mirror`, `video` or `pictures`, `shown as …, was …: <why>`, `no longer watched`, the mirror's differences and redraws | whoever serves the picture (`watch.ts`) |
| `shown in the app window itself`, `no longer on view in the app window` | the app |
| `closed by …`, `closed: <why>`, `closed here: moved to the desktop app` | the browser that has the tab; `the desktop app is gone` by the hub |
| `call <tool> where=…, <ms>: ok` or `failed: <first line of the refusal>` | the session's machine (`road.ts`) |
| `asks: <kind> on <site>`, `… answered: …` | the browser that waits for the yes |

- **Where the lines are.** A machine elsewhere writes its tabs and calls into its own log, the hub writes why a tab is not in the app. The desktop app writes into its own log and sends each line to the hub (`log` of `AppUp`; a hub says `logs` in its `hello`): the person's computer is out of a session's sight.
- **Nothing private.** No page content, nothing typed, no scrolls, moves or frames. An address keeps its site and path, never `?…`, `#…` or a user in it; a session's file is told without the token of its host; the values of password fields are hidden as in the mirror (`hidden.scrub`).

## Measured

The picture beside the mirror: [mirror.md](mirror.md#measured). The picture alone, 2026-12-22, Windows, Node.js 26, the real headless shell, a page of 1280×800, the client `watchTab` in Node.js. From the click to the frame that shows it at the client, 60 clicks; the drawing on a screen is not in it.

| Way | Click to frame, median | 95 % | Moving page | Traffic of it |
| --- | --- | --- | --- | --- |
| the hub's own machine | 10.4 ms | 13.6 ms | 60 frames/s | 25 Mbit/s |
| a link of two processes, HTTPS on loopback | 10.6 ms | 12.2 ms | 60 frames/s | 25 Mbit/s |

The moving page is a heavy case, a canvas redrawn 60 times a second with frames of 54 KB; a still page sends nothing but a pulse each 20 s. With a second viewer the machine sent 28 Mbit/s, not 50. A slower network gets fewer frames, not a delay.

The video beside the pictures, 2026-12-26, Linux, i5-3470 with a chain working beside it, the whole Chromium, a page of text at 1280×800 that scrolls by itself. At the machine: neither the way to the viewer nor its drawing is in it. The cores are of all the browser's processes.

| | Frames/s | Cores | Traffic | Click to frame, median: page at rest / in use |
| --- | --- | --- | --- | --- |
| JPEG | 26 | 1.37 | 21.4 Mbit/s | 72 / 83 ms |
| video, density 1 | 26 | 1.34 | 0.2 Mbit/s | 80 / 69 ms |
| video, density 2 | 29 | 1.43 | 0.2 Mbit/s | 123 / 123 ms |
| a still page, either | 0 | 0.05 | 0 | |

With the headless shell the same JPEG went at 55 frames/s on this computer: the whole Chromium draws half as many here.
