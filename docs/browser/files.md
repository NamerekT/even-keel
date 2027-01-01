# Files of the sessions' browser: both ways, and a session's HTML (BTN-2211)

A session gives files of its folder to a page and gets those a page gives; a person does the same from the page of Even Keel, whatever machine the browser is on. An HTML file of the session opens as a tab. The buttons on the page are in [live-tab.md](../web/session-panel/live-tab.md).

## The session gives a file

`tab_act` has the step `{do:"attach", on:"e5", files:["report/a.pdf"]}`, up to 20 files. `on` is the file field or the button that opens the choice: a field takes the files at once, anything else is pressed first and must open a choice.

- **Only the session's folder** (`fileInside`, `src/browser/folder.ts`): the folder is the `cwd` of the caller's living session. Links are followed and the real path must lie inside. One path outside refuses the whole call before its first step; whether a file outside exists is not told.
- **A foreign site waits for the person's yes every time**, with the names of the files and the site on the card ([consent.md](consent.md)). The site is that of the document the field is in, so a frame of a foreign site asks on a page of our own too. What the step sends after it has its yes already.
- A field for a whole folder, a disabled one, and several files for a field of one are refused in words.

## A person gives a file

- **The page asks**: it opens a choice of files, by the session's press or by a person's click in the live picture. The machine keeps the chooser (`TabFiles`, `src/browser/tab-files.ts`) and tells the viewers `{files: {ask: {id, multiple, accept}}}`; the session is told once in its next answer.
- **The person's page sends** each file by `POST /api/tab/file?watch&ask&name`, its bytes the body itself, and gets an id. Then `POST /api/tab/files {watch, ask, files}` with the ids answers the choice; an empty list cancels it.

- **The bytes are never whole in memory.** The hub hands the body on as it comes. To a machine elsewhere they go as the answer to the machine's own request to `/link/tab/file`, so neither the link's `MAX_BODY_BYTES` nor its queue of commands is touched. The machine writes them into `state/browser/files/<project id>/uploads/`; they stay until the tab closes, since Chromium reads a file only when the page sends it.
- **The guard** lets this one path take `application/octet-stream` instead of JSON, and no other type (`TAB_FILE`, `src/guard.ts`).
- **The server's `requestTimeout` is an hour**: Node.js cuts a request whose body takes longer than 5 minutes, and a large file from a phone does.
- A person's own file asks for no consent.
- The choice is over (`browser.choiceGone`) once it is answered, the session attached something, the page moved on, or the watch is not that device's.
- A phone's own picker hides the page, so its watch closes and opens anew; `give` waits up to 20 s for it. The choice lives on the machine and does not depend on the watch.

## A person drops a file on the page

Files of the person's computer dragged over a live tab, in the mirror and on a picture or a video alike, reach the site where they are dropped (BTN-2814). A tab of the desktop app needs none of this: there the system's own drop reaches the page.

- **What is taken** (`carriesOwnFiles`, `web/src/pages/chatFiles.ts`): files, not a picture or a link dragged off another page, which the mirror refuses (BTN-2812). Nothing while **Element** or **Area** is on. Folders are left out.
- **Held over the page**, the drag goes as input `{kind:'drag', type:'over', types}` with the place, and `leave` takes it away. The machine holds a drag of its own over the page (`FileDrag`, `src/browser/drag.ts`, `Input.dispatchDragEvent`) with names of files that are not there: a page reads no more than the kinds before a drop, so its drop zone lights up. Every `over` sends `dragEnter` before `dragOver`: each event goes to the frame under the point, and a frame of another site takes none without an entering of its own (a repeated one is a plain `dragover` to a page). A way that breaks off takes the drag away (`Held`). In the frame of the mirror `dragleave` cannot tell a way out from a way into a nested frame, so `leave` waits for a `dragover` that does not come.
- **A frame of another site** is drawn empty in the mirror, and the empty document in its place takes the files as the page's own does, the place told on the frame's element (`Acts.files`), or the browser would open a file dropped there. It is not told of a drag that goes back from it to the page: its drop zone stays lit.
- **Dropped**, the files go as those of a choice (`/api/tab/file`, `/api/tab/files`), with the same limits and rights, under an id `drop:…` of the page's own (`DROP_ASK`) and with the place `at`. The page goes on feeling the drag while they are on their way, and the panel says so. The session is told "dropped a file on the page".
- A drop is forgotten once the tab loads another document (`browser.dropGone`): the place was of the old one. So is one whose element of the mirror is gone.
- **A page that takes no files** must not open one: Chromium opens a dropped file in a new tab. A listener in every frame, told after the page's own, refuses a drag nothing took, and a `file:` tab that comes up all the same is closed. A drop on a file field gives the field the files.

