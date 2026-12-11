# Page: the search bar

A floating bar over any page that finds tasks, chats, sessions, projects, pages and machines among what the page already holds, without asking the server (BTN-2084). The code is in `web/src/search/`; the frame of the whole search and its later parts is BTN-1446.

## Calling it

- The header's search button (`SearchButton`), first among the header's right blocks, on a phone too.
- The hotkey action `search`, `Mod+Period` by default (`docs/web/hotkeys.md`). It is matched by `event.code`, so it works in any keyboard layout, and it is the one action of `ANYWHERE_ACTIONS`: it runs while a field has the focus and over an open dialog. A second press closes the bar.
- `openSearch()` (`SearchBar.tsx`) sends the event the bar listens to, for any other control that wants to open it.

The bar is a `<dialog>` opened with `showModal`, put into `document.body` through a portal: the page behind is only darkened (`--scrim`, no blur), it comes in and leaves in 150 ms. Esc and a click outside close the bar alone, never a panel or a dialog under it (the top layer rule of `fromLayerAbove`). A pick closes it too.

## What it searches

The sources are a list, `SOURCES` in `web/src/search/sources.ts`, each a `SearchSource` with its kinds and a `hits(context)` function. The bar asks all of them and merges their hits; a source that answers later (a tracker's search, the settings index) is one more entry of the list, not a change of the others.

| Source | Kind | What it reads |
| --- | --- | --- |
| `taskSource` | task | `state.tasks` of every project, open and closed; the facts are the status and the milestone |
| `chatSource` | chat | a project's chats as its page read them for the chats panel (`publishChats`, `web/src/search/pageStore.ts`); only the projects whose page was open in this tab, chats not being in the state; an archived chat is closed |
| `sessionSource` | chat | `state.sessions`, found by the task's key alone (the row's title is "Session", never matched); the fact is the model |
| `settingSource` | setting | the fields of the shared settings and, on a project's page, of that project's panel (ahead of the shared ones there, which then carry the fact "Shared"), from the entries of `web/src/search/settings.ts` (BTN-2087): each entry's label, `?` help and `parts` are read from the dictionaries on every build of the hits, so a change of the page's language rebuilds them; the fact is the field's tab. An entry with `when` is found only in the states the page draws its field in (`switchOnLimit`, this machine's capacity, the project's machines tab) |
| `projectSource` | project | `state.projects` by key and name |
| `pageSource` | page | the routes of `ROUTES` (`web/src/routes.ts`) whose `search` is a title: home, stats, leaks, the log, accounts, settings, tools, status |
| `machineSource` | machine | the pool's machines, once the hub has more than one (`severalMachines`) |

### Keeping it whole

Nothing new may fall out of the search because its session did not think of it (BTN-2090). Each kind of thing has its own guard:

