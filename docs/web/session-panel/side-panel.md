# The chat's side panel

The panel with tabs beside the chat (BTN-2219): its place, the dragged edge, the strip of tabs and what a kind of tab gives. It knows nothing of a browser or of files: each kind of tab brings its own content. The traps of the feed and the width are in [`traps.md`](traps.md).

## Where it stands

- **Inside the chat's `<dialog>`**, in `.transcript__frame` (`ChatFrame`, `web/src/pages/ChatSidePanel.tsx`): `.transcript__chat` with the task panel and the chat, then the edge, then `.side-panel`. While it is open the window is `100vw - 32px` wide (`transcript--paneled`), whatever the task panel does.
- **Beside the chat from 803 px of the window.** The panel is at the right until `⇄` in its head swaps the sides. The chat keeps at least 360 px, the panel 400, the edge takes 9 (`panelSplit.ts`, the same numbers in `chatPanel.css`).
- **761–802 px**: the least widths do not fit, so the panel lies over the chat under its head, 48 px of the chat left in view. With the task panel open too it takes only the width at that panel's right.
- **A phone** (`useNarrow`): the panel covers the whole chat, which stays mounted and `inert` under it with its draft and its place in the feed. A chat opens as a chat, never on its panel; the head's button opens the panel, `‹` goes back.
- **The head's button** (`PanelToggle`) is there in every chat the person may write in, with or without a tab (`starts` of `useChatPanel`; [the start screen](#the-start-screen)). A chat that is only read has it while it has a tab. The hotkey `chatPanel` does the same ([`hotkeys.md`](../hotkeys.md)).
- **The task panel beside it** lies over the chat at any width, shut until asked for; that choice is not remembered (`useTaskPanelOpen(over)`). One that stood open as a column leaves as a column when the side panel opens (`chat-task--yields`).

## Over the whole window

On a computer the first button in the panel's head (`.side-panel__full`) gives the panel the whole window and the chat becomes a small one over it (BTN-2220): `ChatMini.tsx`, `cornerDrag.ts`, `chatMini.css`. The same button takes the panel back to its side and share. It stands first so that it stays under the pointer: the window's own ✕ moves into this head meanwhile, and a second press at the edge would hit it.

- **It is the same chat**, never mounted anew: `.transcript__chat` changes its place by CSS, so the draft, the reply blocks, the files and the place in the feed stay. Its layout is the squeezed one below, 380 px wide and at most 560 px high; a question in it takes at most half of that. Its field takes the two tiers of a narrow chat and at most half of the room ([`composer.md`](composer.md#a-narrow-field-the-small-window-and-a-phone)).
- **The corner.** The small window is dragged by its head and goes to the corner nearest to its middle (`cornerAt`). The drag is a `transform` on the element, with `data-moving` on the frame: nothing under it is selected or takes the pointer. The two upper corners stand below the panel's head and the tab's row of controls.
- **The bubble.** The button in the small head folds the chat into a circle in the same corner; it can be dragged too, and a press that moved less than 4 px opens the chat. The folded chat stays laid out, `visibility: hidden` and `inert`. The count is of the agent's text messages that came since the fold, "99+" at most; what waits for the person (a question, a permission, a secret request, the browser's consent; `waitsIn`) is a separate amber mark and ring. A new kind of card over the chat's field is added there too.
- **What is kept**: the corner, with the side and the share, in this browser. The full width and the bubble last while the window is open.
- **Escape** takes the panel back first and closes the chat next (`escapeFull`, `useStrayEscape`). A menu, a tip or the media viewer open over the chat takes its Escape before both.
- **The focus** goes along (`useMiniFocus`): into the bubble, back to the field (on a touch screen to the fold button, or its keyboard would come up).

## A squeezed chat

`useNarrow` goes by the window, so a squeezed chat keeps its desktop layout. What does not fit is laid out by the chat's own width: `.transcript__chat` is the container `chat`, and the rules are in `chatPanel.css`, which `TranscriptWindow` imports after `transcript.css`. Up to 640 px the feed's side fields go from 92 to 16 px, the time shown there on hover is hidden, and the account's name gives way in the status line; up to 520 px the lines changed (the branch's tip has them) and the check's time leave it.

## The edge

