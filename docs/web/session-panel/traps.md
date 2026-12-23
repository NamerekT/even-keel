# The chat: before you change its layout

What broke the chat before, or would break it next. Read it whole before a change of the feed, the composer, the "Reply" menu or anything that stands over or beside them. How each thing works is in [`turn.md`](turn.md) and [`composer.md`](composer.md); the look is in [`docs/design.md`](../../design.md).

## The feed

- **One owner of the scroll.** Only `useFeedPin` (`feedPin.ts`) writes the feed's `scrollTop`; six places once did, and that was the jerking. New content, another height or width of the box are already followed. A new reason to move is a new rule inside it with a test in `feedFollow.test.ts`, never a `scrollTop` or a `scrollIntoView` from outside. The one exception is a shared file's late text (`growInPlace`, `feedLayout.ts`, [`panel.md`](panel.md)).
- **Heights away from the end are estimates.** Entries there skip layout (`content-visibility: auto`), and after a change of width they keep the height of the old one. Do not work out a place in the middle of the feed from `scrollHeight`; measure the entry itself.
- **A feed scrolled up is held by the browser**, not by our code, but for a change of width: then `useFeedPin` puts the first entry on view back (BTN-2219). A change above the view needs a look in Safari too.

## The width

- **"Narrow" is the window's width**, not the chat's: `useNarrow` and the 760/761 px media queries. A chat squeezed by the side panel keeps its desktop layout; what does not fit goes by the chat's own width, `@container chat` in `chatPanel.css` ([`side-panel.md`](side-panel.md)). Look at a change of the head, the feed or the status line at 360 px of the chat too.
- **Beside an open side panel the task panel lies over the chat** at any width: no third column.
- **The chat is a modal `<dialog>`** (`showModal`): everything outside is inert. What the user works with beside the chat stands inside the dialog, or the window stops being modal. `useFeedPin` and `useChatViewport` look for that dialog too.
- **A box that hides what stands past its edge takes `overflow: clip`, not `hidden`** (BTN-2220): the button to the feed's end stands past the edge while it is out of sight, and a focus moved inside scrolled the whole chat 16 px sideways.
- **Escape with the focus nowhere**, as after a press on an empty place, goes to `body`, not to the dialog, and Chromium does not always let the dialog's `cancel` be prevented (BTN-2220). A layer that takes Escape before the chat closes needs a listener on `window` too (`useStrayEscape`).
- **A field takes no focus while it is hidden**: with `visibility` in the transition of the way back it is still hidden as the focus comes. Put `visibility` in the transition of the way out only (`chatMini.css`).

## The field's letters

- **No listener of our own between a typed letter and React's `onChange`** (BTN-2249): no `input` listener in the capture phase on `window` or `document`. The browser runs waiting microtasks after each listener; a React render among them writes the controlled field's old text back, and the letter is lost before React hears of it. Listen while the event bubbles, above React's root.

## The composer's height

- **In the composer `useFieldGlide` animates `.chat__row` alone**, when the text changes or the focus leaves. Anything else in `.chat__box` (the files' strip, a block over the field) appears with its own fold, `FoldPresence` or `FoldList`, outside the row: two animations of one height fight.
- **A window that grows as one types is not placed after its growth.** The reply window was moved a frame after its field had grown, and each new line covered the quote and jumped back (BTN-2277). It hangs by the edge that must stay, and its height is no part of the choice of its place.
- **Over a phone's keyboard only one chain gives way**: `.transcript__foot` → `.chat` → `.chat__box` → `.chat__row`. The strip does not shrink. A new block needs its own ceiling and scrolls inside, counted from `--chat-visible-height` as the question's is (`ask.css`): a bare `dvh` may miss the keyboard.
- **An unfocused draft folds from five lines to two** once the feed is `RAISE_MARGIN` (120 px) off its end. The margin covers those three lines and the slack. Whatever else folds with it raises the margin, or the fold itself brings the end back and pins the feed.
- **The phone's two tiers go by the focus and the text** (`.chat__field--empty`): a block over an empty field leaves the field in one line.

## A finger

- **Hover styles stand under `@media (hover: hover)`**, or they stick after a tap; the press answers through `:active`. A button that does its work at the press takes `acts` on its `Tipped`, or the tip covers what the press brought.
- **A tap that stops a flying feed gives no `click`** in Chrome on Android, only pointer events. A button over the feed acts as the finger lifts (`FeedEnd.tsx`).
- **`holdPan` cancels a drag that nothing under the finger can scroll** while the keyboard is up. Try a new drag, such as an edge or a sheet, with the keyboard open; a new scrolling box takes `overscroll-behavior: contain`.
- **On an iPhone the page must not pan as the keyboard rises**: `hideFromPan` (`useChatViewport.ts`) keeps Safari from it, or the whole chat falls and climbs back. The page's own numbers do not show the fall, a film of the screen does. A field of the chat stays inside the window's `dialog`, where the hook hears its focus.
- **The strip takes the wheel** when it does not fit (`sidewaysWheel`). A box that scrolls up and down stands beside it, not inside.

## The "Reply" menu

- **It lives by the selection**: an empty selection closes it, and a field that takes the focus may empty it. A window with a field of its own keeps the range and no longer listens to the selection once open.
- **It is a popover, outside the flow.** The keyboard changes the feed's height with no `resize` of the window, so its place is also counted anew by a `ResizeObserver` on the feed.

## Motion

- **A duration is a `--motion-*` token** and a movement an existing keyframe. Each new one is off with reduced motion, and what follows the content goes at once in a hidden tab.

## What to check

- The dark theme at 1600×1000 and 390×844, by [the design check](../../design.md#the-check).
- Folds and calls opened with the feed at its end, in the middle and while lines come.
- Chromium, Firefox and WebKit of Playwright, one at a time: several at once slow each other down and show jumps that are not there. Playwright's WebKit is not Safari: the keyboard, the bars and the momentum of an iPhone are seen only on an iPhone (`docs/unverified/page.md`).
