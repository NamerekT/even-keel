# The browser tab in the side panel

A page of the session's browser, live beside its chat (BTN-2221): a person sees it, drives it and opens tabs of their own. The panel around it is in [`side-panel.md`](side-panel.md), the way of the frames and who drives the tab in [`../../browser/live.md`](../../browser/live.md).

## The parts

| File (`web/src/pages/`) | What is in it |
| --- | --- |
| `LiveTab.tsx` | the tab: its watch, its states, the row of controls, the foot |
| `LivePicture.tsx` | the picture on a canvas, the mouse, the fingers, the keyboard, the agent's cursor |
| `LiveMirror.tsx` | the frame the page's markup is drawn in ([`mirror.md`](../../browser/mirror.md)) |
| `liveInput.ts` | keys, clicks and typed text as the channel's input |
| `LivePicker.tsx` | the page's open list (`PageList`), the card of a date, a time or a colour (`FieldCard`) |
| `LiveSuggestions.tsx` | the suggestions of the page's field (`PageSuggestions`) |
| `useLivePlaces.ts` | the two modes of pointing, what a picked place becomes, the tab's half of `ChatPlaces` |
| `LiveMarks.tsx` | the numbered marks and the frames over the picture, the pointer while a mode is on (`usePointing`) |
| `NativePicture.tsx` | in the desktop app, the place of a tab that stands in it, in the stead of the picture |
| `LiveFiles.tsx` | the card of a file choice |
| `ChatDownloads.tsx` | the download button, the list under it and the window of every file; the requests and the cut into pages in `web/src/live/downloadList.ts` |
| `liveTabs.ts` | the chat the tabs are of (`TabHost`), a tab's title, whether an address opens on the person's own computer, `tabWays` to the service |
| `useOpenedTabs.ts` | the tabs the session's pages open, put into the strip |
| `PageCards.tsx` | the browser's calls in the feed |
| `panelKinds.ts` | registers the kinds `page` and `file` |

