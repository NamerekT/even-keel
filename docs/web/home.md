# Page: the home page, the basement and the 404

## The cards and their order

`web/src/pages/homeGroups.ts`.

- **Grouping.** A switch of four icons in the head (`GroupingSwitch`, kept in `localStorage` under `even-keel.home.grouping`, no groups until chosen): one plain grid (`none`), by repository, by tracker connection (`state.trackers`, titled by its `title`) or both — remote blocks, with tracker subheads inside a block only when it holds two trackers.
- **A remote group** is the projects whose checkouts share a remote, transitively. The service reads each checkout's remotes into `state.remotes` (`ProjectRemotes`, `src/projects/remotes.ts`) on a config change and every minute with the CI targets; `remoteRef` makes one id of every url of a repository — host and path in lower case, without credentials, port, `.git` or the remote's name, a local bare repository by its resolved path. The group is titled by the `owner/repo` most of its projects share (a local one by its folder). A project alone in its group, or without remotes, goes into a last block, "Other". With at least one group every block is a framed panel with its project count; otherwise the one block is the plain grid.
- **Inside a block** every project is a full card (`laidOut`): working first (the chain runs, is queued or paused, or a question is open — `zoneOf`), then the rest, then the quiet ones (`ghost`, `finished`, `shelved`), each in the person's own order ([the rail's](rail.md#the-order)). The punchlines' turns (`emptyTurns`) follow this order.
- **The task on a card** is clamped to two lines, the whole title in a tip only when cut. When every open task is held — skipped, or behind a blocker the chain does not take — the card and the queue show the chain's first task marked "Skipped" or "Blocked" (`CardTask.held`), not "No open tasks". With several lanes the card shows the one that waits for the person first, as the row does (`shownLanes`, BTN-2234): it showed the chain's first, so a question of the second was not on the card.
- **Pressing a card or a table row.** A press anywhere but its buttons and links to elsewhere opens the project: the bar, the tracker's icon, the launches, an error, a joke and every tip too ([Pressable blocks](../design/blocks.md#pressable-blocks)). A card selects no text.
- **An error** is one function for the card and the row (`projectError.ts`), so neither view hides what the other shows; a project on a turned-off profile shows none.
- **A new order glides** (`usePlaceGlide`, `placeShifts` in `web/src/ui/reorder.ts`, BTN-2234): a card or row carries `data-place`, and goes to its new place by `translate` when the server's order changed, not when the person switched the view, the grouping or a filter. The browser's scroll anchoring is off for the two frames of the new order: it followed the card that moved and threw a phone's page by 370 px.
- **Numbers change in place**: the bars, the launch columns and the limit rings go to a new value by a transition, off with reduced motion. The chart's tip has no fade: it is another element at each column, and a fade would flicker.

## The table view

`web/src/pages/HomeTable.tsx`, `homeTable.css`, the row logic in `homeRows.ts` (BTN-2098).

- **The switch.** Two icons before the grouping ones (`ViewSwitch`, shown with two projects or more): cards or table. The choice is the browser's, `localStorage` `even-keel.home.view`; `?view=cards|table` in the address wins over it (`viewOf`, `useHomeView.ts`), for a shot. The launch chart above the projects shows only with the cards: a table row has its own bars.
- **Rows** follow `homeBlocks` — the same blocks, sections and order as the cards. Columns: project, chain, task, done, launches of 14 days, actions. They stay level across groups through `grid-template-columns: subgrid`. Without groups one head stands over all rows; with groups each block is a card (Nested group of `docs/design/blocks.md`) with its name, a `count-badge` and its own head.
- **The project cell** is the tracker's icon in the project's colour (the tracker in its tip), the label, the flask of a test project. Its column grows to the longest name, up to 20% of the window and never over 320 px, so short names leave the room to the task (BTN-2258). The project's colour is also a 3 px stripe at the left, `box-shadow: inset`, so the rounding holds.
- **The task cell** is the card's task (`cardTask`) with its lamp; a running one adds the chain's action line and context (`ActionMeter`, `ActionScreen`, inside a `.chain` wrapper for their styles). The line is the chain row's (`rowAction`): while its own lane waits out a limit, under the lamp's condition (`limitHeld`), a session Even Keel stopped says when the chain goes on, in red with a "!", not its last command (BTN-2229). The action line types at once, past the queue of the line under the title ([Memes](#memes), "Typing"). A paused project shows its error as a red plaque, the fix button in the actions cell. No task — the card's joke (`quipOf`), the call to file tasks (`emptyCall`) in its tip.
- **Several lanes.** One task per row: `foldLanes` puts first the lane whose lamp waits for the person (anything but working, done, ahead, backlog), else the first in the chain's order; a machine's icon (`MachineMark`) goes before its key only when the project runs on machines. The other lanes fold into a pill at the row's end: their machines' icons overlapping and `+N`, each lane a "machine — task" line of its tip. The row keeps a single-machine row's height.
- **Quiet rows** (`isQuietRow`: the chain idles, no task to show) are lower and dimmed, full brightness on hover.
- **Launches** are 14 bars in the project's colour on one scale for every row, the sum after them.
- **Narrow** (≤ 1140 px, the least the six columns fit in; under it the rows ran past the page's right edge, BTN-2234): the head is hidden, a row takes two columns, and the project with its chip is a line of its own across both (`.ptable__top`), so the name takes all the room up to the chip. On a phone (≤ 760 px) a quiet row drops its task.

## Test projects

`homeTests`, `web/src/pages/homeTests.ts`.

- On a wide window the rail's **Test** line lays them out here too ([Quiet and Test](rail.md#quiet-and-test)). On a phone, which has no rail, it is a flask button before the grouping icons (`TestsSwitch`), shown only while the projects in view include a test one (`testProject`), says whether their cards are laid out. It is off by default and then shows how many it hides ("N test projects hidden. Show them").
- The choice is Even Keel's setting `homeShowTests` (`state.showTests.home`, written by `view/tests`, `docs/settings.md`), not the browser's, so it outlives a reload and a restart.
- Hidden projects go before the grouping, so a group counts only the cards it shows and a group of test projects alone is not drawn. Every project in view hidden — an empty state with "Show test projects".
- The demo's project is a test one but is never hidden: it is the tour the page starts with.
- The memes, the questions line, the header's counts and the launch chart (which leaves test projects out anyway) read every project.

## An empty project

A project with no task to show says why through `emptyCard`: everything done, no tasks at all, or an empty chain with a backlog. These are quiet cards with the joke in their tip; open tasks with no order to stand in keep the plain "No task can start now" on a full card. An order that does not build comes from the service empty, with its error: `chainProgress` then counts every task outside the backlog, or the card and the project page would take the chain for empty and ask to file tasks under the error (BTN-2232).

The same three kinds add a call to file tasks or ready them in the tracker (`emptyCall`): under the joke in the tip, at the top of the project page in place of "No tasks in the chain", and under the joke of a card (queued, paused or with a question). It has an "Open in <tracker>" button when the tracker gives the project's page (`trackerUrls.pages`, `TrackerSetup.projectUrl`). A project whose task feeds give pages too has one "Open in…" button whose list names each tracker, the project's first, every line a link in a new tab (`projectPages`; `TrackerPages`, `web/src/ui/TrackerPages.tsx`, the same on the card and the project page). Two pages of one tracker add their keys after the tracker's name.

## Memes

`web/src/ui/memes.ts`.

- **The line under the title** (`harborMemes`) is built from the user's own numbers — the busiest of the 14 days from 50 launches, a project with ¾ of at least 50 launches, 3+ open questions, the five-hour limit from 50 % — plus a line about Even Keel itself. One draw per visit picks among them; the numbers follow the state. Launches are counted by project id and the favourite is named by its label.
- **Typing.** The line is an array of parts typed by `Typed` (`web/src/ui/Typed.tsx`) with a 3 s hold between parts: once per mount, a changed number taken over without retyping, shown whole with reduced motion. Lines queue up like the chains do (`Typists`, `book`): as many type at once as `parallel`. A running task's action line takes no turn there (`unqueued`, set by `ActionScreen` itself): behind the meme it stayed empty, and a session that acts every few seconds never showed one (BTN-2165).
- **A card's line** stands still, so several cards do not type at once: a quote in the project's colour, the setup muted and the punchline in full ink.
- **The line about questions** links through `questionPath` (`web/src/state.ts`) to `/p/<id>#<ID>` of the first open question with a session, in project and chain order. A task that has run or is starting qualifies while it is free to run (`hasSession`). When none qualifies, the link opens `/p/<id>` of the first project with an open question.
- The project page's own meme is in `docs/web/project-page/side-column.md`.

## The basement and the 404

- `/stats` and `/tools` end with a basement (`web/src/layout/Basement.tsx`, put by a portal into `BasementSlot` below `main` so it spans the window; it comes once the page's data has answered and stays through filter changes): a wall, a floor, torn and worn caution tapes in a fixed layout, and a sign with the page's line (`t.basement`). With reduced motion the torn pieces do not sway.
- The 404 (an unknown route or a project not in the config) is the whole page as a basement: `tall` takes the rest of the window, `idle` turns the "work in progress" tape into bare stripes, and the sign carries `t.notFound` with the link up.
- The home and project pages get no basement: they are opened many times a day and have jokes of their own.
- While none of the chosen projects has answered, `/tools` shows the outline of its matrix (`web/src/tools/ToolsLoading.tsx`): the real section titles and project columns, a lamp per project (blue — reading, green — answered) and pulsing bars. It comes after 0.15 s, so a fast answer does not flash it.

## dev:fake

XYZ is the empty project, each project's page a made-up Huly address, ABC's feeds a GitHub and a Linear one. ABC and XYZ share `john/app` (`FAKE_REMOTES`), so the page shows one remote group; the fake has one tracker, so "by tracker" is one group of four. DEMO is the test project. `?launches=favorite` gives ABC most of the launches so the favourite line can come up. `?projects=many` adds seven projects for the table (`fakeMany.ts`: running, paused on a check error, idle, all done, backlog only, empty); with `&view=table`, `&chain=lanes` for two machines, `&showTests=home` for the test project.
