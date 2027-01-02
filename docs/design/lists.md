# Design: long lists

How a list too long to show whole is cut. The index and the check of a screen are [`docs/design.md`](../design.md); a table of figures has its own rules ([`table.md`](table.md)), the other shared blocks are in [`blocks.md`](blocks.md).

A long list is either opened a portion at a time under its **list foot**, or turned page by page with a **pager**. A list takes one of the two and never a button of its own.

## The list foot (BTN-2795)

`ListFoot` (`web/src/ui/ListFoot.tsx`, `listFoot.css`) under a list: "Collapse" always at the left, "Show N more" always at the right.

- The button with nothing to do is greyed in its place (`aria-disabled`, not `disabled`), so quick presses never land on the other one. A list of one portion has no foot at all.
- **One portion for all** — the number of rows is the person's own, the same as a table's (`usePageSize` of `pageSize.ts`: 16, 32, 50 or 100). A list never holds a number of its own. `portionOf` and `stepsShowing` (`portion.ts`) cut a list held whole.
- **The first view** is one portion. A digest inside a window of fixed height may open with fewer rows (the `first` of `portionOf`: the biggest parts of a finding in the Leaks windows); every press then adds a whole portion.
- **"Show more" leaves the screen where it is**: the new rows stand where the list grows, the scroller's anchoring off until they come, also when they come from the server later. In an archive that reads oldest first they come above (BTN-2000).
- **"Collapse" leaves the button where it was pressed** (`useSteady`) and shows the first view again. A list that guards its own scroll must let that commit through (`useKeptScroll`'s `collapses`), or the guard puts the page back.
- A list read from the server by pages shows a portion once it is read whole, so one press brings all its rows at once whatever the server's page is (`outsideArchiveWindow`, the chain's `ArchiveFeed`). `busy` spins the button meanwhile; where the number left is unknown, the button says "Show more" with no number.
- A row that must stay in view (the current task, a live session, a question) never hides: in a long milestone it stands under the foot.
- `keepRoom` holds the room of a foot with nothing to press, so what stands under a short list does not move.

It is the foot of the chain's milestones and its archive, the "Outside the chain" view and its archive, the backlog, a task card's journal, the history of CI, a list setting's tags and the Leaks windows.

**Not a long list**, and left as it is: a digest of a few rows inside a card or a window with a line that says how many more there are or opens them all (the `rows__more` line of a settings table, the digests of a report); the chat's feed, which reads back as it is scrolled; the window of a chat's downloads.

**The archive of reports** (`ReportArchive.tsx`) has no foot and reads on as it is scrolled. Its window has a constant height with a scrollbar and a search of its own; its 40 are the page asked of the server, not a portion on the screen; and there is nothing to collapse to, since the window opens to look through all of them.

## Pager (BTN-2510)

A list cut into pages has `Pager` (`web/src/ui/Pager.tsx`) under it: the place at the left ("Page 2 of 5", "1–10 of 43"), ‹ newer and › older at the right, the arrow at an edge greyed, never gone; none for one page. It is a turning strip ([`blocks.md`](blocks.md)). `touch` makes the arrows 44 px on a phone. `pageOf` cuts a list held whole.

A table of figures has its own rules ([`table.md`](table.md)). In other lists a short last page keeps a full one's height, so the arrows stay under the pointer. Rows of unequal height are held by `useHeldHeight` (BTN-2639): the list never gets shorter at a turn, and a short page sits by the pager when the list's top is scrolled away.
