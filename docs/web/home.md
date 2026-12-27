# Page: the start screen, an empty project, the basement and the 404

## The start screen

`/`, the page with no project picked: `web/src/pages/Home.tsx`. The logo, `Alt+0` and the first opening of Even Keel lead here. The projects themselves are in [the rail](rail.md); this screen has none of their cards.

- **The sea** fills all the room beside the rail, **the boat** stands in its middle, **its lines** are told over the mast (BTN-2612; `Sea.tsx`, `sea.css`). Nothing else is on it: the chart of launches was removed. The boat's clock and the draw of the next line are `useVoyage`, shared with the project page's side column, whose picture and lines are described in [`project-page/side-column.md`](project-page/side-column.md).
- **Where things stand** is `seaLayout` (`web/src/ui/seaLayout.ts`): the picture's font grows with the window (8–24 px), the water keeps to about 64 % of the height and moves only when the longest story or the buttons would not fit. The picture is painted a `pre` per ink (`voyageLayers`: sky, water, deep, boat), so the deep can fade and the water has its own tint.
- **The page scrolls** only when the room is lower than 440 px, 540 px with no project. On a small phone with no project the oldest rows of the longest story go out at the top rather than push the buttons off the screen.
- **A line** is a button: a press draws the next one. Its column is one width for every story (`min(480px, 100% − 48px)`), and every one starts in the same place, the row nearest to the boat.
- **The typing** (`RisingTale.tsx`, `web/src/ui/tale.ts`): the whole story is in the markup at once and only turns letters on, so a screen reader gets it whole and nothing is re-wrapped. A new row is typed once those above have risen by it (`--motion-appear`); a finished story fades out instead of being erased. A row is cut between sentences, inside one only when it is longer than the row. `LongestTale` lays every play and chat out unseen and so holds the place's height.
- **Clouds** keep off the text: a block of the page's background behind it grows with what is said, and the focus ring goes round that block.
- **Buttons** only with no project at all, in the water: "Add a project" and "Look at the demo" (`FirstProject`; [the demo](../chain/demo.md)). While the first run's setup is not finished the first leads to the step it stopped at. A config that does not parse has its projects unknown, not none: the banner speaks and nothing is offered.
- **The first run**: `/` goes to the setup's stats step while the stats are not asked about and the person has a project of their own.
- **A phone** (≤ 760 px, `useNarrow`) has no rail, so this screen is the list itself (`RailPage` in `web/src/rail/Rail.tsx`) with "+ Add project". The boat is there only with no project.
- **A machine's view** takes the lines from the projects of its pool (`machineProjects`).
- **It does not tick unseen**: the boat's interval stops in a hidden tab (`useVisible`), the boat and the line both stand under a modal window (`underWindow`), and an open project has unmounted the screen. With reduced motion the boat stands and the lines come whole.

## The lines

`memeSet` (`web/src/pages/memeSet.ts`), `web/src/ui/memes.ts`. One set for both places of the boat.

- **About the projects.** `momentsOf` is read for each project, and `drawMeme` draws a kind of moment that is true of at least one, then one of those projects; the line starts with its label ("Backlog empty?!" says whose). A kind counts once however many projects it is true of. The set goes through every chain, so it is read when a line is drawn, not on each state event.
- **About all of them** (`harborMemes`), from the person's own numbers: the busiest of the 14 days from 50 launches, a project with ¾ of at least 50 launches, 3+ open questions, the five-hour limit from 50 %; plus a line about Even Keel itself. Launches are counted by project id and the favourite is named by its label.
- **Test projects** are told about only while the rail's **Test** line is unfolded (`showTests.home`); the demo's always.
- With reduced motion a line stays until it is pressed, or until what it says stops being true (`cue`).

## An empty project

An order that does not build comes from the service empty, with its error: `chainProgress` then counts every task outside the backlog, or the project page would take the chain for empty and ask to file tasks under the error (BTN-2232).

A project with no task to show says at the top of its page, in place of "No tasks in the chain", what to do in the tracker (`emptyCall`): everything done, no tasks at all, or an empty chain with a backlog. Beside it is an "Open in <tracker>" button when the tracker gives the project's page (`trackerUrls.pages`, `TrackerSetup.projectUrl`). A project whose task feeds give pages too has one "Open in…" button whose list names each tracker, the project's first, every line a link in a new tab (`projectPages`; `TrackerPages`, `web/src/ui/TrackerPages.tsx`). Two pages of one tracker add their keys after the tracker's name.

## The basement and the 404

- `/stats` and `/tools` end with a basement (`web/src/layout/Basement.tsx`, put by a portal into `BasementSlot` below `main` so it spans the window; it comes once the page's data has answered and stays through filter changes): a wall, a floor, torn and worn caution tapes in a fixed layout, and a sign with the page's line (`t.basement`). With reduced motion the torn pieces do not sway.
- The 404 (an unknown route or a project not in the config) is the whole page as a basement: `tall` takes the rest of the window, `idle` turns the "work in progress" tape into bare stripes, and the sign carries `t.notFound` with the link up.
- The start screen and the project pages get no basement: they are opened many times a day and have jokes of their own.
- While none of the chosen projects has answered, `/tools` shows the outline of its matrix (`web/src/tools/ToolsLoading.tsx`): the real section titles and project columns, a lamp per project (blue — reading, green — answered) and pulsing bars. It comes after 0.15 s, so a fast answer does not flash it.

## dev:fake

`/?projects=many` is the screen as most see it, `none` the first opening, `one` a project without launches, `crowd` a long list on a phone; `&launches=favorite` gives ABC most of the launches so the favourite line can come up, `&limits=full` lets the limits chat be drawn, `&showTests=home` lets the lines name the test project. XYZ is the empty project, each project's page a made-up Huly address, ABC's feeds a GitHub and a Linear one.