## A page gives a file

- **Where it goes**: `.temp/downloads/` of the session's folder, with a `.gitignore` of its own. The answer to the session names the path and the size; a download longer than the call is named by a later answer.
- **The name** is cleaned (`savedName`, `src/browser/downloads.ts`): no path, no control or direction characters, no name Windows keeps for a device. A taken name gets a number, `report (2).txt`, and nothing is written over. A link that leads `.temp` out of the folder is refused.
- **Limits**: 1 GiB a file (`SHARE_LIMIT`), told by its length or by what has come; 50 downloads a tab.
- A foreign site's download is not asked about: the page was let in already.

## The downloads of a chat

The button in the address line holds every file the tabs of the chat have taken, by the agent and by a person, on a machine and in the desktop app (BTN-2479). The page's side is in [live-tab.md](../web/session-panel/live-tab.md#downloads).

- **Who knows the files.** The computer that took them: `DownloadRecords` (`src/browser/download-records.ts`), `downloads.json` beside the browser's files, in the app under its `userData/downloads`. It outlives the tab. A chat remembers its newest 500, with no age limit; one still coming at a start is broken; a file deleted since is told as `gone`.
- **The hub** (`DownloadBook`, `src/service/download-book.ts`) takes each machine's list from its facts and an app's from the line, and keeps them in `state/browser/downloads-hub.json`, so the list stands while a computer is away. Its rows are then `away`, and nothing is saved from them (`browser.fileMachineOffline`, `browser.appOffline`).
- **An app's files are its person's alone** (`AccessBook.personOf`), as its tab is.
- **Routes** (`src/server-tab.ts`): `GET /api/tab/downloads?session&q&from&count` answers the newest 5, one page of the window (100 rows at most) and the totals (`viewOf`, `src/browser/download-list.ts`); `GET /api/tab/download?session&id` gives a file; `POST /api/tab/download-act {session, id, act}` with `cancel` or `retry`, which opens the address anew in the file's tab, so a closed tab refuses it.
- **A file** is always `application/octet-stream` and an attachment: a page's file is never shown on Even Keel's address. From a machine elsewhere it comes in parts, as a shared file does ([link.md](../machines/link.md), "The body limit"); from an app, in parts of 2 MB over its line (`AppDown` `download`, `AppUp` `part`).
- **In the desktop app** (BTN-2434) a person's download in a tab is taken the same way, not by the system's dialog. The agent is not told of it and does not get the file; the agent's own go to the session's `.temp/downloads/`, and the app keeps a copy for the person (`keeps`).
- **The person's file in the app** (BTN-2636) goes to their folder (`FileDeps.own`, [tabs.md](../desktop/tabs.md#the-persons-downloads)), not the session's. Its record says `own`: the file is the person's, so dropping the record never deletes it, and a file moved or deleted since is `gone`. The bytes are read from that path, so a phone or a browser saves it as any other.
- **Dragging a row** (BTN-2798, `web/src/pages/downloadCarry.ts`): a finished file, with a mouse. Where the file lies on the app's computer, the app drags it as a file of the system ([tabs.md](../desktop/tabs.md#the-persons-downloads)). Else the drag carries the download's address in a type of its own (`application/x-even-keel-download`) and as `DownloadURL`, which Chromium saves as a file outside the browser. The chat's field and the panel read the bytes at the drop; only an address under `/api/tab/download` is read, as a drag of another site may claim the type.

## A session's HTML as a tab

`tab_open` takes `file` instead of `url`: an `.html`, `.htm`, `.xhtml` or `.svg` of the session's folder.

