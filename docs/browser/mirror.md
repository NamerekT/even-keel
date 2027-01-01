# A session's tab as a mirror of its page (BTN-2369)

A person who looks at a tab of a session's browser gets the page's markup and its changes, and their own browser draws them. The tab itself stays on the session's machine and stays shared with the agent. The text is sharp at any size, scrolling and selecting are at once, and a page that stands still costs nothing. A stream of pictures ([live.md](live.md)) stays as the way to fall back to.

The recorder and the drawing are [rrweb](https://github.com/rrweb-io/rrweb) 2.4.2: `@rrweb/record` in the page, `@rrweb/replay` in the person's browser. Its licence is MIT: the file `LICENSE` of the repository, read on 2026-12-24, for the npm packages carry none.

## The way of a page

| Where | What | Files |
| --- | --- | --- |
| in the page | records it, tells of its caret, its focus, its popovers, where `animate()` left an element, what only a script sets, the room kept for scroll bars and of what only a picture shows | `src/browser/mirror-page.ts`, a text run through CDP, with `mirror-styles.ts` and `mirror-rooms.ts` in it |
| on the machine | takes the passwords out, packs, holds back; answers for pictures, styles and fonts | `src/browser/mirror.ts`, started by `watch.ts` |
| on the legs | a batch: a head (`MirrorHead`) and the events as `deflate` | `mirror-shape.ts`, the records of [live.md](live.md#the-legs) |
| in the page of Even Keel | the frame and what it says | `web/src/pages/LiveMirror.tsx`, `web/src/mirror/messages.ts` |
| in the frame | makes the events harmless, draws them, turns the person's hands into input | `web/src/mirror/`: `rewrite.ts`, `drawn.ts`, `rooms.ts`, `acts.ts`, `typing.ts` |

- **A document** has an id (`doc`). It starts with a batch that holds it whole (`full`), and every later batch only adds. A viewer who joins gets the document whole once more, and the others skip that batch.
- **Order and pace.** Unlike pictures, no batch may be left out. One is on its way at a time and the page confirms it with `drawn` once it is on the screen; what comes meanwhile is joined. When more than 24 million characters wait on the machine, or 16 MB at the hub for one viewer, all of it is dropped and the page is told whole again.
- **A page too large** for one batch (7 MB packed), or one the recorder fails on, is told of as `null`: the tab goes over to the picture by itself. So it does when the frame does not start within 10 s or cannot draw a batch.
- **The browser's own error page** is not recorded, since the recorder's frame crashes it: an empty document stands for it.

## The frame

The frame's page is a `data:` address (`framePage`, `web/src/mirror/page.ts`), so it has no origin: it reaches neither Even Keel's page nor its API as the person.

- **No script of the page runs.** The frame's policy lets in one script, our own `/mirror-frame.js`. The events lose their handlers, the addresses of frames and media and whatever loads or takes the focus by itself (`rewrite.ts`).
- **`allow-same-origin`** stands in its sandbox because without it each frame inside would get an origin of its own, closed to our script. It gives nothing here: the origin of a `data:` page is none all the same.
- **The page's policy goes on into it.** A `data:` frame takes over the policy of the page around it, where `'self'` matches nothing in Safari and Firefox. So `pagePolicy` (`src/server-security.ts`) names the address of the assets by the request's host.
- **The script is built apart** (`web/mirror-frame.plugin.ts`) as one classic file: a module would need an origin to be let in.
- **Firefox asks for the script with `Origin: null`**, Chrome and WebKit send none. `guard` lets `GET /mirror-frame.js` with it past the origin check alone (BTN-2815): refused, the frame never says it is ready and the tab turns to video after 10 s. A check of the mirror that serves the script itself does not see this.
- **The page's own scheme and device.** The person's browser may be a phone in a light theme, the page's is a headless one on a computer. `mirrorCss` answers the queries for the colour scheme, the hover, the pointer and less motion as the page's browser does. The answers go into the styles of a whole document, so a page whose [theme](live.md#the-theme) changed tells itself whole anew, under a new `doc`.
- **A new document is told together with those of its loaded frames** (`opening`, BTN-2569). The library tells each frame's document in a turn after the whole one, and the next batch leaves only once this one is drawn: a redrawn mirror showed empty frames, scrolled to the top, for as long as that took. So the page holds the whole batch until they have come, 0.5 s at most.
- **A frame of the page is told more than once**: when it appears and again when it has loaded, by the same id if the document is the same. The library does not draw a document it knows, so the mirror makes it forget the old one first (`Drawn.forget`); otherwise a frame recorded before its content came would stay empty. Each writing takes the listeners off the document, and `Drawn` tells of it so that they are put back.
- **A frame recorded while still empty goes deaf.** The library (`@rrweb/record` 2.4.2) takes `<html>`, added later under the document, for dropped, and forgets that only after a change it can tell: until then nothing added to the frame is recorded. The page makes such a change after each writing of a frame (`wake` in `mirror-page.ts`, BTN-2559).
- **A component's own styles** (`adoptedStyleSheets`) the recorder tells only when the page puts a new list in place of the old one. Stencil and others add a sheet to the list they have, which gives no event at all. So the page compares the lists of its documents and shadow roots with what the mirror was last told (`styles` in `mirror-page.ts`): of those a batch draws in with that batch, of all twice a second. For one that differs it puts the same list back, and the recorder tells it. An emptied list the page tells itself, and a moved element counts as told of none, for the mirror draws it anew. The mirror gives an element its shadow root as soon as styles come for it, though the root is still empty (`Drawn.take`).
- **Components hidden until defined** (`:not(:defined)`). The library defines an empty class in the mirror for each element the recorder marks as a component, and it asks the registry of the top window alone and only as it writes the element. So the page marks them by the window of their own document (`walk` in `mirror-page.ts`), and after a later `customElements.define` it names the elements that stand already (`DEFINED`, `Drawn.define`): the library tells of the call but does not replay it.
- **Dialogs are opened and closed by the mirror itself** (`Drawn.open`, `Drawn.shut`). On closing the library only takes `open` off, and the browser would hold the unseen dialog modal, the whole page under it dead to a press. Opening moves the focus into the dialog and `close()` gives it back to the field that had it, both out of the chat too. So while the keyboard is outside the mirror the page and the dialog are `inert` for that call (`Drawn.quietly`): the page alone is not enough, for a modal dialog is not inert with it. That is why the word of an open dialog (`rr_open_mode`) is kept from the library, which would open it by its own `showModal()`.
- **An open popover is told by the page** (`POPOVER`), for its markup is that of a closed one. `toggle` leaves neither a frame nor a shadow root, so the page listens in each (`listen`), and one open before that it finds as it walks the nodes the recorder tells of (BTN-2475).
- **An element on the full screen fills the view of the mirror** (`screen.ts`, BTN-2499), never the person's screen. The page names what it holds there, a frame and the element in it both (`FULLSCREEN`), and the mirror puts each into its own top layer as a popover, with the browser's own `:fullscreen` rules given as a sheet; `mirrorCss` turns the page's `:fullscreen` selectors into an attribute. The pictures of what is inside are popovers too, opened after them. Escape sent over CDP does not leave a full screen, so on the person's Escape the machine calls `exitFullscreen` and keeps that press from the page (`watch.ts`). Not shown: an SVG element, and one inside a closed shadow root.
- **A rule the browser gives back without its values** is told by its source (`mirror-styles.ts`, BTN-2491). The recorder reads the styles out of `cssRules`, and after `padding: var(--room); padding-top: 0` Chromium says `padding-right: ; padding-bottom: ; …` there. The source is the text of the `<style>`, or of the file of a `<link>` or an `@import`, which the page asks the machine for (`files`, `fileOf`); the batches after it wait for it, 1.5 s at most. Only such rules are replaced, each found by what the browser reads its source as: the rest stays as the recorder told it, so what a script added or changed is kept, and so are the places of the rules. It took 1 to 130 ms on nine sites, 100 on GitHub with 2.2 million characters of styles. A lost rule with no source stays lost: one a script added before the mirror began, and one in a constructed sheet (none on 11 sites). An element's own style loses values the same way and has no source at all: its empty ones are told as the page computes them (`computedOwn`, BTN-2505), so a later change of the variable alone is not seen.
- **Where a script's animation left an element is told by the page** (`mirror-filled.ts`, BTN-2498): `animate(…, { fill: 'forwards' })` changes nothing in the markup. Twice a second, and after each whole document, the page asks each document and shadow root for its animations, and of the finished ones that still hold it tells the computed values of their properties (`Filled`). The mirror holds them by an animation of its own that is over from the start (`Fills`), and drops it once the page's one is gone. The movement itself is not shown, and CSS animations and transitions the mirror runs by itself.
- **What only a script sets is told by the page** (`mirror-states.ts`, BTN-2500), none of it being in the markup: a disabled style sheet, its own or adopted, a half-ticked checkbox, the custom states of a component and the registered properties (`STATE`, `States`). The page compares them twice a second and after each whole document, and once more after a root's adopted sheets were told, for they reach the mirror only then. A component's states cannot be listed: the page asks `matches(':state(…)')` for the names its styles use, and the mirror sets them through `attachInternals` of its empty class. Registered properties cannot be listed either, so `KEEP_PROPERTIES` wraps `CSS.registerProperty` in every document of a tab from its start.
- **Scroll bars are hidden**, for the headless browser draws none and one here would make the page narrower. The rules stand in each document, and as a sheet of our own at the end of `adoptedStyleSheets` in each shadow root, where the document's do not reach (`hideBars` in `rooms.ts`). The library puts a new list in place of the old one, so the sheet is added again after each event that makes a root or tells its styles (`Drawn.take`).
- **The room a page keeps for them is told by the page** (`mirror-rooms.ts`, BTN-2494). The headless browser still keeps the 15 px of `scrollbar-gutter`, less with `scrollbar-width: thin`, and makes a `textarea` without a width of its own as much wider. The person's browser may keep another room or none: with bars that lie over the page, as on a phone, in Safari and in Firefox, `scrollbar-gutter` does nothing. So the page tells the room in pixels, and of such a `textarea` its whole width (`Room`): in the very batch that brings the element, the whole document too, and then whenever the element's size changes. A room told later made the mirror draw the element 15 px wider for a moment (BTN-2525). The root and the text fields are always followed, the other elements only once the page's styles have named `scrollbar-gutter`: each added one is asked as it comes, and all of them are looked through when the name first appears and then at most twice a second after a change (2 to 6 ms for the 2,100 elements of an MDN article), which is how one that gets the room by a new class is found. Styles of another site that the page itself may not read do not count.
- **The mirror makes that room** (`rooms.ts`) by an animation that is over from the start: it adds to the padding, leaves the page's own styles alone and works inside a shadow root. For the root it takes the browser's own room where a probe shows that a bar of a given width keeps it, that is in Chromium: an unseen bar of that width, in the document's background colour. Chromium keeps the root's bar as it first built it, so for a new width or colour the bar is taken away, the page laid out and the bar given back (`rebuildBar`, BTN-2576): a new value of the variable alone left the 15 px of its own bar. In Safari and Firefox the root gets padding too, and what is `position: fixed` by the right edge stands there as much further right than in the page.

## Pictures, styles and fonts

They go through the session's machine, for a dev server on its `localhost` is closed to the person's browser. Every address in the markup and the styles leads to `GET /api/tab/asset?k=…&d=…&u=…` (`TAB_ASSET`).

- **`k` is the key.** A frame without an origin sends no sign-in, so the route is let through the guard by its path, and the key of the watched tab opens it: 404 without a right one. The page gets it in the first record of its watch.
- **The machine gives what the page has loaded**, out of its browser; what the browser no longer holds, the page itself asks for again, with its own rights. The machine never goes to an address in the page's stead.
- **Only a picture, a style or a font** is given out (`isAssetType`), with a policy that lets nothing in it run.
- **A picture is the one the page chose.** `srcset` is dropped and the page's `currentSrc` stands for it; in place of one that is lazy, or has only a `<source>` for its address, and has not loaded yet stands an empty SVG of 0×0, which takes the same room as the page's in Chromium, Firefox and WebKit, whether its size comes from `width` and `height`, a style or nowhere. The size a chosen `<source>` has is given to the `img` itself, for the mirror's sources have no addresses to choose from. The page draws the last picture until the next one is there, and so does the mirror. `loading="lazy"` is dropped: whatever has an address of its own is loaded already.
- **A picture the mirror asks for while the page is loading it is waited for** (`pending`, BTN-2493). The page is not asked to `fetch` it meanwhile: the answer of a `fetch` takes the picture's place among what the page has loaded, and one of another site the page may not read, so the picture was lost for good. One slower than 15 s answers 404, and when it comes the page tells its address once more, which makes the mirror ask again.
- **External SVG sprites** (`use` with an address of a file) are not shown.

## What only a picture shows

A canvas, a video, WebGL and a frame of another site have no markup the recorder could read. While one of them is in view (`pictures`), the machine casts the page as before and names in each frame where these parts are (`FrameInfo.boxes`); the mirror cuts them out and lays them over their elements. A viewer of the mirror gets no other frames.

**A captcha is not shown at all**, such as the check of a human on npm: it stands in a closed shadow root, which no script reads into, so the machine does not know of it either. **Show as video** shows it; whether the site then believes this browser is another matter ([live.md](live.md#a-site-in-the-way)).

While the parts move fast (10 frames in half a second), every fourth frame of the page is taken. Not always: of a page that stands still Chromium would then send none, and of one that stopped not its last.

## The person's hands

- **Scrolling and selecting** are the person's browser's own. The scroll follows to the machine as the input `scroll` with the element's id. For a second the page's echo of it is not obeyed, or it would pull the view back. The place of a whole page, or of a frame's, is kept by its document alone: the snapshot of a page already scrolled gives it on the root element too (`<html>`, in quirks mode `<body>`), and kept there as well it would undo every scroll of the person. The places are put right only after a whole batch (`Drawn.settle`): the library closes the old document to write a new one, and its `load` comes in the middle, when the new elements are not built yet.
- **A text field scrolls the same way**, with three differences (`Drawn`). It breaks its lines by the fonts of each browser, so its end may come sooner in the page: an echo that falls short of the person's place is dropped for good, or the last lines could not be read. A new text ends that second, for the page scrolls the field with it. So the page tells a field's scroll a few ms late, after its text: the recorder tells a text a script gave a field a timer turn after it is set, and the next frame with the scroll may come first (BTN-2646). And what the mirror moves itself, by a new text or by the page's word, is not sent back as the person's scroll. While the person types right in the field, it follows their caret and not the page.
- **A press** goes with the element and the place inside it (`on`: `id`, `fx`, `fy`), not only a point. The machine finds where that place is now, scrolls it into view if the page moved it out, and drops the press if the element is gone.
- **A wheel or a finger the page handles itself**, such as a map, goes to the page. Any other swipe scrolls here, and a tap is sent once it has ended.
- **A tab behind another one of its browser** draws some three frames a second, though it says it is visible, and Chromium gives a page a move of the mouse or a wheel only with a frame: each took about 310 ms, and a press waits behind its move (BTN-2753). So while a hand is in a mirrored tab the machine runs the watchman's tiny screencast, until 5 s after the last input (`keepDrawing`, `watch.ts`); the first input after that takes 30 to 40 ms more. Not for good: behind another tab a page with a spinner costs 29% of a core with it and 0.6% without.
- **The right button** opens the person's own browser menu, to copy a text or an address.
- **A frame of another site takes the hands as its element** (BTN-2818). The events of its empty document stay in it, so it is wired as a document of the page (`Acts.wire`), and a press, a wheel, a finger and a dropped file go as over the `iframe` element. What is typed after a press goes as keys.
- **A phone's keyboard for a field in such a frame** (BTN-2819). iOS shows a keyboard only for a focus made inside the tap, so the mirror cannot wait to hear where the page's focus went: the machine tells it ahead where the fields and their labels stand (`mirror-fields.ts`). It reads them in the frame and in those inside it after a picture with parts, not sooner than 0.3 s after the last reading, sends them with the frame's box (`PicturedBox.fields`) and sends the last picture once more when they have come or moved. A tap on one focuses the hidden field, with the field's `inputmode` and no autocorrection; a tap beside them puts the keyboard away. The page then says its focus is in the frame, and the mirror does not move its own there, which would close the keyboard. A field not yet told, as right after it appears, takes a second tap.
- **A file dragged over the mirror is taken by the frame** (BTN-2814, [files.md](files.md#a-person-drops-a-file-on-the-page)): the frame's drags never reach Even Keel's page, and unrefused the browser opens the file. A picture or a link dragged off a page is refused (BTN-2812).
- **A link's `href` is the one the page wrote** (BTN-2497): the recorder tells it whole, and rules such as `a[href^="/"]` would miss it. The whole address is kept in `data-even-keel-href` and stands in `href` only while the menu opens.
- **Typing** goes to the page as keys. A phone's keyboard, a composition and a correction change the field right in the mirror, since a phone completes a word only in the field itself; what changed is sent as `caret`, the place in the page's field, and the text (`typing.ts`). While the person types, the page's older text does not undo theirs. Into an editor of the page (`contenteditable`) a phone types through a field out of sight, or the text would come twice.
- **The focus** is the page's. A press takes it here at once, and half a second later the mirror puts it where the page last said it is (`Drawn.focus`), only while the person's keyboard is in the mirror and not in the chat. So the page must tell of every focus: it does after each whole document too, for a field that had it before gives no event when pressed, and it listens in each shadow root and frame by itself, since a step between two fields of one never reaches the window.
- **Lists, dates and suggestions** are drawn by Even Keel as over the picture ([live.md](live.md#an-open-list-a-calendar-a-palette)); **Element**, **Area**, the marks, the agent's cursor and the consents stand over the mirror the same way.

## Passwords

What a password field holds never reaches the person's browser: the recorder masks it, and the page tells its value to the machine beside each batch. The machine then takes that value, half typed too, out of every text of the events, together with the kept secrets of the project (`scrubbed`, `Hidden`). A password field is what it is for the agent ([../browser.md](../browser.md#passwords)): of the type `password`, named so by `autocomplete`, or drawn as dots by the page; it stays one after a "show" button. The recorder knows the type alone, so it asks about every `input` and `textarea` (`maskInputFn`). The page's names for elements and types are left alone, so a password that happens to be `div` does not break the mirror.

## A large redraw

The library lists every neighbour of each text it adds, so 600 rewritten words took it 100 ms. `quickTexts` (`web/mirror-frame.plugin.ts`) replaces that line as the frame is built, and the same words take 17 ms. A version of the library without the line stops the build: look then whether the slow way is still there.

## The check after a press (BTN-2483)

The mirror will always have bugs, and a person who meets one blames the site. So after a press the mirror is compared with its page.

1. The frame waits until the page has been still for 1 s (6 s at most after the press), then looks at the mirror twice, 0.7 s apart, and sends the result as input `check` (`web/src/mirror/checker.ts`, `look.ts`). A `check` does not take the tab from the agent. A machine older than the check never gets one (`MirrorHead.checks`).
2. The machine looks at the page the same way (`mirror-look-page.ts`, `mirror-verify.ts`). Looks of different documents or sizes are not compared, nor is a page where anything was scrolled, by the person or by itself, since 1 s before the frame's look came: the mirror could not show it (BTN-2569).
3. A difference tells the page whole again for everybody; the frame checks the new document once more.
4. Still different: `PageState.inexact` carries the address, and the tab shows a line with **Show video** ([live-tab.md](../web/session-panel/live-tab.md#over-the-picture-and-under-it)). The view does not switch by itself.

**What is compared** (`mirror-look.ts`): the elements of the top layer, and the element on top at the points of a 40 px grid. Only an element on top at two points or more of the page and nowhere in the mirror counts, and only past 1% of the points. Whatever differs between the two looks of one side is moving and is left out.

**Between the rows** (BTN-2749). The mirror is drawn with the person's fonts, so a line may wrap on one side only and everything under it moves; an element lower than 40 px then falls between two rows of the mirror and looks lost. In its second look the mirror also asks 13 px above and below each row (`between`), and what is there counts as shown. Seen with a file field of 37 px on a page whose `system-ui` was monospace in the container and wrapped its menu: 8 points of the page, none of the mirror.

**The log** of the machine that has the browser gets every difference and every redraw that helped: the address without its parameters, each element's tag and what it stands in (shadow root, frame), the points or the layer. Never the page's text or what was typed.

**The time**, 2026-12-26, headless Chromium on the Linux server, one look of the page: 10,000 elements — slices of at most 29 ms, 100 to 180 ms of work; 50,000 elements — 61 ms, about 800 ms; a shop of 3,200 elements — 15 ms, 300 to 380 ms. It is counted in slices of 8 ms; only the walk for the top layer is not cut. The mirror's side is the same walk over the same elements, and each side looks twice. The points between the rows cost its second look twice the hit tests of the grid more, in the same slices: 120 ms at 3,200 elements and 370 ms at 10,000 (2027-01-01, headless Chromium on a Windows PC, the grid itself 60 and 190 ms).

`npm run mirror-check -- sites --check` waits for this check after each press and prints its lines.

## Measured

2026-12-24, a Linux server, headless Chromium on both sides without a network between them, a long page, the mean of two runs. A press is 20 clicks, from the button down to the change in the person's browser, the median; single presses went from 20 to 280 ms.

| | Picture | Mirror |
| --- | --- | --- |
| Scrolling, traffic | 4.7 Mbit/s | 0.005 Mbit/s |
| Scrolling, processor on the session's side | 0.12 cores | 0.04 cores |
| A plain press | 124 ms | 70 ms |
| A press that redraws 600 words | 119 ms | 148 ms |

Only the last one is slower than the picture. Opening a page costs about 100 KB of packed markup on the average of 24 sites, 634 KB at most, without pictures and fonts.

## Seeing it and testing it

- `scripts/tab-bench.ts` with `dev:fake` and `?panel=real` ([live-tab.md](../web/session-panel/live-tab.md#seeing-it)). The bench passes the check of rights by: a new route has to be tried in `needs.test.ts` as well.
- `src/browser/mirror.test.ts` runs the recorder in the real Chromium, `web/src/mirror/frame.test.ts` the built frame in it: no script of the page runs, a press reaches the same element after the page has moved. The legs: `tab-watches.test.ts`, `tab-carrier.test.ts`, `server-tab.test.ts`, and the scenario `elsewhere-tabs`.
- Playwright's `addInitScript` and `exposeFunction` in a page that holds the mirror make `evaluate` in the inner frame never return: use a host page and a script of its own, as `frame.test.ts` does.
- `npm run mirror-check` after a change of the recorder or the drawing: it finds what the mirror lost or drew elsewhere, the next section.

What no run has shown yet: [the mirror on real devices and sites](../unverified/page.md#the-mirror-of-a-live-tab-on-real-devices-and-sites-btn-2369).

## Where the mirror lies: `mirror-check`

`npm run mirror-check -- [name | address | own | scroll | sites] [--steps 12] [--jobs 4] [--out .temp/mirror-check]` opens a page in a tab of the session's browser and its mirror in the built frame, in a second browser. It hovers, presses, types and scrolls through the mirror as a person does, and after each step compares the two. Without a name it takes its own pages (`scripts/mirror-check-pages.ts`, one for each kind of top layer, frame, component and style changed by a script); `sites` are twelve public ones without a sign-in. A button that sends, pays or deletes is not pressed (`isRisky`). With `own`, or alone as `scroll`, two more runs are made that two still views cannot (`mirror-check-scroll.ts`, BTN-2569): a page scrolled while the check is on its way, and what a person sees of a scrolled frame during a redraw.

**One tab, two views.** The mirror draws that very tab, so both have the same advertisement and the same feed. The elements go by the recorder's ids, which both sides know through a handle on their `window`, `Symbol.for('even-keel.mirror')`, that only this script reads.

**A line of the report** says the page, the step, what is wrong, the element, what the page has and what the mirror has, and names a picture: the page on the left, the mirror on the right. The same is in `report.json`.

| Word | What it means |
| --- | --- |
| `lost`, `extra` | seen on one side only; the outermost element is named, not each one in it |
| `size`, `place` | more than 4 px off; of a stretched block the innermost element of another size |
| `layer` | open in the browser's top layer (`popover`, `dialog`, fullscreen) on one side only |
| `covered` | something else is on top at two points or more of a grid of 40 px |
| `scroll`, `text`, `state` | scrolled elsewhere, another text, another tick or value |
| `untold` | the page has an element the recorder never told of |

**What it leaves out:** colours, the content of a canvas and a video, frames of other sites, and whatever moves. Each step is looked at twice with 0.7 s between, once more when something is off, and only what repeats is told. A difference that stays is told at the step it came with.

**Not an error of the mirror:** `closed` always differs, for no script reads into a closed shadow root. Any other line on an own page is a bug or a known one: look for its task first. A site may answer with a check of a human; its `<name>-open.png` shows what was looked at.

**Two runs at once** need two `--out` folders: a run empties its own first.

### What a check beside a person could use

2026-12-25, Windows, 34 own pages and the 12 sites, the full comparison beside the two cheap parts of it (`timings` of `report.json`):

- **The top layer** gave no false alarm on any site.
- **The grid** by "another element is on top" counts 3 to 47% of the points on a page that is only 15 px off. By "on top at some points of the page and at none in the mirror" (`hidden` of `gridOf`) nothing stayed on 8 sites; on MDN, Tiptap and Wikipedia it showed real shifts of up to 11%. A dialog that closed and left the page dead gives 14 to 24%.
- **While a page goes on to another**, up to all of the points differ: the mirror still draws the old document.
- **The time.** Medians by site. Walking all the elements took up to 45 ms in the page and 75 in the mirror. The grid, with five questions a point at 640 points, held the page for 20 to 300 ms, on IKEA for 650 with nothing beside it, and the mirror for about as long.
