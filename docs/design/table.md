# Design: the table of figures

The one table for figures the page shows: money, time, limits, counts. The index and the check of a screen are [`docs/design.md`](../design.md); the other shared blocks are in [`blocks.md`](blocks.md).

**A new table of figures is this block** (BTN-2790): `useDataTable` (`web/src/ui/DataTable.tsx`, `dataTable.css`), not a `<table>` of its own. Every table of the page is this block (BTN-2794), `/stats` and the reports included; what keeps its own markup is not a table to sort: a form, a grid of switches, a short fixed list, pairs of rows, a list ordered by hand. A placeholder of a table takes the looks alone (`.data-table`, `.data-table__num`, `.data-table__name`, `.data-table__scroll`).

## What a caller gives

`useDataTable` returns `{ search, table }`: `search` stands beside the table's title, `table` where the table goes. A column says its head and tip, what it sorts by (`value`, `null` for an empty cell) and its `cell`; `numeric` puts it at the right and sorts it from the largest at the first press, `lead` with it keeps the column and its head at the left (a figure with a drawing after it, such as the limit's cells), `name` gives it the room the others leave, `actions` is the row's own buttons (a head with nothing to sort by). The rest is optional: `detail` (what a press on a row unfolds), `opens` (a row that opens something elsewhere: a press anywhere on it goes to the button of its cells that takes `pressKey`, [pressable blocks](blocks.md#pressable-blocks)), `searchText` (no search without it), `pinned` (a row that always stands last), `line` (the narrow list).

## What the block does

- **Sort** by any head; a row without a value stands last in either direction. The arrow stands in the head's padding.
- **Widths** come from the cells of every row, not the shown ones, drawn unseen under each head: a sort, a turned page, a search and a search that finds nothing change no width. A column measured by less than `cell` draws (a tip around a figure) gives `width`; rows equally wide give `widthKey`, so that one of them is measured. A `min-width` on a cell's class is the column's, the head's padding included: the measure stands inside that padding and needs its own, smaller one (`.tasks__cost` in `stats.css`).
- **Rows glide** to their new places at a sort (`OrderGlide`, in [`blocks.md`](blocks.md)); a search and a turned page are no new order.
- **A press on a row** unfolds its `detail` under it; a link inside the row keeps its own press.

## Search and pages

Only past 16 rows; up to that there is neither.

- The search stands at the right on the title's line, on a phone under it, the whole width. The caller leaves `search` out while its block is folded; a press on the field folds nothing. It looks through every row: "a b" wants both words, a comma is "or". Escape clears the field first and closes the window only at the next press. Nothing found is a line under the heads.
- Under the table: "17–32 of 43" at the left; at the right the number of rows on a page and the arrows (`Pager` with `end`): first, back, forth, last. A phone leaves the outer two and the number's caption out.
- The number of rows (16, 32, 50, 100) is one for every table and list cut into pages, kept in the browser (`usePageSize` of `pageSize.ts`, 16 at first). Another number keeps the row that was first in sight. A list cut into pages that is no table (the chats' archive, the devices of the sign-in) takes the same arrows and pick (`Pager` with `end`, `PageSizePick`).
- A sort and a search go back to the first page. New data keep the page; one that is gone shows the last.
- **The table is exactly as high as its rows**, a short page too. What was pressed or typed into stays where it is on the screen: its scroller moves by the difference before the paint (`useSteady`); with nothing left to scroll, it moves with the content. Such a table needs no `useHeldHeight`.
- The pinned row stands on the last page, out of the count, and is not in a search.

## A narrow screen

Four columns at most: the name takes a line of its own, the figures stand under it in equal columns, and a press on a head sorts. More columns: the caller gives `line`, the block draws a list of those lines and a pick of the sort with a direction button in place of the heads (BTN-2272). A table with nothing of its own to show there gives `factsLine(columns)`: the first column's cell over the others, each captioned by its head.
