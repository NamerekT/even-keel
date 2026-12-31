# Page: the search bar

A floating bar over any page that finds tasks, chats, sessions, projects, pages and machines among what the page already holds, without asking the server (BTN-2084), and tasks beyond the page through the trackers' own search (BTN-2085, "Tasks beyond the page" below). The code is in `web/src/search/`; the frame of the whole search and its later parts is BTN-1446.

## Calling it

- The header's search button (`SearchButton`), first among the header's right blocks, on a phone too.
- The hotkey action `search`, `Mod+Period` by default (`docs/web/hotkeys.md`). It is matched by `event.code`, so it works in any keyboard layout, and it is the one action of `ANYWHERE_ACTIONS`: it runs while a field has the focus and over an open dialog. A second press closes the bar.
- `openSearch()` (`SearchBar.tsx`) sends the event the bar listens to, for any other control that wants to open it.

The bar is a `<dialog>` opened with `showModal`, put into `document.body` through a portal: the page behind is only darkened (`--scrim`, no blur), it comes in and leaves in 150 ms. Esc and a click outside close the bar alone, never a panel or a dialog under it (the top layer rule of `fromLayerAbove`). A pick closes it too.

## What it searches

The sources are a list, `SOURCES` in `web/src/search/sources.ts`, each a `SearchSource` with its kinds and a `hits(context)` function. The bar asks all of them and merges their hits. The trackers' search answers later and is not in the list: its tasks are merged after the sources' (below).