`PanelEdge` is a focusable `separator`: the arrows move it by 24 px, Home and End to the limits, Enter and a double click to the middle. While it is dragged the share is written to `--chat-share` on the frame, not to the state, so the window with its feed is not rendered on every pixel; `setPlace` keeps it when the edge is let go. The content of both sides takes no pointer meanwhile (`data-dragging`), or a page in a tab would swallow the drag.

The feed follows by `feedPin.ts` alone: at its end it stays there, scrolled up it keeps the first entry on view, one cut by the top edge by the share of its height above it (`markOf`, `placeOf` in `feedFollow.ts`). In WebKit single painted frames of a drag stood up to 65 px off the end, put right by the next one: an entry coming near the view gets its real height a frame late.

## Tabs

- **A tab** is `{ kind: 'page' | 'file' | 'media', ref, title, url?, path?, file?, media? }` (`chatTabs.ts`), its id `kind:ref`. `useOpenTab()` opens one from anywhere in the chat's window, a tile in the feed or another tab too; a tab already open is gone to and takes the new title.
- **Kept in this browser**: the tabs, the active one and whether the panel is open by chat (`even-keel.chat.tabs`, the last 50 chats; the key is `<project>/<task>`, or `chat:<id>` for a project chat), the side and the share for all chats (`even-keel.chat.panelPlace`).
- **No active tab** (`active: null`) is the start screen, with an empty strip or with tabs in it; it is remembered like a tab.
- **A closed active tab** gives its place to the next one, the last in the strip to the one before it; the last tab closed takes the panel with it, and the panel opens next on its start screen. The middle button and Delete close too. A closed `page` tab is closed in the session's browser as well ([`live-tab.md`](live-tab.md#the-parts)).
- **One width** (BTN-2720): every tab is 180 px; short of room they narrow together to 110 px, and past that the strip scrolls. The cross stands at the right edge, a long name is cut and whole in the tip. A tab closed by a mouse (the cross or the middle button) leaves the others' width as it was until the pointer leaves the strip and "+", or a tab comes, so the next cross is under the pointer (`useHeldWidth`).
- **Many tabs**: the strip scrolls sideways, by the wheel too, and brings the active tab into view, again when a title grows (BTN-2394), unless the person has scrolled the strip off that tab.
- **Reordering** (`useTabDrag.ts`; the sums are `ui/drag.ts` and `ui/reorder.ts`, no handle unlike `useDragList`): a mouse takes a tab once it strays 4 px sideways, a finger after a 350 ms hold (a swipe scrolls), Ctrl+Shift+← or → moves the focused one. The tab goes only along the strip, which scrolls under one held at its edge; Escape puts it back; the click that ends a drag picks nothing, and the tab on view stays on view. The new order is kept with the tabs. A tab a page opens still comes last.

## The start screen

What a panel with no tab on view shows (BTN-2382): `PanelStart.tsx`, `panelStart.css`. An empty panel opens on it, and "+" in the strip brings the same screen (`panel.start`). It is no tab: the strip has nothing for it, only "+" is lit.

