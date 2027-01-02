# Site data and the sign-ins in it (BTN-2704)

**Site data…** in a tab's ⋯ menu opens a window of the sites the browser keeps something of: **Clear** one, or **Clear all** but the kept ones, which signs the browser out of them. The window is named by what it lists, not by sign-ins (BTN-2865): whether a person signed in cannot be told, and a site visited again saves something and is back in the list. The code keeps the names `signIns` and `sign-out`. One window for two browsers: a machine's ([the profile](../browser.md#the-profile)) and the desktop app's own ([its stores](../desktop/tabs.md#what-a-site-may-do)). A tab watched in a browser asks for the machine's, a tab in the app for the app's. So does a closed tab seen in the app that **Open again** would bring into it (BTN-2866); a closed file of the chat opens on the machine and asks for the machine's.

## What is listed

Nothing can tell whether a person signed in to a site, only that the site saved something. A site is listed when a tab's top page was there **and** it has a cookie or anything in `localStorage`, IndexedDB, Cache Storage or a service worker. A domain that was only ever a frame (ads, counters) is not listed.

- **A row is a whole site** (`siteName`): the registrable domain by the public suffix list, so `mail.example.com` and `docs.example.com` are one row; `localhost` with every `*.localhost` is one, since its cookies are shared by all ports; an IP address is its own. The hosts a tab has been at are in the row's tooltip.
- **Two accounts on one site** are not told apart: a sign-out ends both.
- The pages of a session's files (`<hex>.localhost`, [files.md](files.md)) are no sites.

`SiteBook` (`src/browser/site-book.ts`, used by the machine and by the app) writes down every address a tab goes to, the frames' origins (at most 2,000), the domains of the cookies and what `SAVED_PROBE` found in a page's storage. It is a file, so the list is read with no browser running (a cold start takes up to 20 s):

| Browser | File | The page is looked at |
| --- | --- | --- |
| a machine's | `sites.json` in the project's profile (`host-sites.ts`) | when it has loaded, before its tab closes or goes on, before the browser closes and when the list is read |
| the app's | `userData/site-books/<project id>.json` (`desktop/src/site-books.ts`), in a world of its own the site's code cannot change | when it has loaded, at a step inside a single-page site and when the list is read |

## The kept sites

The lock of a row is "keep when clearing all". It is a mark in the state database (`browser_kept_sites`, a row a project and site), so it holds for every machine and the app. The hub tells a browser what to keep; a machine never asks. A row's own **Clear** works on a kept site too.

## Signing out

The tabs that show a site go to an empty page first, or the page would write its data back, and load their address again after. On a machine the sign-out answers once each tab has its address (5 s at most): a load still on its way would abort the next address given to the tab.

- **Cookies** of every domain of the site, and its entry in `session-cookies.json`, which is written again at once.
- **Storage** of every origin the book knows of the site, and of `https://` and `http://` on its name and its cookies' domains: a machine's browser by `Storage.clearDataForOrigin`, the app by `clearStorageData`, both without cookies by origin, which would take a kept site's of the same domain.
- **Clear all** asks first, with the number of rows. It signs out of everything but the kept sites, the unlisted domains' cookies too. With no lock set:
  - a machine's browser with no tab open deletes the profile whole, which also takes what was saved by a site the book does not know;
  - the app clears the project's whole store, and forgets [what the person let the sites use](../desktop/tabs.md#what-a-site-may-do).

## The road

`GET /api/tab/sites` (the rows and the machine's name), `GET /api/tab/kept`, `POST /api/tab/sign-out` (`{session, sites?}`; no `sites` — all but the kept) and `POST /api/tab/keep` (`{session, site, keep}`), each by the session, for a person who may drive its tabs (`src/service/browser-sites.ts`). The machine's commands are `sites` and `signOutSites`. The app's side is `AppTabs.sites` and `signOutSites`, the ability `sites`; only its marks go through the hub.

A machine or an app of a build before this says that it has to be updated. A hub before it gives a new app no window at all: the old menu line of that page does nothing in the app.

## Limits

- **A site opened before this version** is listed once a tab is there again. Until then only deleting the whole profile takes its `localStorage`; its cookies go with any sign-out of all.
- **A sign-in of HTTP (Basic)** is in the running browser's memory, and no sign-out of one site ends it: in a machine's browser it lasts until the browser closes. The app forgets all of them at any sign-out.
- **A tab of the app watched from another device** opens the list of the machine's browser, not of the app's.

## Tests

`site-book.test.ts` (the rows, the names), `host.test.ts` (the profile's side), `host-sites.test.ts` (a real Chromium: one site and all but the kept, through a restart), `database-kept-sites.test.ts` (the marks), the routes in `server-tab.test.ts` and `browser-sites.test.ts`, the window in `web/src/pages/SignIns.test.ts`, the whole road on a machine elsewhere in `elsewhere-tabs.test.ts`. `dev:fake` shows the window with made-up sites: `?panel=sites`, `sitesMany`, `sitesEmpty`, `sitesAway` (`web/src/live/fakeSignIns.ts`). The app's side was [checked live](../verified/platforms.md) (BTN-2744).