| Source | Kind | What it reads |
| --- | --- | --- |
| `taskSource` | task | `state.tasks` of every project, open and closed; the facts are the status and the milestone |
| `chatSource` | chat | a project's chats as its page read them for the chats panel (`publishChats`, `web/src/search/pageStore.ts`); only the projects whose page was open in this tab, chats not being in the state; an archived chat is closed |
| `sessionSource` | chat | `state.sessions`, found by the task's key alone (the row's title is "Session", never matched); the fact is the model |
| `settingSource` | setting | the fields of the shared settings and, on a project's page, of that project's panel (ahead of the shared ones there, which then carry the fact "Shared"), from the entries of `web/src/search/settings.ts` (BTN-2087): each entry's label, `?` help and `parts` are read from the dictionaries on every build of the hits, so a change of the page's language rebuilds them; the fact is the field's tab. An entry with `when` is found only in the states the page draws its field in (`switchOnLimit`, this machine's capacity, the project's machines tab). Once the hub has several machines, also each machine's page fields (`MACHINE_PAGE_ENTRIES`: capacity, colour, own configuration), and on a project's page with a machine picked in the header that machine's view of the project (`MACHINE_VIEW_ENTRIES`; the own commands and servers not for the hub's own machine) (BTN-2094); their fact is the machine's name. A machine view's servers are found even when the project has none, the pool not being in the state |
| `projectSource` | project | `state.projects` by key and name |
| `pageSource` | page | the routes of `ROUTES` (`web/src/routes.ts`) whose `search` is a title: home, stats, leaks, the log, accounts, settings, tools, status |
| `machineSource` | machine | the pool's machines, once the hub has more than one (`severalMachines`) |

### Keeping it whole

Nothing new may fall out of the search because its session did not think of it (BTN-2090). Each kind of thing has its own guard:

- **A setting.** `web/src/search/coverage.test.ts` draws every group of the shared settings, every tracker profile's rules and every tab of a project's panel on the `dev:fake` state, in both languages, plainly and with machines elsewhere (`VARIANTS`), collects every `.settings__label`, and searches for each: the hits must hold an entry of that group whose label it is or whose `parts` hold it. A new field fails it with the way out in the message: an entry of its own in `SHARED_ENTRIES`/`PROJECT_ENTRIES`, or its label in the `parts` of the setting it is a piece of (a table's column, one of a list of switches, an end of a time span, a field that shows only beside another). `parts` are matched as the help is, and the landing goes to the setting's own label. The same test fails on an entry whose label no tab draws (a renamed or removed field) and on a group with no entry. A field shown only in a state the variants do not reach needs a variant, not an exception. Fields inside a window a button opens (a source's rules, a milestone, a component) are not drawn, so they are the `parts` of the card the button is on. The same test draws every machine's page of `?machines=two` and a project's machine view for every machine of `?machines=pooledCommands` (there the machines elsewhere are in the pool, so their fields show), and holds `MACHINE_PAGE_ENTRIES`/`MACHINE_VIEW_ENTRIES` to them the same way.
- **A page.** `App` draws its `<Route>`s from `ROUTES` alone, each with a required `search`: `{ title }` — `pageSource` finds it; `{ by: <kind> }` — another source finds each of its pages (a project, a machine), and `routes.test.ts` checks a source of that kind is in `SOURCES`; `{ never: <why> }` — never searched (a wizard, an old address, 404). A page without the field does not compile, a `<Route>` written into `App.tsx` by hand fails `routes.test.ts`, and an id without a page in `PAGES` does not compile either.
- **A panel or a window** opened from a page is reached through its page: the machine panel through `machineSource`, the project's settings panel through its entries. Its fields join the test when it draws them on a settings tab.
- **A new kind of thing** (milestones, labels, components) has no test to catch it: it is a product decision. Whoever adds one decides whether the bar finds it: a new `SearchSource` in `SOURCES` and a row of the table above, or a line here saying why not. Not searched now: milestones, labels and components (they are a task's facts, found through its task), the tracker profiles one by one (their tab is found by its title).

## Matching and order

`web/src/search/match.ts`. The query is split into needles; each is also taken through `latin`, which turns letters typed in the Russian layout into the Latin keys under them ("фис" finds "abc"), and without a leading `#`. A hit's rank is its best needle's: the whole key (4), the key's start (3), the title's start (2), a piece of the key or the title (1), a piece of the `hint` — a setting's help and the labels of its `parts`, never shown (0.5); a bare number is the key's `-N`. The order is rank, then open before closed, then the current project's hits, then the sources' own order.

## Scope, tabs and groups

- **The scope chip.** On a project page the bar searches that project and shows its key as a chip in the field; the chip's × or Backspace in an empty field searches everywhere. Off a project page there is no chip. On `/settings` the chip is "Settings": only settings are found and the tabs are hidden. Both the chip and the "Settings" tab come from `settingSource` being in `SOURCES` (`SOURCES.some(...)` with the kind `setting`).
- **Tabs**: All, then a tab per kind that has one (tasks, chats, settings, projects); Tab moves to the next. Pages and machines show only under All.
- **Groups.** Under All each kind with a tab shows at most 6 rows and an "N more" that opens its tab; a tab shows all.
- **The empty field** (BTN-2103, `idleGroups` in `web/src/search/idle.ts`) shows groups, top down, each under the chip's scope and the tab's kind:
  1. **Active** (`activeIds`) — task sessions that work or wait for an answer (`waitingSessions`), and the chats waiting, working or starting of the projects whose page this tab opened (as `chatSource` has them); those waiting first, then the one last raised (`raisedAt`, the rule of the Chats tab, BTN-2271), so a working session's lines move no row.
  2. **Recent** — the last 8 picks still found, kept in `localStorage` under `even-keel.search.recent`, with "Clear". A picked task the trackers found is kept as a snapshot of its row under `even-keel.search.found`; as the bar opens, the kept ones are checked once through `tasks/known` (`useKeptFound`), and a task deleted since or copied into another tracker under a new key drops out. Picks never expire by time: new ones push old ones out.
  3. **Changed** (`changedIds`) — the state's tasks by their tracker's time of change (`updatedAt`, [`../trackers/layer.md`](../trackers/layer.md), "When a task changed"), newest first; a task its tracker does not date is left out.
  4. **Launched** (`launchedIds`) — projects by their last session's start: the runs of `taskSessions`, `ranAt` and the live sessions, each task's project through `taskProject`. Only without a chip.

  A thing shows once, in the topmost group it fits. Under All a group has at most 4 rows (`IDLE_CAP`), so all fit without a scroll; a kind's tab shows up to 8 (`IDLE_TAB_CAP`). An empty group is left out. Settings changed lately are not shown: there is no dated log of them. After an export from the built-in tracker into another one, the exported tasks look changed at the export's time until touched: no tracker takes a time of change on creation. An import into the built-in tracker keeps the source's time ([`../trackers/import.md`](../trackers/import.md)).
- **Nothing found** under a chip gives "Search everywhere", which drops the chip.
- **The place.** A hit found everywhere on a page with several projects shows its project's key at the right, unless the hit's own key already starts with it.

**The pick holds its row** (`picked.ts`, BTN-2234): it is kept by the row's id, so the trackers' late rows above it do not hand Enter another task; a new question starts at the first row and the top of the list. The bar's height glides to its rows (`useHeightGlide`).

Facts at the right are spans of their own (`.search__facts`), never joined with a dot. On a phone the facts go under the title and the key hints at the bottom are hidden.

## Opening

Every row is a link (`<a href>`), so Ctrl+click and the middle button open it in a new tab; Ctrl+Enter does the same for the picked row.

- **A task** of any project opens its card over the current page: `?task=<key>` through `cardAddress` (`web/src/pages/OpenCard.tsx`). The project page draws the card itself (`OpenCard`); any other page has `PageCard` in `App.tsx`.
- **A chat** of the current project opens its window over the page (`#<chatId>`); a chat of another project goes to that project's page with the window open.
- **A session** goes to its project's page with the task's session panel open (`/p/<id>#<task>`).
- **A project, a page or a machine** — a navigation; the page starts at its top, as after any link (`PageTop`, [`header.md`](header.md)), and so does a pick of the page already open (`startAtTop`).
- **A setting** goes to its address: `/settings?setting=<id>` for a shared one, `/p/<id>?setting=<id>#settings` for a project's (the panel's shared tabs even with a machine picked in the header, `SHARED_SETTINGS`). A machine's page field goes to `/machines/<id>?setting=<id>`; a machine view's to `/p/<id>?machine=<id>&setting=machine.<id>#settings` with the navigation state `MACHINE_SETTINGS` instead, which brings the panel back to that machine's view even from its shared tabs. `useSettingLanding` (mounted by `SearchBar`, so on every page) reads the parameter on any arrival — a pick, a new tab, a pasted link — opens the field's tab through `openTab`, drops the parameter from the address and lands on the field. An unknown id opens the settings at their top.

## Landing

`web/src/search/jump.ts`, the user's decision of 2026-12-10; the mockup was the branch `mock-1446-search`.

- `land(find)` puts the page at its top, waits up to 2 s a frame at a time for `find` to return the element (the tab may still be drawing; `settingField` finds a field by its `.settings__label` text, or a card by its `.settings__heading-title`), resets the element's scroller to its top and scrolls it with its own animation, not `scrollIntoView`: `ease` is soft at both ends, `scrollMs` gives 300 ms plus 0.15 ms a pixel up to 600 ms. The goal (`goalOf`) puts the element's middle at the middle of the visible box — under the sticky `.header` for the page, the scroller's own box for a panel — clamped to the scroller's end; an element taller than the box stands with its top at the box's top (BTN-2710). A newer landing stops an older one's scroll.
- 50 ms before the scroll ends the element gets `.search-target` (`searchBar.css`): a 3 % ↔ 10 % accent tint over it, spread 6 px out by a `box-shadow`, and a 1 px `outline` at `outline-offset: 6px` breathing 12 % ↔ 45 %, on `--motion-blink` (1.2 s). The ring is an outline on purpose: a shadow wider than 1 px paints the whole band in the ring's colour, which the user turned down; the variant without a ring was seen and not chosen.
- `pointerenter` (a mouse, or a finger touching it on a phone) or 10 s swap it for `.search-target-out`, a 400 ms fade.
- With `prefers-reduced-motion` the scroller jumps, the tint and the ring stand still at full, and the end removes them at once.

## Tasks beyond the page

BTN-2085: closed tasks of any age and tasks outside the rules' milestones are not in the state, so the bar asks the service for them. The key and the title are matched; the description only with the "Search descriptions" switch on (below).

**The page** (`web/src/search/remote.ts`, `useRemote.ts`). `RemoteSearch` asks `tasks/search` 300 ms after the typing stops and from 2 characters, a bare number being enough; a key typed in the Russian layout goes in Latin (`remoteText`). A newer query aborts the one in flight, and an answer to an older text never overwrites a newer one (the `asked` counter). It asks only where tasks are shown: not under the "Settings" chip, not on another kind's tab; in the chip's project, or everywhere. While the answer is awaited, the "Tasks" group ends with "Searching the tracker…" and a spinner (`TrackerLine`); the field's magnifier stays and there is no running bar, the last answer's rows stay, and "Nothing found" waits for the answer. Found tasks join the page's hits after them (`withRemote`); a closed one is paler, as on the page. A notice of a tracker that could not search shows in the same line, under what the page found.

**The service** (`src/tracker/search.ts`, `searchTasks`; the route `tasks/search` with `text`, an optional `project` and, from the backlog's field, `among`). For each project in scope it makes one `link.aside` call per reader — the project's own tracker and every feed — through the optional `TaskSource.search(project, text, limit)` (up to 20). A text that is exactly the id of a task the state holds asks nothing; the tasks a reader already holds are filtered out of its answer. A tracker without `search` gets only the exact id, as a batch through `tasks`. A tracker over its rate limit (`TrackerRateLimited`) gives the notice `search.rateLimited` with the minutes to wait; any other error `search.failed`. The adapters:

| Tracker | How | With descriptions (BTN-2096) |
| --- | --- | --- |
| Built-in | `store.search`: one SQL query, `title ilike` or the number | `or description ilike`; no index, no schema step (`pg_trgm` is not used) |
| GitHub | one GraphQL request: `search(type: ISSUE)` for `repo:<owner>/<name> is:issue in:title "<text>"` and, for a number, `repository.issue(number)` beside it | `in:title,body`; the piece is the body's `textMatches` fragment |
| Linear | the `issues` filter: the title `containsIgnoreCase` or the number; not `searchIssues`, which matches comments too | a third `or` branch, `description.containsIgnoreCase`, and `description` among the fields |
| Huly | `title: {$like}` and, for a number, a find by number, in parallel | the full-text `$search` with the `space` filter beside them; its answer has no text (that is a `fetchMarkup` a task), so the row shows only the label |
| Jira | JQL `project = "<KEY>" AND summary ~ "<text>"` through `POST /search/jql`, one page; a named key through `/issue/bulkfetch` beside it, since JQL fails on a key Jira does not have; not `text ~`, which matches comments | `(summary ~ … OR description ~ …)`; the piece is from the ADF description (`adfToMarkdown`) |
| GitLab | `issues?search=<text>&in=title&scope=all&state=all&order_by=updated_at`, one page; a number through `issues/<n>` beside it; relations are not read | `in=title,description` |
| Forgejo | `issues?type=issues&state=all&q=<text>`, one page; `q` matches the body and the comments too, so the answer is kept to the titles here; a number through its own request | the answer as it comes, comments included |

**Search descriptions** (BTN-2096). A switch at the field's right end, before Esc (`.search__switch`, `TextIcon`, `aria-pressed`, the tip "Search descriptions"). Off by default; its value lives in `localStorage` (`even-keel.search.descriptions` = `1`, `useDescriptionsSwitch`) and survives a reload and a new opening of the bar. It shows only on the "All" and "Tasks" tabs, never under the "Settings" chip, and only when a tracker of the scope can search — the project's own or any feed (`describable` in `remote.ts`, by `TrackerView.searches`); it is never shown disabled.

- With it on the request carries `descriptions: true` down to every `TaskSource.search`. A tracker without `search` stays on ids, and the "Tasks" group's tracker line says `search.titleOnly` — "GitHub: titles only", a feed named by its `feedLabel` ("Linear (feed ABC/LIN): titles only"), since a project may read two trackers of one kind.
- The service then returns tasks the page holds too, when they matched by the description alone (`snippet` set), since the page has no descriptions: `withRemote` adds the snippet to the row already shown, never a second row. While a new answer is awaited, the snippet tasks of the old one are dropped.
- A task whose title holds neither the text nor is named by it gets `snippet` (`foundOf`, `src/tracker/search.ts`): `snippetOf` (`src/tracker/snippet.ts`) turns the Markdown into one line of plain text and cuts about 80 characters at words around the first match, the match in its first third, ellipses where cut. A description that does not hold the text as typed (the tracker matched words) gives its start; Huly gives `null`.
- The row (`Snippet` in `SearchBar.tsx`, `.search__row--snippet`) shows the piece as a second line under the title, highlighted as the title is; with no piece, or a piece without the text, the label "in description" (`.search__where`) stands there. Such a hit ranks at least `RANK.description` (0.75, `match.ts`), below a title match. Recent keeps the task without its snippet.

**The backlog's search** (BTN-2348, `docs/web/project-page/chain-and-backlog.md`, "The backlog") has the same switch — `DescriptionsSwitch.tsx`, one stored value, so a press in either place shows in both (`useDescriptionsSwitch` is a `useSyncExternalStore`) — the same request and the same tracker line (`TrackerLine.tsx`). It sends `among`, the ids of the backlog's tasks, so the limit counts only them: a common word would otherwise fill the 20 places with closed and chain tasks. `searchTasks` tells each reader its own ids, skips one that has none and filters the answer; a bare number is asked even when it names a task the page holds, since it may stand in a description. In `TaskSource.search(project, text, limit, descriptions, among)` the built-in tracker, Huly and Linear narrow by number; GitHub, GitLab, Forgejo and Jira cannot ask by it safely (JQL fails the whole query on a key Jira does not have), so they take a full page of the open issues and the service filters it. The page is 100 matches (GitHub, GitLab, Jira) or 50 (Linear, Forgejo); past it the oldest matches are missed. The tracker gets the whole query as one phrase, while the field's own filter asks for each word anywhere: a query whose words stand apart in a description, or partly in the title, does not find the task by the description.

**A copied task** (`docs/trackers/copy.md`) is found by its old key: `movedByOldId` (`src/builtin/export-store.ts`) reads the built-in tracker's export records, and the row shows the new key, its old one kept as an alias that ranks as a key. A copy wins over a task found under the same old id.

Live behaviour of the external trackers' search is unverified: `docs/unverified/trackers.md`, "The search bar's tracker search", "Search by descriptions in the trackers" and "The backlog's search among its own tasks".

## Fake state

`?search=<query>` in `dev:fake` opens the bar with that query typed (`fakeQuery`; `docs/web/fake-states/machines-header.md`). An empty value opens it with the empty field's groups; the fake tasks ABC-14, ABC-19, DEMO-8, OPS-3, ABC-20 and ABC-1 carry an `updatedAt` for "Changed" (`CHANGED` in `web/src/live/fakeState.ts`). The fake tracker search (`web/src/live/fakeSearch.ts`) keeps old closed tasks 12, 27, 31, 44 and 58 of every project; with the switch on, 12, 44 (no text, the label) and 58 match by description whatever the text, and the scope's first page task comes back with a snippet. The backlog's request (`among`) is answered with two of its own tasks, one with a piece and one without (`?backlog=many`). `?searchDelay=<ms>`, `?searchLimit` and `?searchTitleOnly` are in the same fake-states file.