- **A site.** The address has the focus after the press or the key that brought the screen, not under a finger, whose keyboard would cover the files (`focusStart`). Nothing asks for the browser before Enter: then `newTab` opens a `page` tab, and a refusal is told by that tab. In the address's place stand the offer of the `browser` package while neither the project nor the chat has it on (`useBrowserSwitch`), "Install" while the hub's own machine has no browser (another machine's tab says it itself), and a line in a project chat with no session yet.
- **The chat's files** (`startFiles.ts`): what the person and the sessions sent, the newest first, each path once; not the pictures a call merely returned. A press opens the file's usual tab; a file the page cannot show is downloaded, with the arrow at its right. The tip has the whole path, since two files may share a name. Ten on a page (`FILES_PAGE`, BTN-2510) with a [pager](../../design/blocks.md#folds-loading-windows) under them, so the screen fits a laptop's without scrolling; ten or fewer have none. A last page of a few files keeps a full one's height. A file that comes leaves the page's number, fewer files show the last page there is, and the screen opened anew starts from the first.
- **A file from the device** opens in a tab and goes into the message field, so the agent gets it with the next message and no turn starts without the person's words. What could not be read, or has no tab to open in, is named over the list.

### A file dropped on the panel

BTN-2797, `panelFiles.tsx`. The same as the button (`useOwnFiles`), by the browser's own drag; the chat's drop into the message field is the window's `useFileDrop` and stays as it was.

- **Where.** The start screen takes a file anywhere on the panel; with a tab on view only the head does, whatever the tab's kind, and the file gets a place between two tabs as a carried tile does (`placeInPanel`). Over a tab's content the panel takes nothing: in the desktop app the site there gets the drag itself. A chat only read and a phone take none.
- **What.** Files of the computer: a drag with `text/uri-list` or `text/html` is off a page, though it carries `Files` too (`carriesOwnFiles`). Folders are left out (`takenFiles`). And a row of the downloads (BTN-2798, `carriedDownload`), read at the drop.
- **The place shown** is the tile's: `DropZone` and the mark in the strip, from a `Carry` of its own.
- **The line of what was left out** stands over the list on the start screen, else as a band over the tab on view, with a cross; another view takes it away.

### A file from the device in its tab

`openedFiles.ts` holds the `File` itself (an object URL for a picture or a video) by the tab's `ref`, `local/…`: nothing is uploaded for the sake of the tab.

- **Taken out of the field**, it stays in its tab, for the person alone.
- **Once sent** (`markSent` by the draft, `useSentTabs.ts` by the feed), the tab is told the feed's name of the file in `file` or `media`. A press on the file in the feed then goes to this tab (`openTab`), and a reload opens it from the service. The `ref` stays: another one would mount the tab anew and lose its place.
- **Which file of the feed it is** goes by the name and by how many of that name the feed had before the send (`sentAs`), since the feed may have had one already.
- **Not sent by a reload**, the tab is gone (`canReopen`), and the file is still in the message field.

## What the agent knows of the panel

The text of a file can be [replied to](reply.md#text-of-a-file) as the feed's can, and a message tells the agent [which tab is on view](reply.md#where-a-quote-is-from) when it changed (BTN-2385). `path` of a tab is only for that: where the file lies on the session's machine.

## A new kind of content

`tabViews` in `useChatPanel.ts` maps a kind to its component (`TabView`), and `panelKinds.ts` fills it. A kind without one is not offered: `openTab` of it does nothing and its remembered tabs are not shown. There are three: `page`, a tab of the session's browser ([`live-tab.md`](live-tab.md)), `file`, a file of the chat ([`media.md`](media.md#a-files-tile-and-tab)), and `media`, its pictures and videos ([below](#a-picture-or-a-video-in-a-tab)).

The component is given `tab`, `onClose`, `onTell` (its title in the strip and what to open it again with), `strip` (whether a tab is there, and `add`, which puts one last without going to it) and `onRename`, which takes the function that gives the tab a person's name: with one, a double click on the name or F2 edits it in place.

The component draws itself through `TabFrame`:

- `tools` — its own row of controls: an address, "Preview / Source", "Download";
- `foot` — a line of state under the content, no part of its box;
- `status` — `ready`, `loading`, `gone` (with "Close the tab" and the kind's own button) or `error` (with "Retry"), looking the same for every kind;
- `onSize` — the content's box in CSS pixels once it has stood still for 150 ms, never while the edge is held.

Only the active tab is mounted: a state that must live through a switch of tabs is kept outside the component.

## A tile of the feed goes beside the chat

A press on a tile does what it did: a picture or a video opens over the window, a file in its tab. Beside the chat it goes by a drag, by Ctrl+click (Cmd on a Mac), or by "Beside the chat" in the viewer (BTN-2387). Which was used last is not remembered.

- **What a tile gives.** A picture or a video gives a ready tab (`mediaTab`, `chatMedia.ts`), a file goes through `ChatFiles.open`, which chooses the tab. A stack is carried whole. `useLift` (`useTileDrag.tsx`) gives a tile its props and the second line of its tip; with nothing to open again (a gone file, a table, a read-only feed) or on a phone there are none.
- **The drag** is on pointer events, as the small chat's: `useFileDrop` listens to the browser's own drag, for files from the computer. It starts after 6 px, with a mouse or a pen, not a finger. A copy of the tile goes with the pointer (`tileGhost.ts`), the tile stays faded.
- **Where it may be let go** (`tileDrop.ts`, `DropZone`). No panel yet: an edge of the window, and its side becomes the panel's. An edge takes the tile from 88 px and holds it to 170; a tile that already lay there must first be carried 40 px towards it. A panel open: the panel alone, last from its content, or between two tabs from the strip. One that is open already goes to its own tab wherever it is let go. Over the small chat nothing takes it.
- **Back** go Escape, a miss, a lost pointer and the window's blur. That Escape closes nothing else: it is taken on `window` in the capture phase. The click that ends a drag is swallowed (`swallowClick`), on whatever the button is let go.

## A picture or a video in a tab

`MediaTab.tsx`, the kind `media`. `ChatTab.media` lists what it shows: one, or a folded group in its order, named "6 pictures", with arrows and "2 / 6". A picture alone has no arrows to the rest of the chat.

- **The address is never remembered**, only `ref`, the picture's key in the feed, and `from`, which gives the service's address with no feed read yet (`mediaUrl`). Once the feed is read its own address and name go first (`ChatMedia`), so a browser's copy of a just sent picture shows at once and a changed name reaches the strip.
- **The hands and the keys** are the viewer's, by the same `usePictureZoom` ([`media.md`](media.md#the-viewer)); a press on the empty place shows the picture whole and closes nothing. The left and right arrows turn a group while the picture is whole.
- **A video** has its controls in a row under the frame (`FilmRow.tsx`), nothing over it. A recording that does not tell its length (`duration` is `Infinity`) is taken once to its far end, and the browser finds it.
- **What did not load** (`useMediaLoad.ts`): the element does not say why, so the page asks the service. A 404 is a gone file; one that is there is loaded once more, and only then "The browser cannot show this file"; no answer is an error with "Retry". A picture just sent waits for three more tries before it is gone.
- **Kept while the page is open**, by the tab's `ref`: the group's place, the second of a video. The zoom is not. Chromium tells a video's length before `loadedmetadata`, at second 0, so `FilmRow` remembers no place until its own start.

### An area of a picture or a video

BTN-2388. **Area** in the row of tools frames a part to write a remark to, as on a page of the browser ([`live-tab.md`](live-tab.md#pointing-at-a-place)): the same frame and slip (`usePointing`), the same marks (`LiveMarks`), Escape (`usePointEscape`) and `ChatPlaces`. There is no Element: a picture has none. The parts: `useMediaPlaces.ts` — the mode, the marks and the pick, `mediaCrop.ts` — the piece cut out. The blocks are in [`reply.md`](reply.md), what the agent reads in [`places.md`](../../browser/places.md#an-area-of-a-picture-or-a-video).

- **While the mode is on** a drag frames and does not move the picture; the wheel zooms all the same, over a mark too. The area puts the mode out (BTN-2701), and the click that ends its frame neither zooms the picture nor plays the video; Alt+A turns it on and off, as in the browser's tab. The mode ends with the tab too, since each tab is a component of its own.
- **The button is grey** while the picture loads, when its file is gone, and while the chat has no message field, with the reason in the tip for the last.
- **An area is kept in the file's own pixels** with the file's size, so its mark holds its place through a zoom, a drag and a picture that comes back from the service at another size. The marks lie beside the stage, not in it: the stage takes the pointer for its drag. While the picture glides to a new zoom the marks glide with the same curve (`data-glide`).
- **A mark shows in every tab that holds its picture**: alone, in a group, or in another group. A press on a block goes to the tab on view when it has the picture, else opens the tab the area was framed in; a block keeps that tab's whole list for it. `openTab` never makes the list of an open group shorter.
- **A video** stops at the press that starts the frame, and the area remembers the moment. Its mark shows only while the video stands within 0.11 s of it; a press on the block takes the video back there. The row under the frame works with the mode on.
- **`away` and gone.** A place with no box now (another picture or moment is on view, or it still loads) is `away`: the remark's window shows its piece over the message field and says nothing. Only a file that is gone adds "The file is no longer there."
- **On a phone** it goes as on the live tab: the chat comes back over the panel, the area goes into the field as a quote of three lines (`mediaQuote`) and its piece into the files.

## Seeing it

`dev:fake` with `?panel=` ([`chain-states.md`](../fake-states/chain-states.md)): `npm run shot -- '/p/ABC?panel=tabs#ABC-5' --click '.panel__actions .button'`.