- **The chat of the tabs.** `TabHost` is `null` in a transcript that is only read: no `+`, no cards in the feed, a remembered tab says it is closed. The service refuses such a session too (`tabPlace`).
- **Only the active tab is watched.** Another tab, a closed panel and a hidden window close the stream: the component goes, or `watchTab` sees the page hidden.
- **A tab a page opened** (BTN-2390, [how the machine tells of it](../../browser/live.md#the-tabs-a-page-opens)) comes into the strip by itself, last. The panel goes to one the person's press opened; one the agent's step opened leaves the view alone. The first state after the tab is shown only adds, so a reload or a second window takes nobody away. A tab the agent opened by its own call stays a card in the feed.
- **Closing a tab in the strip** closes it in the browser too (`tabWays.close`), which frees its place. The page remembers the ids it has put into the strip, so a tab does not come back while the browser closes it. One that never opened (`takeRefusal`) is only taken from the strip: under its name there may be a tab of the agent.
- **A tab the page closed by itself** stays in the strip as closed, with **Open again**.
- **The title** is the person's name for the tab, else the agent's own, else the page's title, else its host (`tabTitle`). `main`, `tab-2` and `popup-1` are no names. A name is written by a double click or F2, kept on the machine by the input `name`, and an empty one gives the tab back its title.
- **An HTML file of the chat** (`ChatTab.file`, BTN-2217) is called by the file's name and has "Preview / Source" and the download in the row; once it goes to another address, it is a page like any other ([`media.md`](media.md#a-files-tile-and-tab)).
- **The address** goes into `ChatTab.url`, so a tab closed on the machine opens again where it was. An address of this computer (`localhost`) opens in the person's browser only when the page itself is open by such a name and the session is on the hub's machine; otherwise the button is grey and its tip says why (`opensHere`).

## Downloads

The button stands in the row of controls of every tab (`ChatDownloads`, BTN-2479; where the files are kept: [files.md](../../browser/files.md#the-downloads-of-a-chat)).

- **The button** has a ring while a file is coming, else a dot for a file not seen yet, red for one that was not saved; its tip says the same in words. "Seen" is kept in this browser by chat (`even-keel.downloadsSeen.<chat>`).
- **The list** has the newest five: a popover, on a phone a `BottomSheet`. A file the person downloaded opens it by itself for 4 s, held while the pointer or the focus is in it; the agent's only marks the button. A press on a row saves the file to the device. "Show all (N)" comes past five.
- **A row is dragged** out of the list and the window (`downloadCarry.ts`, [files.md](../../browser/files.md#the-downloads-of-a-chat)); not on a phone or with a finger, nor a file not finished, gone or on a computer away. While it is carried the popover is hidden and the window closed (`ListWindow`'s `away`), so what is under them takes the drop; both come back when the drag ends.
- **The window** searches names and sites, groups by day and has no scroll: a page is as many files as fit whole (`pageEnd`), and the `Pager` turns them. After another height the first file stays. It asks for the rows before the page too, to turn back then.
- **It polls** `GET /api/tab/downloads` every 2.5 s, every second while a file comes, not in a hidden page.

## A tab of the desktop app

In the desktop app a tab of the session may stand in the app itself, in a view of its own and not as a picture: `+` opens it there (`openTab`, BTN-2473), the agent may, and **Open here** moves one ([`app.md`](../../browser/app.md)). How it stands there, and what goes over it, is in [`desktop/tabs.md`](../../desktop/tabs.md). The app tells the page which tabs it has (`useAgentTab`, `web/src/desktop/agentTabs.ts`), and `LiveTab` then shows the site in the place of the mirror. The driver in the foot, the consents and closing through the hub are those of any tab. It differs so:

- `PageList`, `FieldCard` and `PageSuggestions` are not drawn: the site has the system's own.
- **Site sign-ins…** shows and ends the sign-ins of the app's store, not of the machine's browser.
- An address that did not open is told over the site, not on it: the place of the site becomes lower.
- A tab the person opened leaves the strip when its site closes its own window, and so does a window of a site.
- **After the app's restart** a tab the person opened there (`ChatTab.app`) opens again by itself once it is shown (`Again`), at its last address. One that did not open the first time says why and waits for **Retry**. In a browser the same tab is one of the session, watched as any.
- **Open here** in the row of controls takes a tab of the machine into this app. Until the app tells of it the loader stands there; a refusal is a band over the page, which stays.
- **Anywhere else the person of that app** sees it as any tab of the session (`TabWatchState.app`, BTN-2435), without **Open here** and with the place in the foot's tip. For another person, and with an app that cannot show it yet, it is the calm state `browser.inApp`: it stands in the app on a computer, **Close the tab**, **Check again** ([who sees what](../../browser/app.md#seen-elsewhere)).

## The row of controls

BTN-2701. Back, forward, reload, the address, then **Element** and **Area** as bare icons (their names and keys in the tips) and a line. Right of the line is what is done with the page: the downloads, the sound, the copy, **Open here**, **Show as video**, the phone's keyboard, a file's download. Last is a quiet `MoreMenu` ⋯ with the rare actions: **Open in your browser** (grey with the reason when this device cannot open the address; a tab of a file has its download instead), **Site sign-ins…** and, in the app, **Browser settings…**. Up to 760 px the buttons are 40 px, 36 with the sound button, the ⋯ too.

**Site sign-ins…** (BTN-2704, [sign-ins.md](../../browser/sign-ins.md)) opens the window `SignIns`, a `ListWindow` like the downloads': search, a row a site with when it was opened, the lock "keep when signing out of all" and **Sign out**; under them the count or the pager and **Sign out of all (but N)**, which asks first. **Sign out** of a row asks nothing, and the row stays, marked "Signed out", so that nothing moves from under the pointer. The marks go to the hub in turn, and a sign-out after them.

## The mirror and the picture

The tab draws the page from its markup (BTN-2369, [`mirror.md`](../../browser/mirror.md)): the person scrolls it, selects in it and copies from it as in any page of their own browser. The other way is the picture: the page as video (BTN-2480, [`live.md`](../../browser/live.md#the-video)), or as JPEG frames where the video does not work. **Show as video** in the row of controls turns the tab over and back, for a captcha or a page that looks broken. A tab of the desktop app has no such button.

**Which of the two** a tab shows, the first that says so:

1. A page that could not be mirrored is video until the person presses the button or its site changes.
2. The person's choice for the site (`tabViews.ts`), by the host with its port, kept in this browser's `localStorage` (`even-keel.tabViews`, the 200 newest). The HTML files of the sessions are one site: their addresses come once.
3. The setting **Show tabs as** (`browser.video`), the mirror by default. A change of it leaves the choices of the sites as they are.

In the mirror there are neither the copy button nor the phone's keyboard button: a selection is the person's own, and a tap on a field brings the keyboard up. What is said below of the two, of the field out of sight and of a finger is of the picture; the rest holds for both.

- **The size.** The page takes the size of the panel's box once the edge is let go (`TabFrame`'s `onSize`). The foot names the size the page has, from its frames: a second window on the same tab may have set another, and the picture is then scaled down to fit, never up. The foot is there in every state, or the box would change its height and the page its size with it.
- **The keyboard** goes to a text field out of sight, so that a paste, a copy, a composition and a phone's keyboard work as in any field. The field takes the focus with a press on the picture, and a blue frame shows it. Every key is the page's then, Escape too: Even Keel's own work again after Shift+Escape, which moves the focus to the tab's name.
- **A copy** takes the selection the page told of (`PageState.selection`) into the person's clipboard, by Ctrl+C or Cmd+C and by the button that stands in the row while something is selected.
- **On a phone** a finger is the page's own: it presses and scrolls there. The phone's keyboard comes by its own button in the row, since the page does not say whether the press put the focus into a field.
- **An open list of a `<select>`** is not in the picture, so `PageList` draws it at the field, with the look and the keys of `Select`, on a phone too (BTN-2316, [how the machine finds it](../../browser/live.md#an-open-list-a-calendar-a-palette)). A press outside, Escape and Tab close it with nothing picked, and the keyboard goes back to the page.
- **The suggestions of a field with a `<datalist>`** stand at the field the same way, but the keyboard stays with the page, where the person types on (`PageSuggestions`, BTN-2317). The list takes only the up and down arrows without a modifier, Escape, and Enter once an option is marked; the page does not see those presses. Typing narrows the list and takes the mark off. The keyboard gone elsewhere closes it.
- **The wheel** over either list scrolls the list, not the page under it.

## The sound

BTN-2481 ([the way of it](../../browser/live.md#the-sound)). A speaker button stands in the row of controls while the page makes sound, and after that while it is on, to turn it off. It is off at first and is kept nowhere: another tab of the panel or a closed panel takes the watch away and the sound with it, so only the tab a person looks at is heard. A hidden browser window is silent and goes on sounding once it is shown. On a narrow screen the row's buttons get 36 px instead of 40 while the button is there, or the address has no room. A tab of the desktop app has no button.

## Pointing at a place

BTN-2222. **Element** and **Area** in the row of controls let a person point at a place of the page and write a remark to it, a block over the message field ([`reply.md`](reply.md)). What the machine does is in [`places.md`](../../browser/places.md).

- **While a mode is on no press reaches the page**; the wheel still scrolls it. An element is lit under the pointer and picked by a press, an area is framed from any corner; a frame under 4 px a side is a slip and picks nothing.
- **One press, one place** (BTN-2701): the pick puts the mode out, a failed one too (a band with ✕ says so); the next place takes the button or its key again. A slip leaves the mode on.
- **Alt+E and Alt+A** (`pickElement` and `pickArea`, [hotkeys](../hotkeys.md)) turn a mode on, off, or over to the other one, from the message field and while the keyboard is with the page, which does not get them. Over the picture the window's listener takes them in the capture phase, before the field that sends keys to the site (`usePickKeys`, `useWindowHotkey`'s `first`); the mirror's frame, told the combinations by `own`, hands a press back by the same message; in the app see [the keys](../../desktop/tabs.md#the-mouse-and-the-keyboard). Alt pressed alone still reaches a page that has the keyboard.
- **Escape turns the mode off** and closes neither the chat nor the panel. The remark's window, the address and a tab's name have an Escape of their own, which comes first (`OWN_ESCAPE` in `usePointEscape.ts`, shared with [the tab of a picture](side-panel.md#an-area-of-a-picture-or-a-video)).
- **The buttons are grey** while the chat has no message field, under a question's card for one, and their tip says so. On a phone the grey Forward gives its room to the address.
- **A mark** is a numbered circle at the upper right corner of its place's frame, held inside the picture; the number is the one on its block. It stands where `PageState.spots` says, so it moves with the page's next state and not with the wheel itself. Out of view or gone, it is not drawn. Of two on one corner the open one is on top. Only the circle takes a press, the page under the frame has its own.
- **`ChatPlaces`** (`chatPlaces.ts`) is all the tab and the message field know of each other: the field gives the marks and takes a place just picked, the tab says where a mark is on the screen and scrolls to it. Each chat window makes one (`useChatSide`).
- **On a phone** there are no blocks and no marks: the chat comes back over the panel, the place goes into the field as a quote of three lines (`placeQuote`) and its picture into the files. The mode ends with it.

## Over the picture and under it

- The consent for this tab ([`consent.md`](../../browser/consent.md)), the choice of files the page waits for and the address that did not open stand over the picture, one under another. The consent stands here only while the chat is not seen, as on a phone or with the chat folded; otherwise it is in the chat alone, yellow beside this tab (BTN-2448). The foot says "The agent waits for your answer" either way.
- A tab the page opened past the limit of 8 is told in the same place as an address that did not open. **Show the open tabs** stands there while the strip lacks some of them, such as the agent's own: it adds them, so that there is something to close.
- A date, time or colour field whose window opened in the page gets a card there with the same field: the calendar or the palette is the one of the person's own browser. It opens by itself where the browser allows it, otherwise by a press on the field.
- **A mirror that stays unlike its page** (BTN-2483, [the check](../../browser/mirror.md#the-check-after-a-press-btn-2483)) gets a yellow line with **Show video** and ✕. Closed, it does not come back for that address until Even Keel's page is loaded anew.

## The states

| What came | What the tab shows |
| --- | --- |
| nothing yet | the loader until the first frame |
| `lost` | the last picture faded, "connecting again" in the foot |
| `restarting` | the loader saying that Even Keel on this computer is restarting (below) |
| `browser.noTab`, `browser.tabClosed`, `browser.tabCrashed` | what happened and **Open again**, with the last address or the tab's file; with neither, a line to ask the session (BTN-2566) |
| `browser.noEngine` | **Install the browser**; the tab then tries every 5 s and opens by itself. A download that failed is told why |
| `browser.machineOffline`, `browser.machineOld` and the rest | the notice with **Retry** |

**A restart of Even Keel on the tab's machine** (BTN-2592), an update's one too, closes its browser. The watch (`watchTab`) goes to `restarting` on `browser.restarting`, which a service that stops cleanly sends, or on `browser.machineOffline` or `browser.noSession` after a stream that broke without a word: the Windows service kills its process. It asks every 3 s for up to 3 minutes, takes what a machine on its way back answers as "not yet", and then ends with the last reason and **Retry**. The machine [opens the tab again](../../browser.md#the-processes) once it is watched.

A new tab that did not open stands in the strip all the same and says why (`takeRefusal`): a button that does nothing would say less. Tabs of files do not depend on any of it.

## In the feed

A call of the browser's tools carries `FeedLine.page` (`pageCallOf`, `src/sessions/page-call.ts`): what it did, the tab, the address and the kinds of its steps, never what was typed. A tab opened from a file of the session's folder carries the file's path instead of the address, which lives no longer than the tab (BTN-2566). A folded group counts the steps, "Did 8 steps in the browser", and each row says them in words. Under a group stand the cards of the pages it opened and did not close again, whether the group is folded or not; a press shows the tab.

## Seeing it

- `dev:fake` with `?panel=live` and the other states of [`chain-states.md`](../fake-states/chain-states.md): the page there is drawn, and answers to clicks and keys.
- `?panel=real` with a real browser and without a session: `npx tsx scripts/tab-bench.ts`, then `EVEN_KEEL_URL=http://127.0.0.1:5198 npm run dev:fake`. The bench has a page of fields to try and takes the agent's steps by `POST :5198/agent`.