- **It is a site of its own** (`SessionFiles`, `src/browser/session-files.ts`): a server on loopback gives the file's folder at `http://` and a random token, `.localhost` and the port. `file:` stays closed. The page keeps its own storage, and the files beside it work by relative links.
- **The way out is closed**: nothing above the file's folder, no hidden file or folder, no link that leads out, no other method than GET and HEAD. The token is in the host's name, so another page neither guesses nor reads it (`no-referrer`, `Cross-Origin-Resource-Policy: same-origin`). It is good while the session has a tab, and while a call that may hand it to the desktop app is at work (`BrowserRoad.opening`, BTN-2635): no tab is known to stand at it before the app answers.
- **The address outlives a restart** (BTN-2592): the tokens, their folders and the port are kept in `state/browser/file-sites.json`, so a tab in the person's app reloads and finds the files beside it. A port taken meanwhile gives another one: the machine's own tab is moved to it, a tab of the app is not.
- **For the person**: `POST /api/tab/open {session, file}` opens it in the tab that shows it already, or in a new one named by the file, and answers `{tab}`. It never downloads Chromium: without one the answer is `browser.noEngine` at once, and the page shows the file in a frame of its own, with a line that offers the package or names the `cause`; a browser that is late or did not start has a button there ([media.md](../web/session-panel/media.md#a-files-tile-and-tab)).

## The reminder about a file only named

A model skips a line in a skill, so a hook of the package (`plugins/browser/hooks/named-page.mjs`, BTN-2574) looks at the last message of each turn. An HTML file named there by its path and shown in no tab brings the session a reminder of `tab_open`, with the turn going on (`decision: block`). The person has read the answer by then, so the reminder says not to write it again. It is only a reminder: a session that thinks the file is not for the person ends the turn.

- **The paths** (`named.mjs`): relative or whole, with either slash, spaces, quotes or as a link. A name counts only when the file is on the disk. Several files make one reminder.
- **Which of them the session could show** Even Keel of the session's machine says, not the transcript, which every agent writes its own way: `POST /api/sessions/<id>/pages {files}` answers `{pages: [{path, file}]}` (`UnshownPages`, `src/browser/unshown.ts`). Left out are a file `tab_open` would refuse and one shown by a tab, on the machine or in the desktop app. A machine elsewhere answers it itself ([link-hooks.md](../machines/link-hooks.md)).
- **It is silent** for a chain session (nobody watches its answer, and its folder goes after Done), a subagent, a turn that a `Stop` hook has already continued, and a file git tracks: that is the project's code. The same goes for a machine with no browser yet and an Even Keel or an app that does not answer.
- **Only while the chat's set has the package** (`unshownOfChats`, BTN-2577): the project's choice and the chat's own over it, as of the question. A package installed or in the catalog is not enough, and one turned off in a live chat takes `tab_open` away at once while its hooks stay loaded ([gateway.md](../packages/gateway.md), "A set that changes while the session lives").
- **Once a file and session**: the paths told are in `even-keel-named-pages/<session>.json` of the system's temporary folder, written before the reminder.
- **Agents**: Claude Code, Codex and Copilot run the plugin's hook. OpenCode does not: a turn of `opencode run` has no stop that could be continued, so there is no reminder there.

## Who may

The routes go by the rule of the live picture (`sessionPlace`, `src/service/tab-place.ts`): a session Even Keel started, its task not closed. An upload and a choice are taken only from the device that opened the watch.

## What does not work

- **A page that sends some 600 MB as the raw body of one request loses its browser**: Chromium itself ends on it, and the next call starts another. 300 MB go through whole, in about 16 s; a form and `FormData` have no such limit. What keeps the machine's process out of it: [browser.md](../browser.md), "The pipe".
- A choice of a whole folder: the session is told, the person is not asked.

## Tests

`files.test.ts` runs both ways on the real Chromium with 30 MB, hashes and the growth of memory (`files.fixture.ts`); `drag.test.ts` covers the drag over a page and the drop; `folder.test.ts`, `session-files.test.ts` cover the paths. The reminder: `unshown.test.ts` and the tests in `plugins/browser/hooks/`. The legs: `src/link/tab-carrier.test.ts`, `src/server-tab.test.ts`, `web/src/live/tab.test.ts`, and the scenario `elsewhere-tabs`. The card on fake data: `?consent=file`.