- **A setting.** `web/src/search/coverage.test.ts` draws every group of the shared settings, every tracker profile's rules and every tab of a project's panel on the `dev:fake` state, in both languages, plainly and with machines elsewhere (`VARIANTS`), collects every `.settings__label`, and searches for each: the hits must hold an entry of that group whose label it is or whose `parts` hold it. A new field fails it with the way out in the message: an entry of its own in `SHARED_ENTRIES`/`PROJECT_ENTRIES`, or its label in the `parts` of the setting it is a piece of (a table's column, one of a list of switches, an end of a time span, a field that shows only beside another). `parts` are matched as the help is, and the landing goes to the setting's own label. The same test fails on an entry whose label no tab draws (a renamed or removed field) and on a group with no entry. A field shown only in a state the variants do not reach needs a variant, not an exception. Fields inside a window a button opens (a source's rules, a milestone, a component) are not drawn, so they are the `parts` of the card the button is on.
- **A page.** `App` draws its `<Route>`s from `ROUTES` alone, each with a required `search`: `{ title }` — `pageSource` finds it; `{ by: <kind> }` — another source finds each of its pages (a project, a machine), and `routes.test.ts` checks a source of that kind is in `SOURCES`; `{ never: <why> }` — never searched (a wizard, an old address, 404). A page without the field does not compile, a `<Route>` written into `App.tsx` by hand fails `routes.test.ts`, and an id without a page in `PAGES` does not compile either.
- **A panel or a window** opened from a page is reached through its page: the machine panel through `machineSource`, the project's settings panel through its entries. Its fields join the test when it draws them on a settings tab.
- **A new kind of thing** (milestones, labels, components) has no test to catch it: it is a product decision. Whoever adds one decides whether the bar finds it: a new `SearchSource` in `SOURCES` and a row of the table above, or a line here saying why not. Not searched now: milestones, labels and components (they are a task's facts, found through its task), the tracker profiles one by one (their tab is found by its title), the fields of a machine's page and of a project's machine view (no landing there yet).

## Matching and order

`web/src/search/match.ts`. The query is split into needles; each is also taken through `latin`, which turns letters typed in the Russian layout into the Latin keys under them ("фис" finds "abc"), and without a leading `#`. A hit's rank is its best needle's: the whole key (4), the key's start (3), the title's start (2), a piece of the key or the title (1), a piece of the `hint` — a setting's help and the labels of its `parts`, never shown (0.5); a bare number is the key's `-N`. The order is rank, then open before closed, then the current project's hits, then the sources' own order.

## Scope, tabs and groups

- **The scope chip.** On a project page the bar searches that project and shows its key as a chip in the field; the chip's × or Backspace in an empty field searches everywhere. Off a project page there is no chip. On `/settings` the chip is "Settings": only settings are found and the tabs are hidden. Both the chip and the "Settings" tab come from `settingSource` being in `SOURCES` (`SOURCES.some(...)` with the kind `setting`).
- **Tabs**: All, then a tab per kind that has one (tasks, chats, settings, projects); Tab moves to the next. Pages and machines show only under All.
- **Groups.** Under All each kind with a tab shows at most 6 rows and an "N more" that opens its tab; a tab shows all.
- **Recent.** An empty field shows the last 8 picks still found, kept in `localStorage` under `even-keel.search.recent`, with "Clear".
- **Nothing found** under a chip gives "Search everywhere", which drops the chip.
- **The place.** A hit found everywhere on a page with several projects shows its project's key at the right, unless the hit's own key already starts with it.

Facts at the right are spans of their own (`.search__facts`), never joined with a dot. On a phone the facts go under the title and the key hints at the bottom are hidden.

## Opening

Every row is a link (`<a href>`), so Ctrl+click and the middle button open it in a new tab; Ctrl+Enter does the same for the picked row.

- **A task** of any project opens its card over the current page: `?task=<key>` through `cardAddress` (`web/src/pages/OpenCard.tsx`). The project page draws the card itself (`OpenCard`); any other page has `PageCard` in `App.tsx`.
- **A chat** of the current project opens its window over the page (`#<chatId>`); a chat of another project goes to that project's page with the window open.
- **A session** goes to its project's page with the task's session panel open (`/p/<id>#<task>`).
- **A project, a page or a machine** — a navigation; the page starts at its top (`startAtTop`), however it was scrolled.
- **A setting** goes to its address: `/settings?setting=<id>` for a shared one, `/p/<id>?setting=<id>#settings` for a project's (the panel's shared tabs even with a machine picked in the header, `SHARED_SETTINGS`). `useSettingLanding` (mounted by `SearchBar`, so on every page) reads the parameter on any arrival — a pick, a new tab, a pasted link — opens the field's tab through `openTab`, drops the parameter from the address and lands on the field. An unknown id opens the settings at their top.

## Landing

`web/src/search/jump.ts`, the user's decision of 2026-12-10; the mockup was the branch `mock-1446-search`.

- `land(find)` puts the page at its top, waits up to 2 s a frame at a time for `find` to return the element (the tab may still be drawing; `settingField` finds a field by its `.settings__label` text, or a card by its `.settings__heading-title`), resets the element's scroller to its top and scrolls it with its own animation, not `scrollIntoView`: `ease` is soft at both ends, `scrollMs` gives 300 ms plus 0.15 ms a pixel up to 600 ms. The goal (`goalOf`) puts the element's middle at the middle of the visible box — under the sticky `.header` for the page, the scroller's own box for a panel — clamped to the scroller's end. A newer landing stops an older one's scroll.
- 50 ms before the scroll ends the element gets `.search-target` (`searchBar.css`): a 3 % ↔ 10 % accent tint over it, spread 6 px out by a `box-shadow`, and a 1 px `outline` at `outline-offset: 6px` breathing 12 % ↔ 45 %, on `--motion-blink` (1.2 s). The ring is an outline on purpose: a shadow wider than 1 px paints the whole band in the ring's colour, which the user turned down; the variant without a ring was seen and not chosen.
- `pointerenter` (a mouse, or a finger touching it on a phone) or 10 s swap it for `.search-target-out`, a 400 ms fade.
- With `prefers-reduced-motion` the scroller jumps, the tint and the ring stand still at full, and the end removes them at once.

## Fake state

`?search=<query>` in `dev:fake` opens the bar with that query typed (`fakeQuery`; `docs/web/fake-states/machines-header.md`). An empty value opens it with Recent.
