# The chat's side panel

The panel with tabs beside the chat (BTN-2219): its place, the dragged edge, the strip of tabs and what a kind of tab gives. It knows nothing of a browser or of files: each kind of tab brings its own content. The traps of the feed and the width are in [`traps.md`](traps.md).

## Where it stands

- **Inside the chat's `<dialog>`**, in `.transcript__frame` (`ChatFrame`, `web/src/pages/ChatSidePanel.tsx`): `.transcript__chat` with the task panel and the chat, then the edge, then `.side-panel`. While it is open the window is `100vw - 32px` wide (`transcript--paneled`), whatever the task panel does.
- **Beside the chat from 803 px of the window.** The panel is at the right until `⇄` in its head swaps the sides. The chat keeps at least 360 px, the panel 400, the edge takes 9 (`panelSplit.ts`, the same numbers in `chatPanel.css`).
- **761–802 px**: the least widths do not fit, so the panel lies over the chat under its head, 48 px of the chat left in view. With the task panel open too it takes only the width at that panel's right.
- **A phone** (`useNarrow`): the panel covers the whole chat, which stays mounted and `inert` under it with its draft and its place in the feed. A chat opens as a chat, never on its panel; the head's button opens the panel, `‹` goes back.
- **The head's button** (`PanelToggle`) is there only while the chat has a tab.
- **The task panel beside it** lies over the chat at any width, shut until asked for; that choice is not remembered (`useTaskPanelOpen(over)`). One that stood open as a column leaves as a column when the side panel opens (`chat-task--yields`).

## Over the whole window

On a computer the first button in the panel's head (`.side-panel__full`) gives the panel the whole window and the chat becomes a small one over it (BTN-2220): `ChatMini.tsx`, `cornerDrag.ts`, `chatMini.css`. The same button takes the panel back to its side and share. It stands first so that it stays under the pointer: the window's own ✕ moves into this head meanwhile, and a second press at the edge would hit it.

- **It is the same chat**, never mounted anew: `.transcript__chat` changes its place by CSS, so the draft, the reply blocks, the files and the place in the feed stay. Its layout is the squeezed one below, 380 px wide and at most 560 px high; a question in it takes at most half of that.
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

- **A tab** is `{ kind: 'page' | 'file', ref, title, url?, file? }` (`chatTabs.ts`), its id `kind:ref`. `useOpenTab()` opens one from anywhere in the chat's window, a tile in the feed or another tab too; a tab already open is gone to and takes the new title.
- **Kept in this browser**: the tabs, the active one and whether the panel is open by chat (`even-keel.chat.tabs`, the last 50 chats; the key is `<project>/<task>`, or `chat:<id>` for a project chat), the side and the share for all chats (`even-keel.chat.panelPlace`).
- **A closed active tab** gives its place to the next one, the last in the strip to the one before it; the last tab closed takes the panel with it. The middle button and Delete close too.
- **Many tabs**: the strip scrolls sideways, by the wheel too, and brings the active tab into view; a name is cut at 200 px and whole in the tip.

## A new kind of content

`tabViews` in `useChatPanel.ts` maps a kind to its component (`TabView`), and `panelKinds.ts` fills it. A kind without one is not offered: `openTab` of it does nothing and its remembered tabs are not shown. There are two: `page`, a tab of the session's browser ([`live-tab.md`](live-tab.md)), and `file`, a file of the chat ([`media.md`](media.md#a-files-tile-and-tab)).

The component is given `tab`, `onClose`, `onTell` (its title in the strip and the address to open it again with) and `onRename`, which takes the function that gives the tab a person's name: with one, a double click on the name or F2 edits it in place.

The component draws itself through `TabFrame`:

- `tools` — its own row of controls: an address, "Preview / Source", "Download";
- `foot` — a line of state under the content, no part of its box;
- `status` — `ready`, `loading`, `gone` (with "Close the tab" and the kind's own button) or `error` (with "Retry"), looking the same for every kind;
- `onSize` — the content's box in CSS pixels once it has stood still for 150 ms, never while the edge is held.

Only the active tab is mounted: a state that must live through a switch of tabs is kept outside the component.

## Seeing it

`dev:fake` with `?panel=` ([`chain-states.md`](../fake-states/chain-states.md)): `npm run shot -- '/p/ABC?panel=tabs#ABC-5' --click '.panel__actions .button'`.
