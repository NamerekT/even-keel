# The app's tabs

In the desktop app a tab in the chat's side panel is a real browser view and not a picture of one (BTN-2364): the site gets the mouse and the keyboard of the computer, and its lists, calendars and file choices are the system's, all but [the suggestions of a field](#a-fields-suggestions). The tab as the page shows it is in [`live-tab.md`](../web/session-panel/live-tab.md#a-tab-of-the-desktop-app), the app around it in [`desktop.md`](../desktop.md).

- [Whose tab it is](#whose-tab-it-is)
- [The parts](#the-parts)
- [Over the tab and under it](#over-the-tab-and-under-it)
- [The mouse and the keyboard](#the-mouse-and-the-keyboard)
- [A field's suggestions](#a-fields-suggestions)
- [The marks](#the-marks)
- [The agent's pictures](#the-agents-pictures)
- [What a site may do](#what-a-site-may-do)
- [The person's downloads](#the-persons-downloads)
- [Traps](#traps)
- [Seeing it](#seeing-it)

## Whose tab it is

Every tab is one of a session (BTN-2473): the agent of its chat sees it in `tab_list` and drives it with the same tools, and the agent of another chat does not. How the agent works in it is in [`browser/app.md`](../browser/app.md), and how it leaves a tab to the person with no debugger, for a sign-in, in [Left to the person](../browser/app.md#left-to-the-person).

- **The `+` of the panel** opens a tab in the app when the page finds the ability `agentTabs`; in an older app and in a browser it opens on the session's machine. The page asks the hub (`POST /api/tab/open` with `app`), the hub the machine, and the machine the app, by the road of "Open here" (`BrowserRoad.openFor`). So the tab has the session's name from its first moment, and nothing is handed over later. It has no debugger until the agent's first call of it (BTN-2862), so its sites see an ordinary browser. With the `browser` package off it works the same: the agent then has no tools for it.
- **What the person opened lasts** (`Tab.lasts`), with the windows its site opens. It is not closed for being idle. When the hub starts anew, the app keeps such tabs and names them to it (`AppUp` `tabs`); the hub checks that the project and the machine are the app's to use (`Apps.kept`). The agent's own tabs end there.
- **After a restart of the app** the tab opens by itself at the address the page remembers (`ChatTab.app`, `ChatTab.url`), under the same name. A tab the strip keeps from an app before BTN-2473 (`app:…`) gets a name of the session the same way.
- **The page finds a tab by its id** (`agentTabId`). A page loaded anew, by a new build of the hub too, asks to `open` it, and the app tells the state of the tab it has: the site is not loaded again and keeps its scroll. A page alone never makes a tab.
- **Limits**: 8 tabs a chat, as in a browser, and 20 of the person's in the whole app. Past that the longest hidden one is closed (`toForget`), and its next showing opens it by its last address. Out of sight a tab lives on: behind another one, in a closed panel or a closed chat.
- **Another hub** in the app's settings closes them all.

## The parts

| File (`desktop/src/`) | What |
| --- | --- |
| `site-tabs.ts` | `SiteTabs`: every tab, popups, the pages' IPC |
| `site-sessions.ts` | `SiteSessions`: the stores of sign-ins of the projects, the closed addresses, signing out |
| `old-stores.ts` | brings the sign-ins of earlier versions into the project's one store |
| `site-tab.ts` | `SiteTab`: one site in a view, its state told as a watched tab of a session is, its places and pictures |
| `stage.ts` | `Stage`: the hub's page and the tab on view in one window, which of them is on top, the mouse and the focus between them |
| `site-permissions.ts` | `SitePermissions`: what the person let each site use, in `site-permissions.json` of the app's `userData`, and the queue of the questions |
| `site.cts` | the preload of every page and frame of a site: the answers about passkeys |
| `mark-layer.ts` | what draws the marks inside the site |
| `still.ts`, `still-view.ts` | what the person sees of a tab while [the agent's picture](#the-agents-pictures) is taken; the Electron view that shows it |
| `list-layer.ts` | what draws [the suggestions of a field](#a-fields-suggestions) inside the site |
| `downloads.ts`, `downloads-here.ts` | [the person's downloads](#the-persons-downloads) |
| `tab-rules.ts` | the rules that need no Electron, with their tests |
| `agent-*.ts`, `parked.ts`, `presence.ts` and others | the sessions' tabs: [`browser/app.md`](../browser/app.md#what-stands-where) |

| File (`web/src/`) | What |
| --- | --- |
| `desktop/tabs.ts` | whether the app has tabs, `watchAppTab` in the place of `watchTab` |
| `desktop/usePlacedTab.ts` | tells the app where the tab stands and what covers it, cuts the hole |
| `desktop/cover.ts` | what of the page stands over the tab |
| `pages/NativePicture.tsx` | the tab's place, in the stead of `LivePicture` |

The app takes `src/browser/` for the inputs, the closed addresses, the hidden passwords and the places, so that a tab behaves the same on both sides. It brings the browser's code whole, with the packages it needs (`files` in `electron-builder.yml`). `bridge.d.ts` alone may import neither `live.ts` nor `src/notice/`, for the page is checked without Node's types: hence `tab-input.ts` and `page-shape.ts` apart from `live.ts`, and `app-name.ts` apart from `app-call.ts`.

## Over the tab and under it

A view of Electron lies over the whole page or under the whole page, never between its layers. So there are two orders, and the page says which one it needs:

1. **Nothing of ours over the tab** (`cover: null`): the site is on top and has the mouse and the keyboard itself.
2. **Something of ours over it**: the page goes on top, and the site is seen through a hole in the page. The page's background and every layer between are transparent or cut there (`--app-tab-hole`, a `clip-path`).

- **Nobody announces a menu.** `usePlacedTab` finds what stands over the tab by what it is to the browser: an open popover, an open dialog, the few parts of the chat's window with no layer of their own (`PARTS`). A new menu needs nothing for it; a new thing that is neither a popover nor a dialog goes into `PARTS`. The slid-out [unlocked list](../web/rail.md#the-lock) and its strip at the edge are neither: `railOver` adds them, but only for a tab that lies in the page itself, since a chat's window lies over the list.
- **When it looks.** At a change of the page's tree, at the start of a transition, an animation or a scroll, at a new size, and then at every frame for 400 ms after the last thing that moved. In a page at rest it does nothing.
- **The place** goes to the app in the page's CSS pixels; the app adds its strip and the zoom and rounds each edge by itself (`scaled`). While the panel opens or closes, the part of the tab outside it is cut off.

## The mouse and the keyboard

- **With the page on top** a tip and the small chat keep only their own boxes, and the rest of the hole is the site's: the app passes the events there (`MouseRoute`). Under a menu or a dialog all of it is the page's, so a press beside a menu closes it and does not reach the site. A press keeps who got it until the last button is let go.
- **The wheel** over the hole is caught by the page and sent as an input: Electron gives no wheel to intercept.
- **Keys** are all the site's but the ones of `siteKeys`: Shift+Escape back to the panel, reload, back and forward, the developer tools, and the two keys of pointing at a place (BTN-2701). The page tells those by `AppTabs.keys` when the app has the ability `tabKeys`, since a person can change them; a press gives the keyboard back to the page, so that Escape ends the mode, and comes to it as the news `pick`. An app without the ability gives them to the site. The app's menu shortcuts are off in a site, except on a Mac, where copy and paste are among them.
- **The focus** goes to the site with a press and after a typed address, and comes back to who had it with the window.
- **A key or a button held when the site loses the keyboard** (Alt of an Alt+Tab, Win of the Start menu) is let go by the app (BTN-2648): its end comes elsewhere, and with the focus emulation the agent needs the site hears no `blur` either. `AgentSide.blurred` sends `keyUp` and `mouseReleased` through the debugger for what the person here holds (`releaseOf`); Electron does not count them as the person's, and an Alt ended so does not open the window's menu.

## A field's suggestions

The list of a field with a `<datalist>` is the one thing of a site the app draws itself (BTN-2634). Electron puts its own at the field's place in the site but into the window that owns the site, and adds where the site stands only for a `<webview>` (`electron_autofill_driver.cc`): in a view it came out as far from the field as the tab is from the window's corner. `<select>`, a date and a color are Chromium's own and stand right.

- **Electron's list is silenced by taking the owner window away** (`contents._setOwnerWindow(null)`, not in Electron's types): with no owner it draws nothing. `list-layer.ts`, a preload of every frame written to `userData/site-list.cjs`, says `site:list` when such a field gets the focus or a key, and again when it is left. `SiteTab` takes the window away and gives it back, at a press and at a navigation too: a frame removed with its field says nothing.
- **Without an owner the site gets no full screen and no system dialog**, so nothing may keep it away longer than the field has the focus.
- **The list** follows the watched tab's rules (`OFFERS`, `PICK` of `src/browser/person-page.ts`). It is a popover in a closed shadow tree, put inside the field's own dialog or popover: outside a modal dialog it would take no press. Its mouse and keys are taken on the window at capture, so the site hears only the `input` and `change` of a choice.
- **At the agent's turn** no list opens, and an open one closes (`AgentSide`'s `handedOver`): it would cover what the agent presses next.
- **Where it falls short**: a list in a small frame is cut by the frame's edges; a field inside a closed shadow tree and `email multiple` keep Electron's list, out of place.

## The marks

"Element" and "Area" work as in a browser: while a mode is on, the page is on top and takes every press. The frames and the numbers are drawn by the app inside the site (`drawLayer`), so they move with its scroll without a delay, and lie in a closed shadow tree of a popover, which stands over the site's own dialogs. Our code runs in a world of its own (77): the site finds nothing but an empty `div`, and only while there is a mark. A press on a number is taken before the site hears of it. A layer that fails says so once in the tab's log. For the picture of a place the layer is hidden and the passwords become dots.

The picture of a place in a tab on view is taken by the app from the view itself (`Tab.grabs`, `SiteTab.grab`), not through the library (BTN-2643): for its time Chromium shrinks a view to the `clip` of a library's picture, and the person sees the dark window around that piece for tens of milliseconds. A tab parked or off view is pictured as a browser's.

## The agent's pictures

`tab_shot` and `tab_motion` go through the library, which shrinks the view to what it pictures, or draws the page from its top for a picture of the whole of it. The person sees none of that (BTN-2655): for the time of each `Page.captureScreenshot` of a tab on view the app lays a still over it, the picture the view had just before (`Stage.hold`, `still.ts`). The still is a view of its own, for Electron draws an `ImageView` under every web view.

- **It lies right over its tab**, under the hub's page when that one is on top, and goes away once the site has drawn itself again. Pictures that follow each other, as the frames of `tab_motion`, keep one still.
- **It is cleared before it is taken away**: added again, a view shows its last frame until it draws the next one, and the person would see an old picture of the site.
- **Empty, it draws nothing** (BTN-2662): its `<img>` is shown only with a decoded picture in it. Chromium frames one that is still loading, and one whose `src` was taken off it draws with a broken image's icon; on a dark site both are plain to see.
- **The picture is handed over lossless**, a PNG. A JPEG moves saturated colours by a shade and takes the coloured edges off the letters, and the whole tab turns a little grey. A large tab full of photos costs the app's main process about 0.15 s a picture.
- **The site is not told**: its `visibilityState` stays `visible`, and it is pictured under the still as in the open. The person's press in those 100 ms or so meets the still and is lost.

## What a site may do

- **Sign-ins** are kept on the disk, one store for each project (`persist:site-<GUID>`), whoever opened the tab and whatever machine its session is on, apart from the hub's page and from the person's browser. Before BTN-2473 the agents' tabs had a store for each machine (`…--<hash>`). The first use of the project brings their cookies and local storage over, only for the sites with no cookie here yet, and an old store is deleted at the start after that (`old-stores.ts`). **Site data…** clears one site or all but the kept ones, which ends its sign-ins ([sign-ins.md](../browser/sign-ins.md)): the tabs of the sites are taken to an empty page first, or they would write their data back, and then opened anew without a way back.
- **Closed addresses** are the ones of a session's browser (`Addresses`): Even Keel itself, a cloud's metadata, files. They are refused for every request of a site, not only for the address typed.
- **Permissions without a question** (`siteMayUse`): full screen, the pointer lock and writing to the clipboard. Notifications, a picture of the screen and all the rest are refused, without a question too.
- **Camera, microphone and location** are asked about in a dialog of the app (BTN-2416); Enter and Escape both deny. The answer, a refusal too, is kept for the site in its project until it is changed or **Clear all** runs with no site kept.
  - The site's right-button menu changes or forgets one answer (`accessOf`, BTN-2422). It shows only what has an answer, for the tab's site and the sites inside it (`SitePermissions.answered`). The next request gets the new answer without a reload, but a stream already running goes on after "Deny" until the page is reloaded. A site that takes the right button for itself hides the menu.
  - Only what has no answer yet is asked: a site with the microphone allowed that wants both is asked about the camera alone. When one of the two is denied already, the request is refused without a question.
  - A site inside another site has an answer of its own (`siteKey`), and the question names both.
  - The question waits until the person sees the tab: not for one behind another tab or in a window in the tray. If the tab closes or goes to another site meanwhile, the site is refused and nothing is kept. Questions come one at a time.
- **A popup** is a tab beside its site, one of the chat's 8, and keeps `window.opener`: sign-ins in a window need it. One that closes itself leaves the strip.
- **Links of other programs**: only `mailto:` and `tel:` are handed to the system.
- **Downloads.** Every one is taken by the browser's code, the person's too, with no system dialog, and shows under the download button ([files.md](../browser/files.md#the-downloads-of-a-chat)). The last to do something in the page decides whose it is (`AgentSide.last`): the agent's goes to the session's `.temp/downloads/`, the person's goes to [their folder](#the-persons-downloads).
- **`alert`, `confirm` and `beforeunload`** ask the person in a dialog of the app when it was their press (`AgentSide.byPerson`), and the agent's next answer says what they chose. At the agent's step nobody is asked, as on its machine. A `prompt` gets no answer from either: the system has no dialog for a text.
- **The user agent** a site sees is the whole app's (`appAgent`): Chromium's with `EvenKeel/<version>` at the end and without `Electron/…`, in a person's tab and a session's alike. Electron's mark is dropped because some sign-ins refuse it. The app's own name stays: Google refuses "Continue with Google" to a browser that passes for bare Chrome ([its rule](https://developers.googleblog.com/en/guidance-to-developers-affected-by-our-effort-to-block-less-secure-browsers-and-applications/); [measured](../verified/platforms.md), BTN-2651). A browser already signed in to Google directly hides the refusal, so try it on a clean profile. A site that refuses `EvenKeel` itself gets the bare name for itself alone; none is known.
- **Passkeys** (BTN-2446): the site's button opens the system's window, and the person confirms, in a session's tab too. By default (BTN-2710) the app changes nothing, and a sign-in page may open that window by itself. The setting "Block the passkey pop-up window" (`holdPasskeys` of `app.json`, the ability `passkeys`) registers `site.cts` in every store of sites, and takes it out when turned off; an open page goes by it after a reload. With it on, the quiet request at load (`mediation: 'conditional'`), which in Chrome only hints at a passkey in the login field, is answered as not there (`isConditionalMediationAvailable`, `conditionalGet`), and one asked all the same waits until the site aborts it. Electron says it can and opens the window by itself instead, and the button then fails. The answers are changed by the preload `site.cts`, the only code of ours in the site's own world.

## The person's downloads

What the person downloads in the app lies in one folder of this computer (BTN-2636): `PersonDownloads` (`desktop/src/downloads.ts`, no Electron), wired by `DownloadsHere` (`downloads-here.ts`).

- **Two ways in.** A file of a tab is copied there by the browser's code (`FileDeps.own`). A link of the hub's page (a row of the list, a file of the feed, any of our download buttons) has no handler of the site sessions: the `will-download` of `defaultSession` saves it with no dialog, only for the hub's origin and its main view. A sign-in window of another site and "Save image" of the right-button menu (`savePicture`) still ask where to.
- **The folder** is `downloadsFolder` of `app.json`, `null` — the system's Downloads; a gone one gives the system's (`missing`, said in words). A taken name gets a number (`freeName`), nothing is written over, and nothing here deletes a file of the folder.
- **The first time** (`downloadsAsked`) the file goes to the system's Downloads at once and the question stands in the list of downloads, or in the toast for a file of the page. Choosing another folder moves the files that waited: a copy and a removal, so another disk works; one that could not be moved stays, and the app says so. Closing the question, the window of all files or the toast keeps the folder.
- **The page** hears the state and the news (`AppDownloads`, the ability `downloads`): `here` is what a press of a row shows in its folder, the rest saves to the device as in a browser. The settings' field and the toasts are drawn only in an app with that ability (`web/src/desktop/downloads.ts`, `DownloadToast`, `DownloadsFolderField`); a new app with an older page saves with no question. A phone or a browser watching an app's tab downloads in it onto the app's computer.
- **Dragging a file out** (BTN-2798, the ability `fileDrag`). For a row of `here` the page cancels its own drag and calls `AppDownloads.drag(id)`; `DownloadsHere` finds the path in its records (`PersonDownloads.fileOf`: the page never names a path) and starts `webContents.startDrag` with the system's icon of the file. The page, a site in a tab and a folder then take it as any file of the computer. The system's drag has no end the page hears of, so the list comes back on the first move of the pointer with no button down.

## Traps

- **An effect that returns a value breaks the page.** What `look` answers must not become an effect's cleanup: the page went blank after a remark, with the site still in its place.
- **Chromium cuts no hole in a `::backdrop` with a `backdrop-filter`**, so the blur behind the chat's window is off while such a tab is on view.
- **A new part of the panel around the tab needs a background of its own**: the panel is transparent while such a tab is on view, and the page under the chat shows through the part. Add it to the list at `[data-app-tab]` in `liveTab.css`.
- **Adding a view again draws it anew** for a frame, so `Stage` touches only the view that changes its place.
- **With `disableDialogs` Electron answers a site's dialog "no" at once**, before the person can. So `AgentSide` takes its listener `-run-dialog` away, an inner event of Electron, and the browser's code answers through the debugger. `beforeunload` goes another way: Electron wants its answer in the event itself, hence the dialog that blocks (`AgentSide.leaves`). In a tab [left to the person](../browser/app.md#left-to-the-person) no debugger is there to answer, so the same listener asks in the app's own dialog.
- **A navigation the person refused never ends** for Playwright: `Person.stays` lets the input behind it go on.
- **`focusOnNavigation` must be off**, or every navigation of a site takes the keyboard out of the chat.
- **The view's background is white**, not transparent: a site with no colour of its own expects it.
- **Docked developer tools would take the view's room**, so they open in a window.
- **A quit destroys the window first and the sites in it after.** Whatever a site's end does then must not touch the window: the error opened Electron's box, and the process stayed behind it (BTN-2420). So `Stage` lets go of its views at `closed`.
- **Before the person's answer `navigator.permissions.query` says `denied`**: the check handler knows only yes and no, never `prompt`. The use of a device comes as a request whatever the check said, so a site that simply asks works; one that looks at the state first may say "blocked" and never ask. The way round is "Open in your browser".
- **Never answer the check with a yes before the person has.** With it WebRTC gives the site the computer's real addresses in its network instead of mDNS names, and the names of the audio devices are open to it.
- **A preload reaches the frames of a site only with `nodeIntegrationInSubFrames`**, which gives a sandboxed page no Node. A popup takes it from `overrideBrowserWindowOptions` alone: its page is made before our `preferences`, and without it the popup's own page had the preload and its frames had not.
- **A location needs a source.** On Linux the question works and the position does not come ("Failed to query location from network service"): Electron asks for a `GOOGLE_API_KEY`, which the app has not. Windows should take it from the system's own service ([not verified](../unverified/platforms.md#a-real-camera-microphone-and-location-in-the-apps-tabs-btn-2416)).

## Seeing it

A tab needs a running hub with a session: `npm run desktop -- <the hub's address>`, a chat with its side panel and `+`. Over `npm run dev:fake` the app shows the made-up tab, as a browser does. `desktop/src/person-tabs.test.ts`, `agent-seen.test.ts`, `agent-still.test.ts` and `site-list.test.ts` run the tabs in the real Electron with a script in the place of the hub, on Linux under `xvfb-run`. `agent-still.test.ts` captures its window frame by frame and keeps a frame that differed in `desktop/.temp/`. `npm run shot` does not see such a tab: a browser has no app. What has been seen live is in [`verified/platforms.md`](../verified/platforms.md), what has not in [`unverified/platforms.md`](../unverified/platforms.md#the-app-tabs-under-a-real-hand-btn-2364).
