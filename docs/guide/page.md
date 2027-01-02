# The page

Everything is driven from one web page: the chains, the sessions, the accounts and the settings. This part of the guide walks through what you see there — a project's chain, task cards, notices, the event log and the status screen — and ends with the smaller things: hotkeys, the language, the theme and the tray icon. The chat with a session has [a page of its own](chat.md).

- [The project list](#the-project-list)
- [The start screen](#the-start-screen)
- [The project page](#the-project-page)
- [Task cards](#task-cards)
- [Notices and warnings](#notices-and-warnings)
- [The event log](#the-event-log)
- [Status](#status)
- [Settings tables](#settings-tables)
- [Reporting a problem](#reporting-a-problem)
- [Search](#search)
- [Hotkeys](#hotkeys)
- [Languages](#languages)
- [Theme](#theme)
- [Elsewhere](#elsewhere)

## The project list

The list at the left of every page has all your projects. Press one to open it. On a phone the list is a screen of its own: press the logo to get to it. A row shows:

- **A lamp**, the project's key and name.
- **What goes on**: the task at work, with `+2` when two more run beside it; **Question** or **Paused**; until when the usage limit holds it; its place in the queue; how many tasks are ready to start; or when its last chat was. When something went wrong the word is red: point at it to read the whole error, and open the project for the button that fixes it.
- **Chats** at the right: a yellow number for the ones waiting for your answer, a blue one for answers you have not read. Press it to open the project's chats.

The list never sorts itself. Drag a row to where you want it, or press Alt+↑ and Alt+↓ on the row in focus. On a phone hold a row for a moment until it lifts, then drag it; moving at once scrolls. The queue keeps the same order: of the projects waiting for a free place, the higher one starts first. Even Keel keeps the order, so every computer shows the same one. To take a project out of the queue, open it and press **Stop**.

**Folders** put projects that belong together, or that you have set aside, into one place, like apps on a phone. Drop a project on the middle of another one and hold it there a moment: the two become a folder. Drop more on it the same way. A folder changes only how the list looks and where its projects stand in the queue (together, in its order); it has no settings of its own. Point at a folder to see its projects in a card beside it, press it to keep the card open; on a phone it opens from the bottom of the screen. In the card:

- press the name at the top to rename the folder (empty removes the name);
- drag the rows to change their order;
- drag a project out into the list, to any place or another folder. A folder left with one project disappears.

A folder's projects stay in it: they do not move to **Quiet** or **Test**. Alt and a folder's number open it, and the next number opens one of its projects.

Two folded lines stand at the end of the list:

- **Quiet**, marked by an anchor — projects where nothing has run and nobody has written for 14 days. A project comes back by itself once something happens there.
- **Test**, marked by a flask — your [test projects](stats.md#test-projects).

When a project that needs you is out of sight, a mark such as "↓ 2 wait for you" stands at the edge of the list; press it to scroll there.

The button at the bottom folds the list to coloured tiles; point at a tile to see its whole row. In a narrow window the list starts folded. **+ Add project** is beside the button, above it when the list is folded.

The lock beside it says whether the list stays on screen. Closed, as at first, it always does. Open, the list slides away past the left edge and the page takes the whole width. To bring it back, rest the pointer at the left edge of the window, reach it with Tab, or hold Alt (Option on a Mac); it comes out over the page and goes again a moment after you leave it. While it is away, a yellow mark at the edge says that a project waits for you. A phone and a tablet have no lock, nor has a list with no projects yet. The browser remembers your choice.

## The start screen

![The start screen: the list of projects and a sailing boat on the sea with a line over it](images/start-screen.webp)

Even Keel opens here, with no project picked; the logo and Alt+0 bring you back. A boat sails on a sea that fills the screen, and over its mast run lines that joke about what your projects are up to. Press a line for the next one.

With no project yet there are two buttons in the water under the boat: [**Add a project** and **Look at the demo**](setup.md#the-demo).

## The project page

![The project page: the chain of a milestone on the left, the open task's card on the right](images/project-page.webp)

### The legend

The **?** tab after **Settings** at the right of the project page opens a legend beside the chain, so you can check one against the other. It is grouped by location — the header, project row, tabs, task card and session strip — and says what each lamp and shape of a row means and each sign of the header that has no words on it: the limit rings, the account dot, the gear. Its queue and account samples match the header. State marks have different shapes as well as colours.

Besides tasks, the chain may show rows of its own: a fix of a red `main` ([CI](ci.md)) and a carry, the session that brings a release branch's fixes into the main branch ([Carrying fixes forward](ci.md#carrying-fixes-forward)). These rows show their state beside the row key.

### A task's row in the chain

![A milestone's rows: the running task with its current action and context, the tasks waiting their turn below it](images/chain-rows.webp)

A task's row in the chain shows its live session:

- a ring for the prompt cache that drains until it goes cold; on the current task's row it stands left of the lamp;
- the context with its percent in blue, amber or red by its level;
- the account's initial when the session runs on an account other than the project's;
- a counter of context resets — every handoff plus every compaction of the agent's own — hidden while there are none; a closed task keeps that counter on its archive row.

While the session works, the title has the first line to itself and the second is one field: what the session is doing right now, filled up to the context level with a clear edge, the percent, resets and initial at its end. A session that waits for a reply, rests or has stopped keeps the row on one line, with the context as a small bar. Point at a part for its figures: the minutes left in the cache, the tokens, the account's e-mail, the resets by kind. A session whose context window is not known shows the token count alone.

### The archive

The **Archive** line above the chain holds the project's closed tasks of every milestone and age, in the order they closed, the last closed nearest the chain; on Huly, which keeps no closing time, a task the chain did not close itself stands by its last launch. Canceled tasks and duplicates are not there: they are in the archive of **Outside the chain**. Press it to open the latest page and **N more** for older ones; on the built-in tracker, Huly and GitHub the older pages are read from the tracker as you ask for them, and the pressed button spins meanwhile. Huly and GitHub cannot list tasks by closing time, so there the older pages go by the last change of a task. A link to a closed task opens the archive down to it. On Linear, Jira, GitLab and Forgejo the archive holds only the closed tasks of milestones that still have open ones and those the chain ran in the last week.

## Task cards

A click on a task's title opens its card: the description and comments rendered from Markdown (on Huly with the replies of a comment's thread under it), labels with what each means to the chain, milestone, priority, and the tasks it blocks, waits for or relates to.

![A task card: the Question label's warning above the description, To the backlog at the top of the side column, then the estimate, priority, the milestone pick, Launch, labels and attachments](images/task-card.webp)

On a phone and in a narrow window the card opens with the description, and one line above it shows the priority, the milestone and the launch profile. Press that line to slide in the panel with all the fields and links. The panel stays open while you change things in it; close it with ✕, a press to the left of it or "back", and you are on the card again.

A task number such as `ABC-12` in a description, comment or journal entry opens that task's card, for tasks of any project or feed in Even Keel. A number inside code, an address or a link's text stays as written.

The milestone on the card is a pick: choosing another one moves the task there in the tracker at once, and the chain reorders. Tracker changes reach the page on the next poll, every 30 seconds; the refresh button in the project head reads the tracker now.

### Into the chain and back to the backlog

**Into the chain** takes a backlog task in, so the phone rarely needs the tracker's own page. It is on the card, in the backlog panel, and on the chain row of a task that waits for this one (a row with a lock). It puts on the first required label if the task has none and moves it out of a backlog status where the tracker has one.

**To the backlog** is its mirror, in the card and on a chain row you point at: it takes the required labels off and moves the task to a backlog status where there is one. It is not offered while a session works on the task.

On GitHub and GitLab, which have no backlog status, the backlog is the open issues without a required label, so the two buttons only put that label on and take it off. An outsider's issue in a public repository waits for **Into the chain** even with no required labels ([Whose text a session reads](security.md#github-gitlab-and-forgejo)).

### Answering a question left in a task

A session that could not go on without you may leave its question in the task and move it to the backlog, as in [unattended mode](chain.md#unattended-mode). The card of such a task says **Waits for an answer** at the top. Press **Answer**, write it and press **Answer, into the chain**: the answer goes to the task as a comment, the question label comes off and the task is back in the chain, where its next session reads what you wrote. It works the same with every tracker.

If the tracker took the comment but not the rest, the card says so. Press the button again: the comment is not written twice.

When the session is still waiting in its chat, the card has **Open the chat** instead, and you answer there.

### The backlog panel

The backlog panel shows a task's provider and model next to its key when its card set them, and has a search field under its head: it keeps the tasks whose key, title, provider and model or milestone hold every word typed, with the found words marked in the rows, and Escape clears it before it closes the panel. The switch at the field's right end, the same as in the search bar, also searches the tasks' descriptions: a task found by its description shows the matched piece under its title, or **in description** where the tracker gives no text. The tracker looks for what you typed as one phrase. A long backlog shows its first 50 tasks and a **More** button for the next 50.

On a phone the panel covers the chain. After **Into the chain** it stays open with your search, so you can send several tasks in a row; a note at the bottom says which number the task took, and **Show** in it closes the panel and scrolls to the task.

### Outside the chain

The switch above the chain has a third view, the crossed-out eye: the open tasks that are neither in the chain nor in the backlog.

- **What is there:** tasks with an excluding label (such as `Manual`), tasks in a milestone the project's rules leave out, and tasks in a status the rules count as closed while the tracker still has it open.
- **Grouping:** by that reason, inside a group by milestone and inside a milestone by status, from In Review down to Backlog; a task with several reasons goes under the first in that order. A row's dot is its status's colour, its name in the tip.
- **Held chain tasks:** a task here that blocks a chain task also stands dim with a lock in the chain over the task it holds; here it has a small lock after its key, and its tip names the chain tasks it holds.
- **Order:** the switch next to the view switch sorts the tasks of each status newest first, oldest first or by priority; this view keeps its own choice, apart from the backlog's.
- **Closed tasks** the label or the milestone kept out, and every canceled task and duplicate, go into the folded **Archive** at the top, the last closed at the bottom; **older** adds 16 older ones above them while the rows you see stay in place. It is shown only when there are any.
- **Folding:** the milestone group starts folded, since it is mostly old milestones' leftovers, and the page remembers which groups you folded, per project on this device. A group shows 50 tasks and then **Show more**.
- **A row** only opens the task's card: to bring a task into the chain, take its label off or change its milestone there. A status changed in the card moves the row at once. The view reads the tracker each time you open it.

## Reports

A report says what the chain did over a day or a week. Reports are a preview and are off until you press **Turn on** in the **Reports** card of the project page, under the strip of stats. Each project has its own.

- **What is in one:** how many tasks were done, how many wait for you, how long the sessions worked and how often a limit ran out; then the tasks that wait, what each account's limits lost, the done tasks and the lines of code with the tests apart. The red branch and the cost are off at first; the cost needs the [statistics](stats.md).
- **Opening things:** press a task to see its card over the report. **Open chat**, there while the task's session waits for your answer, opens the chat over the report. Closing the upper window brings back the one under it as you left it.
- **The cost** says what it went to: the sum by kind of token, then the tasks and chats, each with its share of the 5-hour limit and its money. Press a task or a chat to open it over the report; a task not done yet is marked.
- **The tables** of limits, done tasks and cost sort at a press on a column's head. Past 16 rows they get a search and pages.
- **The limits** are of whole accounts, with every project that used them: a provider does not say what one project took.
- **The card** shows the last seven. **Show all** opens the rest, with a search by date (`24 Dec`) or by a task's key.
- **Settings:** the sliders icon on the card, **What to show** in a report, or **Reports** on the **Notifications** tab of the project's settings. There you set when the daily one comes and what stretch it covers, the day and time of the weekly one, and the blocks you want to see. A block you hide is only hidden: turn it on, and the old reports show it too.
- **The notification** goes to all your [channels](remote.md); turning the reports on switches it on in each. The reports of several projects that come at the same time are one notification and one window with a tab per project. In the quiet hours it waits for their end.
- **When Even Keel was off,** you hear only of the last daily and the last weekly report, however many were missed. The other days with work go into the card without a word, and days when nothing could run have no report.
- **A machine that was not connected:** the report says whose numbers are missing and fills them in by itself later, without another notification. What that machine's accounts spent meanwhile counts in the period in which it came back.

## Notices and warnings

Notices under the header stay with it as you scroll; when there are many, their area scrolls separately.

### Closing warnings

Every banner and project band has **Got it**: it hides that band on every device until what it says changes — another verdict of a remote, another CLI version, another error.

A warning also has **Don't show again**, which turns that kind of warning off: for the project, when the band is a project's, or for all of Even Keel. Settings → **Page banners** lists the kinds with a switch each and turns back on what was turned off; a project's own Notifications tab can show or hide its kinds over the shared choice.

A conflict of a hook or `settings.json` between two machines is such a warning too: hiding it leaves the newer version in the file, and turning the kind back on shows the open conflicts again.

Errors that stop a chain, such as a broken config, only take **Got it**.

### Notifications in the corner

What waits for you also gets a notification in the corner while the page is open, with **Open** to the project:

- a chain stopped on the usage limit; in a session's usage-limit notice, the **?** beside the project settings button tells which account the session runs on and how to start sooner (press it again, Escape or outside to close the tip);
- a red `main`. CI failures give one notification per project and commit, naming the failed CIs and updating in place when another fails. A closed notification returns only if a newly failed CI now holds the chain; an optional CI failure alone does not bring it back;
- a session's question;
- a task's session that stopped and waits for you, with how its last message begins. It comes after about two minutes of rest. Codex, OpenCode and Copilot always ask this way in a project without the `tasks` package: answer in the session's chat. A session that stopped on an error says so, with the error, instead;
- a task skipped in [unattended mode](chain.md#unattended-mode) because its session waits for you;
- a carry that hit a conflict. It goes away once an agent is assigned to resolve it, and a conflict assigned automatically gets none; if you **Skip** that session while the conflict remains, the notification returns;
- a task that left the chain with its work not committed or not merged.

**Close** takes a notification away. On a phone or a tablet you can also swipe it to the left or to the right; start a little away from the edge of the screen, where a swipe means "Back".

An error on a card says what to do, and where a setting, an access profile or an account fixes it, a button under it opens that place.

## The event log

**Log** in the header is the event log: launches, stops and settings changes, questions, sessions that stopped and wait for you, tasks skipped in unattended mode, usage limits and the sessions stopped on them, accounts whose limits cannot be read, a red main, a carry conflict, work left in a folder, a chain paused on an error, a project's package problems, a CLI on a version Even Keel was not checked against.

- Even Keel writes it also while no page is open and keeps the last 3000 entries. A warning that goes away and comes back later is a new entry.
- A warning or an error that comes while the page is open shows in the corner for 12 seconds while the tab is in sight — a hidden tab holds it until you come back — and stays in the log.
- The count next to **Log** is what this browser has not seen there yet, red when one of them is an error; opening the log marks it all read, filtered or not.
- Each entry names the task or project it is about in a column of its own, a link to it.
- Above the log, choose a level, category or project to narrow the entries; combined choices must all match. A level shows itself and everything more serious: **Warnings and errors** or **Errors only**. **Reset** clears the choices, and an empty result offers **Reset filters**. Filters are kept in the page address, so a copied link or a reload keeps them. On a phone the choices are behind the funnel button beside the title; what you have chosen stays named under the title while they are folded.

## Status

The gear at the end of the header opens a menu:

![The gear menu open: Settings, Status with a green dot and all good, Tools, Hotkeys, the theme switch, the Unattended switch, Documentation, Report a problem, and the version with a newer release available](images/gear-menu.webp)

The gear has a dot when something is wrong, and the menu's **Status** row leads to `/status`, one screen:

- a line on top that says all is well or names the problems, with a button for the first;
- a tile each for the service itself, the reading of the limits, the settings and the statistics collector;
- a card per tracker account in use: whether it answers and when it last did, its error in plain words, the projects and task feeds it reads (those not read for a while marked), a **Check** button that reads them now and **Open profile**.

![The status screen with one problem: the line on top names the account that lost its connection with Open profile, four tiles all green, and a card per tracker account with Check and Open profile, the failing one showing its error](images/status-screen.webp)

The menu's **Documentation** (on a phone, in the menu button's sheet) opens this guide on the documentation site, in a new tab. The site shows the latest release.

## Settings tables

Lists in the settings — milestones, commands, labels and the like — are tables you type into:

- The empty row at the bottom is a new row. Once you start typing in it, it is saved with the rest; **+** or Enter adds it to the table so you can start another (Ctrl/Command+Enter in a multiline cell). The project wizard keeps a started milestone row the same way when it adds the project.
- Missing required cells and repeated keys are marked when you leave the row or save, and must be corrected before saving.
- Reverting a field or tab clears its started row.
- Unsaved table input survives going to another page and back while the page stays open; reloading the page discards it.

A config file imported while a form is open (`npm run storage -- config-import`, [Configuration](config.md)) keeps your edits of fields the import did not change and marks a field changed in both.

## Reporting a problem

**Report a problem** in the gear menu, above the version (on a phone, in the menu button's sheet), leads to Even Keel's repository on GitHub, in a new tab:

- **Bug** — the bug form;
- **Broke after a CLI update** — the form for a part an agent's CLI update broke;
- **Can't get it installed** — the short form for a stuck setup or first run;
- **Question or idea** — the repository's Discussions.

The forms come with your Even Keel version and the version of each agent's CLI your sessions run on already filled in; the OS and the other choices are yours to pick. Nothing is sent by itself: you see the form, fill in the rest and decide. Even Keel collects no telemetry, so this is the only way it learns something broke.

A vulnerability goes privately, not as an issue: the last line, **privately only**, opens a private security advisory ([SECURITY.md](../../SECURITY.md)).

## Search

The magnifier button in the header, or Ctrl+. (Cmd+. on a Mac) anywhere — even while you type in a field or with a window open — brings up the search bar over the page. It finds tasks by key or title, open and closed, the chats of projects whose page you opened, a task's sessions by its key, projects, the page's screens (Stats, Log, Accounts and the rest), the machines of a pool and settings by the names their fields have on the page, in the page's language — the words of a field's **?** help count too, below its name. Letters typed in the Russian layout count as the Latin keys under them, so "фис-6" finds ABC-6.

- On a project page the search stays in that project, shown as a chip in the field, and finds that project's settings besides the shared ones; its × or Backspace in an empty field searches everywhere, and so does **Search everywhere** when nothing is found. On the Settings page the chip is **Settings** and only settings are found.
- Tasks the page does not show — closed long ago or outside the chain's milestones — are found in the trackers themselves, by key, number or a piece of the title, a moment after you stop typing; meanwhile the tasks group ends with **Searching the tracker…**. A task copied into another tracker is found by its old key and shown with its new one. When a tracker refuses, for example over GitHub's search limit, the bar says so under what the page found.
- The text icon at the field's right end, **Search descriptions**, makes the trackers match task descriptions too; it stays on until you turn it off. A task found by its description shows a piece of it under the title, or the label **in description** where the tracker gives no text. A tracker that searches titles only says so at the end of the tasks group. The icon is on the **All** and **Tasks** tabs, and only where a tracker of the project can search.
- The tabs narrow the results to one kind; Tab moves between them. Under **All** a long group shows its first rows and a **more** link to the rest.
- An empty field shows, top down: the chats and sessions that work or wait for your answer, the last things you picked (**Clear** forgets them), the tasks the tracker changed lately and, off a project page, the projects run lately. Each thing shows once, in the topmost group it fits.
- ↑ and ↓ move, Enter opens. A task opens its card over the page you are on, a chat its window, the rest goes to its page, which starts from its top. A setting opens its settings on its tab and scrolls until the field is in the middle of the screen, where it softly blinks until you point at it or touch it, or for 10 seconds; with reduced motion the page jumps there and the field is outlined without blinking. Ctrl+Enter, Ctrl+click or the middle button opens it in a new tab.
- Esc or a click outside closes the bar alone, leaving any panel under it open.

## Hotkeys

- Ctrl+. (Cmd+. on a Mac) opens the search bar on any page, even while you type in a field or with a window open.
- On a project page Ctrl+Enter (Cmd+Enter on a Mac) starts the chain, or resumes it from a pause; a running chain is left as it is.
- Alt+1 to Alt+9 (Option on a Mac) open the first nine places of [the list](#the-project-list), Alt+0 [the start screen](#the-start-screen), also while you type in a field. Hold Alt to see the numbers on the rows. On a folder, keep Alt held and press the number of a project in it.
- A double click on a chain task opens its card.
- Other keys do nothing while you type in a field or a window is open, except the chat's own, which work while you type a reply: Ctrl+B (Cmd+B) opens and closes the task panel, Ctrl+Alt+B (Cmd+Option+B) [the panel beside the chat](chat-panel.md), and Ctrl+M (Control+M on a Mac too) turns the [microphone](dictation.md) on and off. None of them can be set to Enter, which the reply box keeps.
- In the settings and in a tracker's window Ctrl+S (Cmd+S) saves, like the save button, even while you type in a field; with a tracker's window open over the project settings it saves the window.
- Ctrl+Z steps back the last field you changed in the open section, and Ctrl+Shift+Z (or Ctrl+Y) brings it back, until you save; in a text field they undo and redo the typing as usual. Undoing all the changes at once stays a button.

**Hotkeys** in the gear menu (not on a phone, which has no keyboard) shows them and changes the combination. It turns down one taken by another action or by the settings' fixed keys, a bare key other than F1–F12, and the ones a browser keeps for itself, such as Ctrl+W. Your combinations are kept in this browser: another browser, a private window or another address of the page (`localhost` and `127.0.0.1` count as two) starts from the defaults.

## Languages

The page is in English or Russian; the prompts Even Keel sends to sessions can be in either, separately.

## Theme

The page is light or dark. **Settings** → **Interface** → **Theme** and the gear menu (the menu button on a phone) offer **System**, **Light** and **Dark**.

**System** is the default: the page follows your device's theme and changes with it on the fly. The choice is kept in this browser only, so a phone and a desktop can each have their own.

## Elsewhere

- **Updating:** a newer release gets a mark next to the version in the gear menu (as in [the menu above](#status)) and a notification; both open the update window ([From the page](updating.md#from-the-page)).
- **The tray (Windows):** `even-keel install` puts Even Keel's icon in the tray, with a dot for its state and a menu ([Windows: a start at sign-in](service.md#windows-a-start-at-sign-in)).
- **Tips** close when you scroll the page or another area outside the tip, or resize the window; scrolling inside a tip keeps it open.
- **A lost connection:** the page keeps its last data and reconnects by itself; commands are never repeated automatically.
