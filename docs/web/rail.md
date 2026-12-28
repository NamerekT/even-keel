# Page: the rail

The list of every project at the left of the page (BTN-2528): `web/src/rail/`, `Rail` in `App`. The first run's `/setup` has none, and neither has a phone (≤ 760 px, `useNarrow`): there the same list is the [start screen](home.md) itself (`RailPage`), at full width and never folded.

## What a row says

`railView` (`railRows.ts`) turns the state into plain rows: the lamp, the key, the name, one line of what goes on, the chats' count.

- **The line** (`RailLine`) is the first that holds: the task at work, with `+N` for the other lanes and one word after it (Question, Paused, until a time, a wait); what the chain waits for; its place in the queue; an error; "N tasks ready", or "Reading tasks…" in its place while the list is older than the tracker's last return and Start would refuse it; the last chat; nothing. The name is cut, the key never.
- **An error is told here in full** (BTN-2530), in the tip of its red word: why the chain is paused, why the tasks have no order, that the tracker refused to close a task (`refusedClose`, until "Got it" on the project's page). That refusal takes the place in the queue's line too: it is what waits for the person. The buttons that mend it are on the project's page.
- **The chats** come from `state.pulse` (`projectPulses`, `src/chats/pulse.ts`): by project the waiting and unread chats, the last word of its chats and `movedAt`, the later of that and the last launch. So no tab asks `chats/list` for every project. Moments are to the minute, or a chat at work would change the state every second. A project with neither a chat nor a launch is left out.
- **`calls`** — something waits for the person: a question, an error, a wait with a button, a waiting chat. It feeds the edges' marks and keeps a row bright in a machine's view.
- **No start and stop** here, and no removal from the queue: a queued project leaves it by Stop on its own page.

## The order

`src/projects/order.ts`, shared by the service and the page. One order for the rail and the queue: `service_state` keeps it as `projects.order`, and `state.projects` comes in it. A new project goes to the end.

- `chain/queue` is its only writer. It takes any part of the projects, and they change places among themselves (`mergeOrder`): the rail sends its main part, the phone's queue panel the queued ones. The queue is sorted by the projects' priority (`docs/chain/projects.md`, "Priority") and then by the order at every change and before a start (`byProjectOrder`), so a drag in the queue's panel moves only projects of one priority. With `folders` it also writes the folders, as a whole list; without it they stay as they are.
- The rail never sorts itself by state.
- `useRailOrder` shows a move at once. Of two moves in a row, the answer to the first does not take back the second; a refusal puts the rows back and is told at the foot of the list.
- The hub's main-branch work (`hubMainDeps`, `src/service/chain.ts`) goes through the projects in the config's order on purpose.

## Folders

Projects dropped on one another stand in one place of the list, like apps in a folder on a phone (BTN-2660). A folder only changes how the list looks: no settings and no start of its own.

- **State and storage**: `service_state` keeps `projects.folders` (`{id, name, projects}`), `state.folders` is left out while there is none. `src/projects/folders.ts`, shared by the service and the page, holds the rules: a project is in one folder at most, a folder of one project is that project (also after its removal from Even Keel), and a folder's projects stand together in the order, so in the queue too.
- **Look**: a grey tile of up to four squares in the projects' colours, the name under it; an open rail and a phone have a row with the number of projects (and how many are at work, or the question) and a chevron. The lamp is the worst of its projects' (`folderSummary`), the chats their sum. All quiet: the squares are grey. A folder holds its quiet and test projects, which stand in no fold then.
- **Card** (`FolderCard`, a `BottomSheet` on a phone): to the right of the folder, shown by the pointer and pinned by a press; `useFolderCard` closes it by the pointer (unpinned), Escape, a press outside, the pick of a project; `keepBeside` closes it on a scroll of the list. It keeps an unlocked rail out. The name is edited at its top like a project's name; a folder without one is called by the keys of its projects.
- **Alt**: `Alt+N` on a folder opens its card, the numbers move to its rows, the next digit opens the project; letting the modifiers go closes the card. A folder is one place among `Alt+1`…`Alt+9`.

## Quiet and Test

Two folded lines at the end of the list, each with its icon (an anchor, a flask) and a count, amber when a project inside calls. The folded rail drops the words, so the icon is what tells them apart: it stands on the tiles' axis, between equal sides for the chevron and the count, and the shut body between the lines gives its gaps back.

- **Quiet**: nothing has moved for 14 days (`QUIET_DAYS`), the chain is idle, no chat waits or is unread. Having no tasks does not make a project quiet, and one that never moved stays in the list. The fold is the browser's (`even-keel.rail.quiet`).
- **Test**: the projects marked `testProject`, but not the demo's. Its fold is the setting `homeShowTests`, kept by the service, so it outlives a reload and is the same on every device; unfolded, it also lets the boat's lines tell about them.
- **Nothing leaves from under the pointer**: while it is over the rail, the quiet list stays as it was.
- **The open page's project** stands in the main part while its own fold is shut (`liftedNext`), so the page always has its row.

## The page's room

`railRoom.ts`. The rail is 246 px open and 72 px folded, and the page beside it is narrower than the window, so the page's styles do not ask the window's width. `setRailWidth` puts on `<html>`:

- `--rail`, the width the rail takes of the page (0 when unlocked, [The lock](#the-lock)), and `data-rail` while it takes any;
- `data-under`, the steps (1200, 1140, 1000, 900, 640) the room is under: `:where([data-under~='900'])` in place of `@media (max-width: 900px)`. A component asks `useRoomUnder`;
- `data-room`, `wide` from 1100 px of room, where the project page keeps its side column (`useWide`).

`@media (max-width: 760px)` stays for the phone: there is no rail there. Tried and dropped: `container-type` on `.content`, which in some browsers holds the fixed children, and `window.innerWidth`, which a phone's pinch changes.

## Folded

- At a window of 1100 px and less the rail is folded by itself. The person's choice is kept in the browser apart for wide and for close windows (`foldedIn`, `even-keel.rail`).
- A project is a tile of its colour with its lamp and chats on the corners. Pointing at it, or the keyboard's focus, shows the full row beside it; opened by the keyboard it is `inert`, read but not reached by Tab.

## The lock

A button with a lock at the foot, beside the fold (BTN-2647): `useRailLock` (`railFold.ts`), `aria-pressed`, one choice for windows of every width (`even-keel.rail.lock`). Locked, the default, the list stands beside the page. Unlocked, it waits past the window's left edge, `setRailWidth(0)` gives the page the whole width, and the list comes out **over** the page: the page's width changes only at a press of the lock. Folding works in both.

It stands, with no lock, where it could not be called back or would hide the only "Add project": on a screen with `(hover: none)`, and while there are no projects. While the state is not read, the choice holds.

`RailSlide` (`railSlide.ts`) says whether it is out:

| It comes | It goes |
| --- | --- |
| the pointer stays 0.12 s on the 6 px strip at the left edge, under the header | 0.8 s after the pointer left it, the card beside a tile included |
| the keyboard's visible focus comes into it | 0.8 s after the focus left |
| Alt is held till the numbers show | at once on letting go |

Each of these, a project being dragged and an open folder's card keep it out. The pointer is told by what it comes over (`pointerover` on the document), for a window closed inside the list gives no leave. A button already down brings nothing, so a selection swept to the edge does not. A combination pressed with Alt (`Alt+2`, `Alt+0`) shows nothing (`RailKeys`).

- **The mark**: while the list is away and a row `calls`, a 4×56 px amber bar at the edge. Without it a session's question would not be seen.
- **Windows** lie over it (a modal dialog, so the strip gets no press and Alt shows nothing), and one opened from the list stays when the list goes: the browser draws a modal dialog apart from its place in the page.
- **Quiet** takes a list that is away for one without the pointer.
- **In the app** a tab of a site is drawn over the page. `railOver` (`desktop/cover.ts`) puts the slid-out list and the strip on top of a tab that lies in the page itself and cuts them out of its hole. Today a tab lies only in a chat's window, which is over the list, so this has no effect yet.

## Dragging, edges, keys

- **A drag** (`useRailDrag`) starts after 5 px of a mouse, or a finger held for 350 ms (a vibration), at any point of a row but its own controls; a finger that moves first scrolls. What is carried is a ghost in the top layer (over a phone's sheet too), the neighbours move by their own `translate`, so React draws only at the start and the end. The edge of a neighbour makes room for it; its middle half held 220 ms outlines it and drops into a folder (`railAim.ts`). A row of a folder's card is dragged within the card (the launch order) or out into the list, where over a folded rail it is a tile at once; on a phone the sheet goes down once the finger is over its top and the touch element stays in the page. A project from under Quiet or Test goes into a folder alone. The list, the card and a phone's page scroll at their edges, Escape puts all back, the click that ends a drag opens nothing. `setPointerCapture` would take the click from the link. `Alt+↑` and `Alt+↓` move the row in focus, in a card too.
- On a phone the queue's panel moves projects one by one: a project of a folder dragged out of it there comes back to stand beside its folder.
- **The edges** (`RailEdges`): "↓ 2 wait for you" while rows that call are out of sight; a press scrolls to the nearest.
- **The keys** (`RailKeys`, [`hotkeys.md`](hotkeys.md)): `Alt+1`…`Alt+9` by the place in the main part, `Alt+0` the start screen. Alt held for 0.2 s shows the numbers on the rows.
- **A machine's view** dims the projects that are not on it; they keep their places, and one that calls stays bright.

## What it costs

The rail is on every page and must not add to each state event. It reads its part through `useLivePart(readRail)`, which gives the same object until something shown has changed, and a row is `still`: drawn again only when its own data changed. `Rail.test.ts` counts the renders: a session's changed state draws one row, its growing context none.

So no `ProjectLabel`, `useCommand` or `useLive` in the list and its rows: each draws on every event. What needs the whole state (`AddProject`, `RailKeys`) stands apart, and commands go through `useActions`.
