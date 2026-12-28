# Changelog

All notable changes to Even Keel are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **A browser for the sessions (preview)**: with the `browser` package on, a session opens, presses and reads web pages in a browser of its own, and you watch and drive them in a tab beside the chat. It is off until you turn it on.
- **A long token without a terminal**: **Get a token** in the sign-in window gives the link and takes the code, on this computer or a machine of the hub, from a phone too. Pasting a token of `claude setup-token` still works.

### Changed

- **Sessions may create components and labels** on the built-in tracker: both switches, in **Components** and **Labels**, are now on by default. A switch you turned off stays off.

## [0.4.4] - 2026-12-22

A patch of 0.4: files of any size to and from a session on another machine, chat drafts that outlive a reload, and a chat on an iPhone that holds its place.

### Added

- **Your rules in `~/.claude/rules`** reach sessions in account folders again and are the same on the hub and every machine: Claude Code stopped reading them there since 2.1.347.
- **A session stopped on a spent limit says so**: its chat ends with a line that names the reset and links to the session that took the task over, and **Log** has an entry.

### Changed

- **Copilot sessions take what Even Keel adds as yours**: the handoff ask on a full context and your chat messages reach them mid-turn, at the next tool call. A small model may still ignore one.
- Codex sessions run without Codex's sleep tool, so a turn can no longer put itself to sleep for hours.
- Stats price GPT-6.3 Astra, Opus 5.6 and Sonnet 5.6 by their own prices, and correct those of GPT-5.6 Sol and of Sonnet 5.5's cache reads.
- Checked against Claude Code 2.1.356 and codex-cli 0.179.0.

### Security

- parse5, which reads the HTML in a task's text on the page, and Vite, which only builds the page, are raised past their security advisories.

### Fixed

- **Large files between a chat and another machine**: a file over about 6 MB from the session reaches the page, and one of about 40 MB sent to the session no longer cuts that machine off the hub.
- **A chat no longer reads forever** when a machine does not answer: within a minute it says so, with **Retry**. A file downloads once at a time.
- **An unsent draft stays**: it outlives a page reload, and **Continue in new session…** takes its text and files along. No letter is lost while the feed is drawn anew.
- **The chat on an iPhone**: opening the keyboard no longer drops it half a screen, and the feed no longer jumps when the text of a shared file comes late, even while it still coasts after a flick.
- **A chat whose session went on as a copy** keeps its feed, sent messages and place at once, and shows its whole history from the start.
- **A Claude sign-in after the computer was off** is renewed only over a connection that holds, so that a lost answer does not empty it.
- A turn started by another session's message is seen as a turn on the page and in the stats.
- A machine's accounts on the page follow a change at once, not up to 30 seconds later.
- A release project's carry whose release commit is not in the main branch yet no longer starts a landing with nothing to land, and a session of an earlier carry or fix stays with that one.

### Known issues

- **Copilot on an Intel Mac**: Copilot CLI 1.0.128, the version **Checked** runs, does not start there, a [fault of its own build](https://github.com/github/copilot-cli/issues/5782). Install an earlier one, reported to work, with `npm install -g @github/copilot@1.0.127` and set **CLI version** of Copilot to **Yours**.

## [0.4.3] - 2026-12-16

A patch of 0.4: the chat on a phone holds still over the keyboard, project chats keep their tools through a package update, and messages to sessions on other machines are not lost.

### Changed

- **The checkpoint ask comes 45k tokens before Claude's compaction**, never earlier by the context's size, and the settings show the threshold in force under the shares.
- **A picture in the viewer zooms and drags as in a photo viewer**: a pinch, a double tap and one finger, over the whole room above the dock, with no scrollbars.
- A machine's sign-in window counts the sessions running there and the open tasks set to run on it, and says nothing where it cannot know.
- Checked against Claude Code 2.1.350, codex-cli 0.178.0 and Copilot CLI 1.0.128.

### Fixed

- **The chat on a phone over the keyboard**: the window no longer moves under a finger or lags the keyboard opening and closing, in Safari on iOS 26 too; a long draft with files scrolls so the row of buttons stays whole; the page no longer stays scrolled past its end after the keyboard closes, so the chat and its sheets take taps; the strip under Safari's bars is the chat's colour.
- **An open list, menu or tip on a phone** stays beside its field as the keyboard comes or goes.
- **A project chat keeps its tools** through a package update and after the last task on the old install ends; its stop or archive lets the old install go, on the hub and on machines.
- **A chat message to a session on another machine** is delivered once that machine's hook got it; one the hub answered too late waits for the next hook instead of being lost.
- **A Claude folder that another machine polls** has its sign-in renewed before the access runs out, instead of losing it.
- **Windows with non-Latin letters in the user folder**: `even-keel uninstall` stops the host and finds the service, and the `EvenKeel` service is no longer lost to the console's code page.
- A release project's tasks that a machine of the pool landed are carried forward from the shared remote, and the hub's own checkout follows such a landing even when the hub is not in the project's pool.
- An opened tool group at the end of a chat stays in place while it loads and new lines come.

## [0.4.2] - 2026-12-08

A patch of 0.4: sessions and chats that a restart broke off go on where they stopped, sign-ins take only the account they are for, and a new project gets its tasks server.

### Changed

- **A Claude seat billed by usage** (some Enterprise seats) has no plan windows, only a monthly spend limit its admin set: its row shows the month as money spent of the limit instead of "no data", and once the limit is reached the account waits for the next month.
- **Signing in again** to an account, on the hub or on a machine, takes only that account: if the browser is signed in to claude.ai or ChatGPT as someone else, that sign-in is refused and the account is left as it was. Codex signs in again in a folder of its own, so a cancel, a failure or a refusal leaves the old sign-in working.
- Copilot's sign-in command asks for a device code, so it works in a container or over SSH.
- A failed package install's row in the event log says what failed and why in a line, not npm's whole output.
- Checked against Claude Code 2.1.339, codex-cli 0.174.0 and Copilot CLI 1.0.122.

### Security

- react-router and ws are raised past their security advisories.

### Fixed

- **A chain task a restart broke off mid-turn goes on in its session.** When Claude came back from such a restart with a copy of the session, the chain kept the old one and refused every answer to the task; it now follows the copy, on Windows, Linux and in Docker alike.
- **A project chat whose turn a restart broke off** waits with a mark and **Continue** instead of showing as answered. In a renewed chat whose first turn died before the agent got the message, Continue sends the message again.
- **A refused Codex resume** no longer leaves the session marked stopped: it waits and takes the next reply, and the page lets the returned answer be sent again.
- **A new project gets its tasks server** at once, on the hub's own machine too.
- **A hub on a network `EVEN_KEEL_HOST`** delivers messages to its sessions mid-turn: their hooks were refused by the sign-in guard.
- A chat no longer shows a mid-turn message twice, delivered and still on its way, when a machine's clock is behind the hub's.
- The sign-in dialog closes only once the new account is listed, and after **Try again** its steps start over.
- A Claude CLI missing for a moment while it updates itself no longer shows as an account error.
- A chain paused on an unknown model reads the model list at most once a minute, not on every step.
- A skill deleted from `~/.claude/skills` leaves the list even when that folder appeared after the service started.
- The MCP gateway logs a server that cannot start once, and "works again" only when the server answers.

## [0.4.1] - 2026-12-04

A patch of 0.4: the page's update on a network address, one account across the hub and its machines, and Codex commands in the Docker image.

### Added

- **A key from another place.** Adding an API key or a token on a machine, the key window offers the key of an account already on the hub or on another machine, with its name, instead of typing it again; the account keeps one name across the hub and its machines.
- **Link a machine's account to a hub account by hand**, from the machine row's menu on the Accounts page, for a folder Even Keel cannot match by itself; **Unlink** undoes it. A link across agents or between two different e-mails is refused.

### Changed

- **A machine finds the folder of the same account without an e-mail:** a key or token folder by its key's fingerprint, Copilot and OpenCode through Copilot by the GitHub user, Claude on Bedrock, Vertex or Foundry by its cloud account. The chain, the machine's panel and the hub's **Machines** column agree on it, and the link window opens on the hub account the folder runs now. A free OpenCode folder is one account on every machine.
- **An account only on a machine** offers to make it the project's account, with **Open the project's settings** in its row menu; a sign-in on the hub is needed only for Even Keel's own account.
- **Codex in the Docker image runs its commands.** Docker gives no user namespace, so Codex's own sandbox failed every shell command; in a container Codex runs without it, and its calls still go through its approval reviewer.
- OpenCode starts a turn once more when it failed on a locked database, as on a fresh account folder.

### Security

- Checking an SVG attachment no longer backtracks exponentially on a crafted file.

### Fixed

- **Updating from the page no longer rolls back on a host whose `EVEN_KEEL_HOST` is a network address**: the page's sign-in guard refused the update process. The update to this version from 0.4.0 goes through too. If an update rolls back after the storage was already migrated, the update window says how to recover.
- **The tray icon** on such a host no longer shows "not answering", and the keep-warm ping before an update's stop gets in.
- **A removed account folder no longer hides a machine's sessions.** A session of a removed folder failed every poll: the log got "the account folder … is gone" every few seconds, and a machine stopped reporting new sessions, so a task ran with no session on the page and just turned Done.
- A new machine's first configuration sync keeps the network's `settings.json` instead of raising a conflict named by an unknown machine id.
- The tasks server's tool schemas no longer have a nullable array or object, so Gemini through Copilot takes them.
- The **Machines** column on the hub's Accounts page names the machines a key or token folder runs on.
- A confirm dialog shows a refused command inside it, not under the page's head, and a machine's row menu greys out **Remove** with the reason when its pool refuses it.
- In a chat, a turn that ended while its background command runs gets its copy button and time under the last message, and a project chat's waiting question unfolds in the feed into the open card, as in a task chat.
- A start failure's notice no longer shows the CLI's raw colour codes.

## [0.4.0] - 2026-12-03

**0.4 is the hub and its machines, and chats — and everything still on one page.** Machines take Even Keel beyond one computer: the hub hands a project's tasks to several computers at once, you run all of them from the hub's page, and you decide which task goes to which machine. Chats start an agent without a task, on the account and the machine you pick, from your desk or from your phone. Even Keel now comes as a Docker image with Compose files. A host install still needs Node.js, but the setup is shorter: it finds the installed agents, their sign-ins and git by itself, so a new installation gets to its first project in fewer steps. Also new: passkeys and device invitations instead of a token in the address, moving a project's whole history from Huly, GitHub or Linear onto the built-in tracker, a chat rebuilt for the phone, and the Unattended switch in the gear menu.

### Added

- **A hub and its machines (preview).** The first installation is the hub: it keeps the page, the trackers and the chains. Another computer joins it as a machine, with no page and no projects of its own, and runs the sessions of the tasks the hub gives it. Each project has a pool of machines; a task branch is pushed and lands on the remote main one task at a time, a red main is fixed by one machine, and a merge of another machine's commits is checked before its push. A machine cut off from the hub goes on with its tasks and catches up when it is back. Machines are checked live in Docker, from npm on Linux and macOS, and on Windows from a git checkout; only the machine installer on Windows (`install --machine`) is not checked yet.
- **Joining a machine.** **+ Machine** gives one install command for the other computer (`npx even-keel install --machine …` on Windows, Linux and macOS, or the Compose file of a machine): with the hub's address, the machine shows a code in its terminal and the hub's page asks to **Admit** or **Decline** it; a one-time connection string works too, also for a hub behind a proxy that ends TLS. The window picks the machine's name and colour, its projects and, for each, a folder already on the machine or a clone; the machine's clone takes the hub folder's remotes and stands on the project's main branch. A folder a machine works in is marked, so a second machine is refused it, and **Take the folder over** moves it on purpose.
- **Which task goes where.** **Project's tasks at once** runs up to one task per machine of the project's pool. A task's **Runs on** can pin it to machines. **Go on where a limit is left** (off by default, with a warning) gives the next task to a machine whose account still has limit, and **Lanes by component** keeps two machines off tasks of one component. A task whose machine is gone is handed to another by a button.
- **Machines on the page.** The header's machines block opens a panel with a card per machine, its lamp and its current or next task; picking a machine filters the chain, the header's queue, the accounts and the tools down to it. Each machine has a page, `/machines/<id>`: its link, version, capacity and colour, projects, sessions, its git author for commits and **Disconnect**. A machine's icon tells the hub from a machine, its OS and Docker.
- **Accounts on machines from the hub's page.** **Add account** asks where to sign in: the hub or a machine. A machine's CLI signs in through a link you open and a code it gets, and the token stays on the machine; a long Claude token or an API key goes in the same way. The hub polls each claude.ai account's limits once and gives them to every machine that uses the account. An agent's CLI installs from the page on a machine as on the hub.
- **Machines follow the hub.** A machine from npm or a checkout updates to the hub's version by itself (one in Docker is updated with its Compose commands) and takes the hub's checked CLI copy once the hub agrees to the download. It gets the hub's packages, the project memory as a git copy that syncs between machines, Tally's rows for `/stats`, and your Claude Code configuration — `settings.json`, `CLAUDE.md`, your skills — synced across the hub and machines, unless the machine's **Own configuration** is on. Your own skills now reach Codex, Copilot and OpenCode sessions too.
- **Project chats.** The project page's new **Chats** tab starts an agent without a task in the project's main checkout: **New session** picks the agent, the account with its limits, the model and effort, the machine and the chat's own packages. A chat takes messages mid-turn on every agent, can be renamed, archived, deleted while empty, or continued in a new session; once its cache goes cold the session stops, and the next message offers a new session with the same choices. `/stats` counts chats apart from tasks.
- **The chat on a phone and a desktop.** **+** opens Camera, Photos, Files and Paste, attachments wait as thumbnails and open in the viewer before sending; pictures and videos show in the bubbles and the viewer. Dictation through the browser's speech recognition (not on iOS, where the keyboard's microphone works better). A delivered message gets two checks by its time, a finished turn a copy button and how long ago it came, a compaction a divider with the tokens it saved. The `/` menu lists your commands and skills and the packages' skills, for Codex too. A question's form follows the Claude app; on a phone the field sits over the keyboard, folds the footer while you type, and the context ring in the head opens the session's usage.
- **Passkeys and device invitations.** The page's sign-in is a passkey or the owner key (`EVEN_KEEL_TOKEN`); a device signed in invites another one by a link or a QR, and both show the same digits before **Let in**. The sign-in screen can **Scan a QR** with the camera. Settings → **Sign-in and devices** lists the passkeys and the devices with when and where each was last seen, signs a device out, and holds **Page addresses**; a device unseen for 90 days is signed out by itself. The setup offers a phone step with the invitation's QR.
- **Docker.** An official image on GHCR (`linux/amd64` and `linux/arm64`) and Compose files for a hub, a machine, or both on one host; the update window gives the two Compose commands, and the guide covers the volume's backup, your own tools in the image and moving a host install's settings in. Where the CLI cannot be installed — in a container, or when npm's global folder is not writable — the agent's version offers **Latest**, Even Keel's copy of the newest release.
- **A project's history moves onto the built-in tracker.** **Move to the built-in tracker** on the Tracker tab reads a Huly, GitHub or Linear project whole — tasks, comments, attachments, links, milestones with their dates, the change history — lets you choose what each of the tracker's authors becomes, and switches the project over taking only what changed since the read.
- **The built-in tracker grows:** milestones with a description, status and dates, created, edited and deleted in the milestones window; **Components**; the task's journal keeps the change history of every field, signed with who made it and the model of an agent; the copy into another tracker can take the closed tasks too, waits out the tracker's rate limit, checks the result at the end and keeps its report.
- **Outside the chain**, a third view of the project feed: the open tasks neither the chain nor the backlog shows, by status, with the chain's blockers that hold them and a folded archive.
- **The setup starts with a Start step** for the language of the page and the prompts, takes an agent's existing CLI sign-in by itself, and reads git again each time its step opens, so a git installed or removed meanwhile shows without a restart. The project wizard picks several machines with a folder on each.
- **Unattended mode** switches from the gear menu and shows as a night sky in the header.
- **Report a problem** in the gear menu opens GitHub's issue forms with your versions filled in.
- **A turn a restart broke off** on Codex, OpenCode and Copilot is marked in the chain row with **Continue** in the chat; **Continue a broken-off turn** in a project's Sessions settings does it by itself.
- **The logbook package**, offered where a project's pool has several machines: a session finds and reads past sessions' feeds, their tool results and subagents.
- Codex shows a ChatGPT account's banked limit resets on its card, and a live Codex session's limits reach the page as it reports them, not every 5 minutes. OpenCode runs on a paid Copilot plan, sharing one limit with the Copilot account of the same GitHub user; Copilot Free stays blocked.
- Ctrl+S saves a settings form or a tracker window, Ctrl+Z and Ctrl+Shift+Z step a field's edit back and forth. Every markdown code block has a copy button, and a bare task number in a description opens that task's card.
- A tracker profile can be hidden from sessions started by hand (**Hide from hand sessions**). The home page hides test projects behind a switch kept in the settings, as `/stats` does.

### Changed

- **Machines must run the hub's version.** The hub gives tasks only to machines on its protocol; a machine on another one finishes its tasks and its page says to update it.
- **A chat message reaches a live session without stopping it**: through a Claude session's inbox, as the user's own line in OpenCode, and by the hooks' mail elsewhere; a message to a session whose turn ended on a background command is typed in at once.
- **Even Keel's own plugins follow its version by themselves**, `agent-bridge` included: no **Update** to press after an update of Even Keel.
- **The setting "Window" (`context.window`) is removed**: the context window always comes from the agent.
- **The page is tidied up:** facts are never glued with "·" but stand in their own cells, tags and badges; an effort shows as a scale of five bars and models by short names; an explanation is the "?" of its heading; buttons stand in one order everywhere, the primary one last; shared and project settings stand in one column; the header's **Accounts** opens a drawer in every view.
- A task branch is pushed at the end of every turn while its task is open. An open subtask of a blocking parent stands before the tasks the parent holds, and the chain ends after the last subtask's Done without waiting for the parent. The archive orders closed tasks by when they closed and keeps their milestone, priority and labels; a milestone draws at most 50 rows, the rest behind **Show more**.
- A Claude sign-in offers **On this computer**: a link that ends the sign-in with no code to paste, also under the Windows service.
- The rebuild after a green main restores the commit that ran before when the new build does not answer, under systemd too.
- A Codex account signed in to ChatGPT refuses a model its plan lacks before the launch. OpenCode's cache window follows the last call's model.
- The task's parents go into the session's prompt.
- Chain sessions run on Claude Code 2.1.335, codex-cli 0.173.0 and Copilot CLI 1.0.119, the versions this release was checked against; OpenCode 1.19.6 stays.

### Security

- **The page's sign-in limits wrong owner keys**: 10 per address and 50 per hub in 15 minutes, with the wait shown; the passkey routes are rate limited, the device cookies are `Secure` over HTTPS, and a page opened by a bare IP gets no passkey.
- **The sessions' hook routes pass without a sign-in only by a loopback name or `EVEN_KEEL_HOST`**, and the machines' door checks a joined machine's token before it reads a request's body.
- **An outsider's task whose branch changes CI, hooks, agent rules or package files waits for a person** before its merge and before its pull request is pushed; the handoff, checkpoint and stop pushes keep such a branch off the remote too.

### Fixed

- **The service no longer crashes** on an idle HTTP/2 connection, on a skip of a fix session mid-step, or on a rebuild after a merged task added a dependency.
- **A long task prompt no longer stops the chain** with `ENAMETOOLONG`: Codex, OpenCode, Copilot and Claude get it through stdin or a file.
- **Packages no longer all "do not answer" after a restart**, and one missed probe of a server that answered before is no failure.
- An answer sent the moment its task closed is no longer lost. A fix of main whose session found nothing to change ends once main is green past the red commit, even when it was fixed outside the chain.
- A finished task's leftover session processes are found by Even Keel's mark and stopped, for OpenCode and Copilot too; a slot's temporary files go after Done.
- A session stopped on a limit shows the limit, not a stopped session; Claude's "Connection lost mid-response" and server errors count as temporary.
- A Huly subtask two levels down counts under its own parent, not the root.
- The badge's statistics recover a minute after a failed Tally read instead of staying empty for 15 minutes.
- On a phone the chat opens at the end of its feed, Safari on iOS no longer zooms into a field, and short labels no longer break mid-word in Safari.
- A Claude project chat keeps its title instead of becoming `chat-<id>`; the task's session list names an ended Codex session's agent on an e-mail shared with Claude.
- A settings save shows "Saving…" until its state comes back, without a flash.
- Forgejo with Actions turned off no longer shows "CI hidden", Gitea's wording of a missing scope is recognised, and a GitHub run with a job at work is running, not queued.
- OpenCode clears its account's stale locks before a turn and tells a silent resume from a failure.
- macOS 15's git stub without the developer tools reads as missing git, and the Git step on Windows finds a git installed after the start.
- Signing in again to the active account no longer waits for the chains; a launch on an API key the provider refused says to replace the key.
- npm's global folder is read from its config, and the advice for it names the right shell when `SHELL` is empty.
- Paid Copilot over its allowance shows the month at 100 % instead of no data.
- An SVG attachment shows as a picture, and a long chat no longer jumps while scrolled up for the first time.

## [0.3.4] - 2026-11-20

A patch of 0.3: Remote Control for a Claude account added from the page, and fewer "changed directly" plates on the Accounts page.

### Changed

- **A claude.ai account you add from the page has Remote Control on.** Its chain sessions show on claude.ai/code and in the Claude app from the first one. Before, the sign-in left Remote Control off, and the page sent you to `/config` without a way to turn it on.
- **"Turn on Remote Control"** in the account row's menu and in the session panel, where an account has Remote Control off. It applies from the account's next session.
- Chain sessions run on Claude Code 2.1.330, codex-cli 0.171.0 and Copilot CLI 1.0.114, the versions this release was checked against; OpenCode 1.19.6 stays.
- A ChatGPT workspace seat with a monthly credit limit reads that limit and its reset straight from the usage answer when the answer carries them, with no second request; before, the reset was assumed to be the start of the next month.

### Fixed

- **The "changed directly" plates on the Accounts page show only edits that need your decision.** Keys the CLI writes into an account's `settings.json` itself, such as its notification settings, no longer get a plate.
- **"Make shared" and "Turn on Remote Control" work on a key the account holds as its own**, also when a plate about a direct edit of that key is still open: the edit is settled. Before, both buttons did nothing until the plate was answered.
- The README badge's "+N" counts the whole queue, not only the queued tasks the badge has room to draw.
- In **Move to another tracker**, the project key of a Linear project sits in the same grid as the team and the project, without a blank gap above it; switching the profile to another tracker kind clears the project of the previous one.

## [0.3.3] - 2026-11-18

A patch of 0.3: keep-warm through a long tool call, and a cache clock that knows about keep-warm.

### Changed

- **Keep-warm also keeps the cache of a session whose turn waits on a long tool call**, such as a build or a test run that lasts longer than the cache. Before, only a session waiting for you was pinged: on a five-minute cache a six-minute test run let the cache go cold, and the next request wrote the whole context again. Codex sessions still wait for the turn to end.

### Fixed

- **The cache clock counts from the last keep-warm ping that read the cache.** The same goes for its colour, the ring on the chain row and the dialog before a reply to a cold session; before, they called a cache that keep-warm kept warm cold. The tip of the session's **Cache** shows how many times keep-warm renewed the cache since the session's last answer, and when it did so last.
- No tip opens with the browser's own tooltip over it:
  - The session's **Cache** starts its tip with when the cache stays warm until or when it went cold.
  - The cache ring on a chain row names the task's priority in its own tip, instead of "Priority: …" over it.
  - On `/stats`, a session's name in the task's timeline is a tip of its own, apart from the price estimate.

## [0.3.2] - 2026-11-17

A patch of 0.3: a permission question that no longer vanishes, and the README badge during a fix of the main branch or a release carry.

### Changed

- Chain sessions run on Copilot CLI 1.0.113, the version this release was checked against; Claude Code 2.1.326, codex-cli 0.169.0 and OpenCode 1.19.6 stay.

### Fixed

- **A permission question of a Claude session through the SDK no longer disappears when the CLI stops waiting for your answer.** The CLI's built-in check of dangerous deletions waits two minutes and then refuses the call itself; before, the question simply vanished and there was nowhere to answer. The chat now marks the call "approval expired, not run" and adds a closing line, and the tracker gets a comment saying that the question expired.
- **The README badge of a fix of the main branch or a release carry:**
  - The milestone card stays on the badge while the fix or carry runs. It shows the milestone of the chain's next task, or of the task closed last if no task is next.
  - The run gets a title of its own. A fix names the project's main branch, such as "Fixing the red main"; a carry names the release and the branch it goes into, such as "Carrying release v0.3 into dev".
  - On a task with no title, the agent line stays on the line with the task's key. Before, it sat out of line under an empty title.
- In the chat's question card, the layout no longer jumps between two columns and one when the pointer moves onto an option without a preview: the preview column stays and says "No preview for this option". **Deny** of a permission now previews the same call as **Allow**.
- `/stats` prices gpt-6.2-astra and gpt-6.2-sol at their own prices, taken from OpenAI's model pages. A prompt over 272k tokens gets the long-prompt price.

## [0.3.1] - 2026-11-17

A patch of 0.3: the CI and limit fixes that cost a chain time, and a clearer carry panel.

### Added

- **What a waiting carry brings.** The panel of a carry waiting for its turn shows the number of commits, the conflicted files with the conflict lines of each, and **Skip**.
- **Update all** in the package catalog, to the right of **Check all**.

### Fixed

- **One CI poll that gets no answer no longer leaves the pushed commit unchecked.** Before, a single timed-out poll during a run dropped the commit, so a red main was never fixed. The push is now watched for up to an hour, and the CI's later result decides it: red means a rerun and then a fix session, green means it passed. Meanwhile the CI panel says the CI did not answer.
- A Claude chain on a subscription no longer treats a session's cache as warm for an hour when the session writes the five-minute cache.
- When a limit resets early, a task no longer stays held by "paid usage possible, not confirmed" until the announced reset with usage at 0%.
- More limits are read correctly:
  - Claude's limit windows come from the CLI's usage report, so reading an Ultra account without a five-hour limit no longer depends on how the CLI words its lines.
  - A ChatGPT seat in a workspace (Team, Business, Edu) gets its spending cap and monthly credits read.
  - Copilot no longer shows "unlimited" for a Business seat whose allowance is used up.
- Copilot: a turn that fails on "Failed to load models" shows the error instead of waiting for an answer.
- OpenCode: a permission request refused by the task's rules, such as reading `.env`, no longer ends the turn silently and leaves the session waiting with no question.
- The launch card shown when a session continues after a limit no longer says that the old session stops and a new one starts with a handoff, since the same session continues.
- A private repository on a free GitHub plan no longer shows "Could not verify protection" after every launch, since its branch cannot be protected.
- A pause on a refused pull request description no longer tells you to press Resume. The pull request opens by itself from the session's next mark.
- The GitLab profile form no longer requires a server address for GitLab.com, where the hint says to leave it empty.
- "What sessions get" reads `.claude/settings.json` from the project's branch, not from the main checkout's disk.
- The changelog window:
  - For a released milestone, it shows the released section of the file instead of an old draft under `[Unreleased]`.
  - On an account whose limit is spent, it shows a clear notice instead of the CLI's raw JSON answer.
- A carry waiting for its turn no longer shows the session of an earlier carry with the same name.
- A row's **Install** or **Update** button in the package catalog no longer stays stuck after the action.
- On a phone, a long question in the chat window no longer covers the answer options, and the question switcher no longer wraps around the text.
- The demo:
  - The session window opened from the task's sessions finds its transcript, and the card of a finished task shows what the session did.
  - The answer to DEMO-3's question appears above the `TASK DONE` line and is still there when the chat is opened again.
  - Without git, "The demo is over" no longer says the branches were merged into the main one.

## [0.3.0] - 2026-11-16

0.3 needs neither a tracker account nor git to start: a built-in tracker, projects without git, a demo on the first start and a project wizard that clones or creates the repository. Sessions get Even Keel's own tasks server for every tracker, Forgejo issues join the trackers, Claude Code runs on Amazon Bedrock, Google Vertex AI and Microsoft Foundry, and OpenCode on an OpenRouter key. The page gains an event log, a chat window per task and a README badge of the chain.

### Added

- **A built-in tracker.** Tasks are kept in Even Keel's own database, with no account or token; it is the first choice of the tracker in the setup and the project wizard. A task's card edits it in place: title, description (a Preview and a Markdown editor), status, labels, milestone, links, parent and subtasks, deletion. An edit is saved when you leave the field and kept as a browser draft until it lands; an edit that crossed another opens a window with the difference. Screenshots and files pasted or dropped into a description become attachments the session gets. The card's journal keeps the agents' reports with their model, the sessions' questions, your answers and your notes. A ghost row at the end of each chain group and on top of the backlog adds a task.
- **Moving a built-in project to a real tracker.** **Move to another tracker** in the project's Tracker settings says what the tracker cannot hold, copies the open tasks with their statuses, parents, links, attachments and journal, and goes on after a refusal or a restart. **Switch** then moves the project there in the same chain order; the old tasks are marked with the key they moved to, and `/stats` counts their sessions under the new keys.
- **Projects without git.** A project can be a plain folder: its tasks share it, write their files there and close when the session ends its answer with the `TASK DONE` mark. Sessions are refused git there, each task gets its own handoff note, and a session still idle in the folder is stopped before the next task starts. The setup's Git step first asks **Use git?**, and the answer is the default of new projects. **Turn on git** on the Repository tab makes the folder a repository with the work so far in its first commit; a folder that became a repository by itself gets a band offering it.
- **A demo on the first start.** With no project yet, **Watch the demo** takes a small project on the built-in tracker through three tasks in about two minutes: one waits for another, one asks you a question in the chat. The agent is a script, so no account is used and nothing is spent. It runs with or without git, as the setup's Git step answered and git is there, and stays out of the statistics; the project wizard's **Remove the demo** removes it once your project is added.
- **The project wizard clones or creates the repository.** One field, **Folder or repository address**, takes an address to clone (the remote is asked at once and its branches are offered), a checkout already on the machine, a folder without git to make a repository of, a path that is not there yet, or a bare name for a new folder in Even Keel's projects folder. **Add project** opens a window with each step's progress: the clone with its percent and Git LFS files, the first commit, the project, Claude Code's trust and the packages, with **Retry** and with **Cancel**, which removes only what Even Keel made. A refused sign-in, an unknown SSH host key or a cut network is one line saying what to do; a missing name and e-mail for commits gets **Set them**, which asks for both over the page.
- **Even Keel's own tasks server** (`tasks@even-keel`) for every tracker: Huly, GitHub, Linear, Jira, GitLab, Forgejo, the built-in one and a project's feeds. Its five tools read and write tasks with links, parents, labels, milestones, estimates, components and attachments; nothing can be deleted through them. `task_read` downloads a task's files into `.temp/task-files`, `task_update` changes several tasks in one call, and a create cut off by a crash is found again by its marker instead of filed twice. A project you add gets the package on; the page warns when the tracker's own MCP server is on beside it. A session you start by hand gets the same tools through the `tasks` plugin.
- **Forgejo, Gitea and Codeberg issues as a tracker**, with the `forgejo` plugin and its `forgejo:task` skill: labels, milestones and blocking links come from the repository. On an organization's repository a token without `read:organization` still reads the tasks, and the project page says what sessions lose and which scope to add; a token without the issue scope is named as such, not as revoked.
- **Claude Code on Amazon Bedrock, Google Vertex AI and Microsoft Foundry.** **Add account** → **Cloud** takes the cloud's credentials (a profile, a key, or the environment of the user Even Keel runs as); the account runs through the Agent SDK and shows its spend and region.
- **OpenCode on an OpenRouter key**, with any of OpenRouter's models in a task's run. The account row shows the key's real spend, what is left of the key's own limit and the account's balance; `/stats` counts a session's real spend, with the estimate by price in a tip.
- **More limits are read:** OpenCode Go's subscription limits and Copilot's AI credits on their account rows, and a model's own week (Fable on Max, Ultra and Team) beside the account's. When that week is spent, the next task on its model waits for it to open while a task on another model goes on.
- **The event log**, **Log** in the header: launches, stops, settings changes, questions, limits, a red main, carry conflicts, a paused chain, package problems and moves between trackers, kept for 3000 entries and filtered by level, category and project. A new event shows as a toast for 12 seconds in sight, with a bar of the time left and a pause under the pointer, and the header counts the unread ones.
- **A chat window per task.** It has the task's head, a status line with the context ring and the model and effort of the last answer, a slash button and a panel with the description, attachments and comments; it outlives a handoff and Done and keeps a draft per task. **Accept as answer** closes a task with its session's last message. A reply to a session whose cache went cold first asks whether to start a new session with it, send it anyway or cancel. A session whose turn has ended while its background command runs says so instead of "working".
- **A README badge of a project's chain**: an SVG of what runs, what is done and the milestone's progress, pushed to a Cloudflare Worker you deploy from the `even-keel-badge` package. The project's **README badge** dialog sets it up with a preview and a still PNG for sites that take no SVG. Task titles pass a filter of private data and can be translated into English through your LiteLLM endpoint, and sessions give the badge a short status line.
- **The CI panel by push:** a row per workflow with its median time, history by push, each run's event and who pushed, a busy runner, and what the chain waits for. A red main gets one automatic rerun of its failed jobs before a fix session (`ci.rerunFailed`, on by default), and a run failed only because no runner took its jobs leaves the commit unchecked, not red.
- **Milestone order by hand** in a project's tracker window. Without one, milestones go by the tracker's own position, then date, then version, and Jira's versions by release date, as on its Releases page.
- **An automatic copy of the state database**, daily and before every schema step. Each copy is checked by a trial restore and includes the attachments; the newest 14 are kept (**Settings** → **Backups**, `backup.dir`, `backup.keep`).
- **Hotkeys:** Ctrl+Enter runs the chain, a double click opens a card, and the **Hotkeys** window in the gear menu changes them.
- Codex and OpenCode get an auto-compaction window of their own, set in the Agent card.
- The backlog panel searches its tasks, shows them 50 at a time with each task's run beside its key, and orders them newest first, oldest first or by priority. The project feed has a parents view, and a task's card lists a parent's subtasks on any tracker and the replies of a comment's thread.
- Notices take **Got it** and **Don't show again**; Settings → **Notices** turns back on what was turned off.
- A Claude setting changed right in an account folder's `settings.json` is kept: a band asks whether to make it shared, keep it for that account only or discard it.
- The ⋯ menu of an account row offers **Replace key** for a working key too.
- **`even-keel install`, `even-keel update` and the first install from `npx` print the page's address** once the page answers, taken from `EVEN_KEEL_HOST`/`EVEN_KEEL_PORT` of the environment and the data folder's `.env`. If the page has not answered after 30 s, they say where the log is instead. The first install from `npx` then opens the page in the browser. On Linux it does that only on a desktop with a display, never over SSH.

### Added

- **A Claude subscription can be added on a long token.** "Subscription" in the new Claude Code account dialog now offers two cards: the full sign-in, with what it gives, and the long token of `claude setup-token`, with what it lacks — no Remote Control, limits only while a session runs, no e-mail, a new token in a year. Paste the token and one short turn checks it before the account is added; say which full sign-in it is the same account as, and it shows that account's limits. The account's row shows "long token" and its last day, warns a month before it, and "Issue a new token" replaces a refused or outdated one in the same folder.

### Changed

- **What a task runs on is set on its card, not by a tracker label.** A task's run — provider, model and effort — is kept by Even Keel: the card's **Runs on** picks it, and a session can set it through the tasks server's `run` field of `tasks_create` and `task_update`. The effort is new: Claude Code's `low` to `max`, Codex's `minimal` to `xhigh`, OpenCode's variant and Copilot's reasoning effort; empty passes none. Labels `<Provider> | <model>` are no longer read. The update moves the run label of each open task into its run once, in the projects that had run labels on; the labels stay in the tracker. The setting `modelLabels` is removed.
- **OpenCode keeps a model for each provider it signs in to.** Switching OpenCode's account to one on another sign-in (ChatGPT, an Anthropic key, OpenRouter, Copilot, Go, the free models) and back no longer loses the model you set: the model field shows the one of the account's sign-in and says which it is, in the settings of Even Keel and of a project. In the config `models.opencode` becomes `models.opencode/<provider>`; the update moves yours by its model's prefix. On a task's card, picking another provider and back brings back the model you typed for it.
- **No label is kept out of the chain by default.** `chain.excludedLabels` starts empty and the built-in tracker no longer offers `Manual`: name the label you mark your own tasks with in the chain rules. An installation that relied on the default keeps `Manual` in its shared list after the update, so the same tasks stay out.
- **The main branch field offers the repository's branches, and saving another branch switches the main checkout to it**, in a project's settings and in the wizard that adds one: a branch the repository lacks is created from where the checkout stands, one only on a remote is taken from there, and the line under the field says which before you save. The wizard fills in the checkout's current branch and no longer refuses a branch the repository lacks. A checkout switched by hand is shown in the settings and on the chain's card, with buttons to make its branch the main one or to put the folder back, instead of only when a task fails to start.
- **The `checkpoint` plugin is now `agent-bridge`, always on, with no switches**: handoffs, chat messages mid-turn, the merge check and the badge's status line run on its hooks. The first start after the update replaces `checkpoint@even-keel` with `agent-bridge@even-keel` in every project; a task already running keeps the old plugin until it ends. Let running tasks reach Done before you update: a task carried across the update on the old plugin was not tried through a handoff or a second restart. If you installed `checkpoint` into your own Claude Code by hand, uninstall it as [setup](docs/guide/updating.md#plugins) says.
- **A page tab open over the update may need a reload.** Page commands now answer only `{ok:true}`. A tab opened before the update reloads itself once the new service answers, but one held by an open dialog or a field you are typing in waits, and a command sent from it before the reload leaves it broken: reload it by hand.
- **Packages leave the tools page.** Their catalog is in Settings → **Packages**, and a project's packages open from the first button of its **Sessions** tab; the chat of a working session points there with a button.
- **A tracker profile turned off reaches nothing of its host**, and **Start** goes only by tasks read since the tracker answered. A tracker that does not answer is named on the project page, the home card and over the archive, and the page's calls to it fail at once instead of after the whole timeout.
- **A paused chain's toast and band say what happened, then the cause and one advice**, and messages name paths from the project folder.
- A CLI on a version Even Keel was not checked against is an entry of the event log instead of a banner. A provider on **Checked** whose copy you downloaded once fetches each newer checked version by itself.
- At most one free ChatGPT account may be signed in across Codex and OpenCode: a different second free account is refused, and one added before is held. Paid plans have no limit.
- A waiting session whose question is open in the chat has its cache kept warm too.
- A permission question shows the agent's description of the call, a long call's head and tail, and several commands marked; its tracker comment shows the call.
- The theme is **System**, **Light** or **Dark**, kept per browser; **System**, the default, follows the device.
- The page is laid out anew: the header's account card and work block, the project's head with its chain status and buttons in one block, a state strip under the chain's icon buttons and a one-line head on a phone, row actions that slide out on hover, project cards whose bars stand level, one **Open in…** button for several trackers, the task card's side panel in three zones, dialog refusals beside their buttons and code blocks that wrap long lines.
- `/stats` hides test projects by default (**Show test projects**), prices a model the config does not price from the models.dev catalogue, and gives MiniMax models a family of their own.
- The service is lighter on an idle machine: the state database is vacuumed, only changed chain rows are rewritten, and the page's live state is compressed.
- The guide is a page per area with an index, and its setup follows a new user's path.
- Even Keel has a new mark: a sloop with a mast and a narrow green fin keel.

### Security

- **A chain session's request to Even Keel's own address is refused.** Even Keel lets a request from its own machine through without the page's token, so a session under someone else's text could change Protection, answer a question for you or create a task in another project with a plain `curl`. The new Protection group **Requests to Even Keel's address**, on by default, makes the `agent-bridge` plugin (1.2.0) refuse a shell command that sends such a request, on every agent. It is a pattern, not isolation: a script the session wrote gets past it. Turn it off for a project whose tasks work with Even Keel's API.
- **The page takes a request only from its own origin, port included.** Before, the `Origin` check compared only the name, so a page on another port of an allowed name — a project's dev server on `localhost`, another service on your tailnet name — could post commands to Even Keel: start a chain, answer a session, add an MCP server. Now `Origin` must match the request's `Host` with its port, and a `POST` to `/api/` must be `Content-Type: application/json` (415 otherwise). A script posting to the API without that header has to add it.
- **An MCP server's whole dependency tree is pinned, and npm runs no install scripts.** A server started as `npx -y <package>@<range>` keeps its npm lock file next to its install, so two installs of one version run the same code; an update that changes a dependency says how many in a notice and lists them in the log. Install scripts of the package and its dependencies no longer run as the service's user: a package that needs them gets the **Install scripts** switch in its details. A server started any other way (`uvx`, `docker run`, `npx` without `-y`) shows "version not pinned" in its row. The new installs happen at a package's next update or check; one already installed keeps running as it was.
- **An outsider's issue on a public GitHub, GitLab or Forgejo repository enters the chain only with an entry label**: one of your required labels or `even-keel: approved`, which **Into the chain** puts on. An issue an outsider changed after the label stays out until you label it again; outsiders' comments stay on the card without reaching the session, and the tasks server hides their unlabelled issues. A public repository without required labels, or an issue template that puts an entry label on, gets a warning band.
- **Sessions, task commands and MCP servers get nothing of Even Keel's `.env`**: not the page token, Tally's passwords or the badge's secret. A package setting that holds a credential never reaches the page either.
- **The page cannot be embedded in a frame**, sends no referrer and allows scripts and connections only from its own origin. A reverse proxy must keep these response headers.
- **In pull request mode the description is read only from a file inside the task's folder**, never `.env` or anything under `.git`, and up to 64 KiB; a refused note pauses the chain before the push.
- An MCP server's error no longer carries its keys or tokens into the gateway's answer and the log.

### Fixed

- **A project's lone `AGENTS.md` reaches a Claude session once, not twice.** Claude Code reads the file by itself, so Even Keel no longer appends it to the system prompt, except when a `CLAUDE.md` lies in a folder above the checkout (such as `~/.claude/CLAUDE.md` for a checkout in your home folder): Claude Code skips the file then.
- **Claude's Protection rules against deleting a remote branch with a colon refspec and against `rm -rf C:`/`D:` now match**: they are written `:**`, which Claude Code reads as a pattern, instead of `:*`.
- **Codex applies the project's Protection rules**: Even Keel marks the project's folder as trusted in the account's `config.toml` before each turn, since Codex reads the rules only in a trusted folder.
- **Pull request mode: a session that asks you a question no longer has its task closed unanswered.** It now ends that turn without the `PULL REQUEST` line, so the chain waits for your answer. Before, a session could put the line under its question, and the task closed on an empty branch.
- **`npx even-keel` on macOS and Linux says what to do when npm cannot write its global folder**, as with Node from the nodejs.org installer, whose folder under `/usr/local` belongs to root: it installs nothing and prints the commands that move the folder into your home, also after an `EACCES` of npm itself. It refuses to run as root, since the service would then be installed for root.
- A task closed by a merged pull request, a pull request with nothing to open, a `NO CHANGES` mark or **Accept as answer** goes to the done status you chose, as a merge does.
- A Huly reply with a file reaches the session with its file: a reply goes to the session once two polls read it alike, and the files of Huly comments and thread replies download.
- After Done the chat shows the last session to the end of its turn.
- A session no longer waits for its background command after a `CHECKPOINT:` or `PULL REQUEST:` mark.
- A task released while the tracker was being read is kept and cleaned up after Done, and a worktree folder still held after Done is tried again, also after a restart.
- A turn that outlives SIGTERM is killed with SIGKILL, and on Windows a stopped session's leftover processes are looked for again after it exits.
- Claude Code and OpenCode installed from npm are found even when their postinstall did not run.
- `install.sh` on Linux without systemd writes no unit: it says why and how to run Even Keel without a service.
- An update no longer waits for a chain held by a limit whose reset is more than a minute away.
- A start while another process still holds the state database waits for it instead of failing.
- A session's context window is kept over a restart.
- `/stats` waits under many reads at once instead of failing.
- An answer cut at the length limit closes the code block it was cut inside.
- A pause on a refused pull request note no longer tells you to fix access.

## [0.2.4] - 2026-11-11

### Fixed

- A project without a counted CI no longer takes main for green when the session merged without running its check. Main counts as green only when the check hook reports it passed on the merged tree (`checkpoint` plugin 0.14.1). A merge without that report, made by a session without the `checkpoint` package for one, is checked in the next task's folder before that task starts.

## [0.2.3] - 2026-11-07

### Fixed

- The GitLab plugin's `gitlab:task` skill loads again: its description is quoted, so the skill's frontmatter parses and chain sessions on GitLab projects get the skill (plugin 0.1.3).
- Right after a service restart a Claude chain no longer pauses on `agents --json --all timed out`. The session listing the chain waits on goes ahead of the account's other short calls and is tried again for up to five minutes.
- A cleanup after Done whose session stop timed out the same way tries the stop again and then removes the task's worktree folder, instead of warning that the session and the folder were left behind.

## [0.2.2] - 2026-11-06

### Added

- A done task's time is written to GitLab and Jira as it is to Huly. Sometimes Jira refuses the worklog for a reason that is not about a field, for example when the project does not take time. That is now read as a refusal by the project.

### Changed

- **Claude folder trust is written by Even Keel before every background session**, with the project's consent in the wizard, instead of a switch and a command to run by hand. If the write or the CLI still refuses, the pause shows one command to run, for the right CLI, account folder and user. On Windows under a service account it shows a `runas` line with a ready script.
- Checked CLI versions: Claude Code 2.1.319, codex-cli 0.167.0, OpenCode 1.19.5 and Copilot CLI 1.0.106.
- Pull request mode is no longer marked experimental.
- Setting up the Claude plugin marketplace by hand has moved to Accounts.

### Fixed

- Claude trust is written under the path the CLI checks. That is a forward-slash key on Windows and the real path of a symlinked folder or a Windows junction, so such folders no longer pause on "Workspace not trusted". The write keeps the account's `.claude.json` permissions (600 stays 600).
- Copilot: sign-in is checked in the session's own account folder, an unknown sign-in is shown as unknown, and a terminal login's token is kept apart from the accounts' own. Protection also catches a Copilot force push to the main branch written as a refspec.
- A fix session that finds nothing to fix ends with `NO CHANGES`.
- A chat reply sent to a session no longer repeats the session's instructions.
- Windows: environment variables such as `%USERPROFILE%` in a project's folder are expanded.
- Windows: uninstalling and installing over a running tray host no longer fails while the quitting host still holds its exe.
- Session account pills show the account of the session's own agent.
- New rows in settings tables are kept when switching tabs.
- Tips close when the page scrolls or the window is resized.
- The answer card's caret points at the question's first line.
- Download size estimates of the checked CLI copies are up to date.

## [0.2.1] - 2026-11-04

### Fixed

- **Windows: git or an agent CLI installed while Even Keel runs is found after Restart in the tray**, instead of only after a reboot: the tray host and the Windows service start Even Keel with the system and user `PATH` read anew.
- The setup's Git step offers the install command of the package manager the machine has (winget, brew, apt and the like) and always the download link from git-scm.com, the link alone where none is found, instead of a winget command on a Windows without winget. On Windows it says what makes Even Keel see a git installed since, by how it was started: Restart in the tray, a restart of the Windows service, or a start from a new terminal.
- Windows: the README and the guide say to run `npx even-keel` and `even-keel` from cmd, or as `npx.cmd`/`even-keel.cmd` in PowerShell, whose default policy blocks npm's `.ps1` shims; the trust warning in the project wizard and the project's settings says to run its command in cmd.
- The guide says to run `npx even-keel` from any folder but a clone of Even Keel, where npx looks for the package in the clone itself.
- A very long line in an OpenCode account log no longer stalls Even Keel for seconds while it reads the log for errors.
- The keyboard focus ring of a notification's link is drawn whole, a few pixels above its buttons, instead of a clipped line under them.
- An install from npm with a Huly profile no longer crashes on every start while the Huly client is not installed yet (Huly in `.env` at the first start, or a client folder removed): the service comes up and installs the client.

## [0.2.0] - 2026-11-03

0.2 brings two more agents (OpenCode and GitHub Copilot) and two more trackers (GitLab and Jira), an install with `npx even-keel` that updates from the page, a first-start setup wizard, and Protection and Standards to limit what sessions may do.

### Added

- **OpenCode and GitHub Copilot CLI (preview)** as chain agents, beside Claude Code and Codex. OpenCode signs in with ChatGPT, an API key or its free models; Copilot with the machine's sign-in or a token per account, and its card shows the monthly allowance. Handoffs, chat messages mid-turn, the merge check and the tracker plugins' hooks reach both.
- **Claude sessions through the Agent SDK:** "Execution" in Settings → Providers and models picks `Auto`, `CLI --bg` or `Agent SDK`. An SDK session survives a service restart with its question still open.
- **GitLab and Jira Cloud.** GitLab Issues, GitLab CI and merge requests in PR mode, on GitLab.com and self-managed servers; Jira with fix versions as milestones and `Blocks` links as the order. Both come with a plugin. A tracker's MCP server can be connected through OAuth with one button, and sessions never see the access.
- **Task feeds:** a project's chain can take tasks from several trackers or accounts. Labelled GitHub issues can be taken into your tracker as tasks; the issue gets a one-line summary when the task is done and reaches the session as information, not instructions.
- **Release branches:** several projects share one tracker project split by milestone, and a release project's fixes are carried into the main branch, with an agent to resolve a conflict.
- **Install with `npx even-keel`** as a service (on Windows at your sign-in with a tray icon, no administrator), and **Update** on the page with the release notes and **Revert**. If the new version does not come up, the old one comes back.
- A **first-start setup wizard**: language, agent and account, tracker, statistics, update checks and the first project.
- **Protection** (Settings → Sessions): deny rules for destructive actions for every agent, a switch per tracker that blocks deleting its records, and a warning about an unprotected main branch on GitHub and Forgejo.
- **Standards:** a document tied to the files it guards reaches a session when it first touches them; the merge can wait for screenshots and answers to its check.
- An Even Keel-wide **Prompt** and **Model prompts** matched by `provider | model` patterns. **My skills** turns your own skills into a package for every agent, and a project's `CLAUDE.md`/`AGENTS.md` and skills reach every agent.
- Sessions: a waiting Claude session's cache is kept warm; handoffs by context size can be turned off in favour of the agent's own compaction; `/handoff` in the chat; a Claude permission dialog comes to the page as a question; an overloaded model is retried with growing waits.
- Limits and accounts: extra usage and paid credits on account rows, and a chain session is stopped when paid usage is detected; an API key's spending cap holds the task until its date; **Replace key** for API accounts and Copilot tokens.
- Checked CLI versions for every agent, and **Check new CLI versions on this machine** tries each new release with a short live session.
- The `/status` page, a **?** legend tab on the project page, a mark for uncommitted or unmerged work, and task labels editable from Even Keel.
- Statistics count Codex turns and active time and follow-up tasks made on top of closed ones; the `tally:session-audit` skill proposes changes to your rules from them.

### Changed

- Chain sessions run on Claude Code 2.1.317, codex-cli 0.166.0, OpenCode 1.19.5 and Copilot CLI 1.0.105, the versions this release was checked against.
- The page follows one design system: settings in sections and rows with one way of inheriting values, reworked account, CI, status and stats pages, and loaders instead of text.
- Accounts appear only after **Add account**, grouped by provider. CLI copies are downloaded only when needed and with your consent, with progress in a banner.
- Chain rules are set per status and per label for Even Keel, a project and a task label; a project's milestones moved to its Tracker tab.
- A red main gives one notification per commit, only the CIs that count hold the chain, and projects of one remote share one red main.
- **New session** on a silent turn becomes available after five quiet minutes, with confirmation.
- Codex limits are read from ChatGPT every five minutes, and a plan change no longer shows as an expired token.
- The later handoff thresholds count from the compaction point.
- The npm package's dependencies went from 117 MB to about 34 MB; Huly's client is installed into the data folder once you add a Huly profile.

### Removed

- The shared **Default tracker** setting: every project has its own tracker, and older installs are migrated.

### Fixed

- Claude Ultra accounts without a five-hour limit and Team seats without an all-models week get their limits read.
- The chain no longer hangs on a postponed task after its blocker closes, and no longer puts the working session aside on a red main right after a start. A deleted Huly project no longer breaks the others of its profile.
- A process that reused a Claude session's pid is no longer taken for that session, nor stopped with it.
- Codex on Windows no longer pauses the chain with EPERM when writing a session file. Codex limits are no longer lost or wiped by themselves. Codex 0.164 recognizes an OpenAI key again, and a key without money shows as "no credit".
- Chat messages are no longer lost after a resume, on a Stop or on a mailbox hook timeout. The chat can answer a Codex session stopped by an API error, and shows `AskUserQuestion` cards and files sent with `SendUserFile`.
- A Claude session that calls a tracker's MCP tool before loading its schema is told to load it and repeat the call, instead of leaving the field out.
- **Start** after a profile change retries a pull request that could not be opened.
- The add-project wizard sees folder trust given in an account folder, expands `~` and refuses a missing or relative folder, and shows a tracker error under the right field.
- Changing the default profile no longer moves a running project to another profile. A plugin-only update no longer reinstalls the package's server.
- Two processes no longer open the state or statistics database at once. Cleanup after Done handles long paths in `git worktree remove`.
- Statistics no longer count some Codex responses twice.
- Smaller page fixes: the backlog no longer freezes the page, dragging a blocker's card no longer jumps, a chain order error shows once, and long names no longer break the layout.

### Security

- Tracker keys set in the `env` of an account's `settings.json` no longer reach chain sessions.

## [0.1.4] - 2026-10-27

### Fixed

- A chain on Codex no longer stands still for a day after a usage limit. Codex gives the reset rounded down to the minute, so a new session started right at that time was refused again, and the time it named, already past, was taken for the next day. Now a reset given without a date that has just passed counts as today. After any limit the chain waits one more minute past the reset before it starts the next session. If the next session is refused again with a reset more than a minute in the past, the chain retries 10 minutes later.

## [0.1.3] - 2026-10-26

### Fixed

- Stopping a Codex session no longer kills an unrelated program. When a turn has ended and the operating system has given its process number to a newer process, "Stop", "New session" and the cleanup after Done leave that process running; before, they ended it together with its child processes.

## [0.1.2] - 2026-10-25

### Changed

- Chain sessions run on Claude Code 2.1.310 and codex-cli 0.164.0, the versions this release was checked against.
- Tips no longer pop up when the mouse passes over them: a tip opens once the pointer rests on it for 700 ms, at once if another tip was just open, on focus or on a press. The "?" next to a setting opens and closes only on a press.
- The sessions list of a task says why a new session followed a cold cache: the limit, a fixed main branch, pull request feedback or a task that came back.

### Fixed

- Codex 0.164.0 runs the packages' hooks again. A launch whose hooks Codex does not trust now fails with a message naming the package, the CLI version and each hook, instead of a chain running silently without the merge check, reminders and chat mail.
- A Codex limit no longer wipes the spent monthly limit, so answers stay refused until it resets. The reset time is read from Codex's own refusal.
- On Codex, the checkpoint plugin's merge check now stops a merge run from code mode, and a handoff note written by a shell command is noticed when the session forgets the `CHECKPOINT:` line.
- On Codex, the Huly plugin now refuses a malformed description or comment instead of letting it reach Huly.
- A project's commands run in the environment of the task's own account. A Codex-only install without `~/.claude` no longer pauses the chain on `beforeStart`; `check` and `afterGreen` run the same way.
- A session whose turn ended on a question to you while its monitor still runs shows as waiting, not working.

## [0.1.1] - 2026-10-22

### Changed

- Chain sessions run on Claude Code 2.1.308, the version this release was checked against.
- The chat keeps a reply you have not sent yet, its text and files, for each session separately: it survives closing the chat window and reloading the page.

### Fixed

- A task postponed on an open blocker, or skipped, no longer stands above the running task on the project page, and dragging tasks after that no longer fails with "is running and stays first". The running task is drawn first even when the chain has no order of your own yet.
- A chain no longer pauses with "the active account folder … is gone" when the service has just started, for example after an update, and the next task is due in its first seconds. The chains now wait until the account folders have been read once.
- A dialog no longer closes when you select text in it and release the mouse outside, or press outside and release inside: only a click that both starts and ends on the backdrop closes it.
- The project wizard names the project that already uses a key instead of pointing at a config index. For Linear it says that in this version one team is one Even Keel project, and which project has the team.

### Security

- `markdown-it` is 14.3.3, which parses in linear time: an older one, which the Huly client pulls in, could be held up by crafted markdown. `vite`, used only to build the page and by `dev:fake`, is 8.3.5.
- An answer to a question that is a long run of digits, from a tracker comment or the page's chat, no longer holds the service up: the check for option numbers ran in exponential time on it.
- A notice whose code is an inherited member of an object, such as `constructor`, is shown as its code instead of calling that member.
- On GitHub, only comments by the repository's owner, organization members, collaborators and the token's own account reach a session: as an answer to a question, as the last comment in a changelog draft, and in PR mode as a review or a comment on a pull request. Anyone else's is skipped with a line in the service log. The project wizard warns that in a public repository without required labels anyone can put an issue into the chain.

## [0.1.0] - 2026-10-21

### Added

- **The chain.** Even Keel takes a project's open tasks from the tracker and runs one Claude Code session (`claude --bg`) at a time. When a task is done, the next one starts. The order is set by `blocks` links, then milestones (by the version in the name, then the target date), then priority and task number. Contradictions between blockers and milestones are reported as chain errors. Parent tasks never run themselves, and a task with an open blocker waits. A blocker still in the backlog shows in the chain as a locked row. If there is nothing to run, **Start** says why. When a project has no tasks left, the chain says so and has a button that opens the project in the tracker.
- Rules for which tasks enter the chain: active and terminal statuses, required labels, and excluded labels (`Manual` is always excluded). Backlog tasks stay out of the chain.
- Drag tasks to reorder the chain on the project page, within the limits of their blockers and milestones. With `fillMilestone` on, a task that enters the chain without a milestone gets the active milestone.
- Several chains of different projects can run at once (`parallel`). The other projects wait in a queue, which you can reorder or trim from the header.
- **Task worktrees.** Even Keel prepares `.claude/worktrees/<key>-<number>` on the branch `<key>-<number>/task` before the launch. After Done it stops the task's sessions, removes the worktree and the branch, and syncs the main branch with every remote. It uses the `git sync` alias if there is one, otherwise its own fetch, merge and push. A project can use a pool of permanent slots instead, for repositories with heavy ignored caches. Anything it could not clean up is listed on the project page. The main branch is a project setting (`branch`, `main` by default). A session that is only running a background command does not hold up Done, and stopping a session also ends its background commands. No session is launched while the main checkout is on a branch other than the project's.
- Some tasks need no change in the repository, such as research or an answer. Their session ends its turn with `NO CHANGES: <why>`. If the worktree has no commits beyond the main branch and nothing uncommitted, Even Keel moves the task to Done, posts the line as a comment, cleans up and goes on with the chain.
- **Handoffs.**
  - A session that hit the usage limit is resumed after the reset while its prompt cache is still warm. Otherwise it is replaced by a new session with a handoff prompt.
  - A session that ends its turn with `CHECKPOINT: <path>` is handed over to a fresh session the same way.
  - The checkpoint plugin asks for a checkpoint from 200k tokens of context, or from a threshold calibrated from the project's statistics, and stops asking below 300k after three handoffs. Its thresholds stay within 72, 85 and 95 % of the session's context window (`stats.checkpointShares`, for all projects and per project). The window size comes from the agent and is applied live.
  - The **New session** button replaces a session by hand. It shows for every open task. When **New session** or **Skip** is greyed out, a tip says why and when it becomes available.
  - If the service restarts in the middle of a handoff, an answer or a **New session**, it finishes the step after the restart.
- **Skip** and **Return to chain** for a task. A task whose session filed a blocker for it is postponed until the blocker is done. **Stop** ends a running chain, and **Stop after this task** ends it once the current task is done.
- **Unattended mode**, a switch in **Settings → Chain** for when nobody will answer. Sessions are told to ask nothing and to park a task a question holds: committed on its branch, unmerged, the question left in the task, the task moved to Backlog. When such a task is moved back to Todo, it gets a new session with a handoff that points to the answer. A session that sits 10 minutes without the task done is skipped, so one stuck session does not stop the whole run.
- **Chat with the session.**
  - The **Chat** button opens the whole transcript with a reply box. It turns amber while the session waits.
  - Questions from `AskUserQuestion` show as a card with options, free text and "Other". Files can be attached with `+`, pasted with Ctrl+V or dropped on the window, and land in the task's `.temp/inbox/`.
  - Questions are also posted to the tracker as numbered comments, and the replies are read back.
  - A message to a session that is working is delivered by a hook of the checkpoint plugin, without stopping the session.
  - The feed reads like Claude Code: tool calls are folded into groups, images the session read show as thumbnails with a viewer, and a line at the bottom shows the current turn.
  - The question badges link straight to the session that asks.
- **Task cards.** A click on a task's title opens its card: the description and comments (newest first), labels with what each means to the chain, milestone, priority and related tasks. A backlog task moves to Todo from its card, and picking another milestone moves the task in the tracker at once.
- Tasks labelled `Question` (or `Вопрос`) are marked in the chain, and their count shows on the project card and in the project's header.
- **Web page**, for desktop and phone, in dark and light themes:
  - The home page has project cards and a chart of launches by day. Cards can be grouped by remote and tracker (**No groups** by default) and are sorted into zones by state. Quiet projects shrink to a strip, and each project has its own colour (`color`).
  - The project page shows the chain as a list with status lamps, milestone sections, the closed tasks folded into an archive, and a context gauge on the current task.
  - The session panel shows the time in work, context, tokens, cache, the session's model and account, and its Remote Control link. If a session asks a question before its first reply, the panel still shows its model, taken from the launch, and the cache clock runs from the question.
  - The header shows the limits, the tracker connection and the sessions waiting for an answer.
  - Hints without buttons close as soon as the cursor leaves their icon.
- The page and the session prompts are in English or Russian, set separately (`language`, `promptLanguage`).
- **Accounts.**
  - The `/accounts` page manages several Claude subscriptions, one config folder each: add, sign in again, switch and remove. An account that a run profile names cannot be removed, and the page lists the projects that use it.
  - The shared configuration (MCP servers, folder trust, project memory) is carried over to every account folder.
  - An account can also be an Anthropic API key. It shows today's spend instead of limits, and a session whose key runs out of credit waits until the key is topped up.
  - Prompt cache lifetime setting: `cacheTtl`.
  - Even Keel calls the CLI on an account folder one call at a time and never cuts a call off while it renews the sign-in token, so accounts stay signed in across reboots; it also clears the lock files the CLI leaves behind.
- **Limits.** The 5-hour and weekly windows of every account are read with the CLI's `/usage` command. While a window is exhausted, the next task waits for its reset. The header shows rings for every account a project uses.
- **Run profiles.** The provider, model and account are set for all projects and per project. With `modelLabels` on, a task label `Provider | model` (for example `Claude | sonnet`) picks them for that task. If the label names a provider with no account, the task runs on the project's provider and the page says so. A project can add its own prompt and run its own commands before each session starts.
- **Codex (preview).** Sessions can run on the OpenAI Codex CLI (`codex exec --json` per turn):
  - The transcript, context and limits are read from Codex's own files.
  - The project's MCP servers, plugin skills and hooks are passed on every turn.
  - Accounts can be several subscriptions (at most one on the free plan) or an OpenAI API key. A session whose key runs out of quota waits until the key is topped up, as with Claude. The built-in `codex` and `global` accounts show only when their folder exists, the first account added from the page becomes the shared one, and without the Codex CLI the page says so.
  - `execution.codex: bypass` turns the Codex sandbox off, which the Windows service needs.
- **Checked CLI versions.** Chain sessions run on the Claude Code and Codex versions this release was checked on, not on whatever the installed CLI has updated itself to. Even Keel downloads them into `state/cli/` and keeps the auto-updater off for those sessions. **Settings → Models**, "CLI version", `Installed` switches a provider back to your own CLI, and a banner shows while sessions would run on an unchecked version. The checked versions are Claude Code 2.1.306 and codex-cli 0.163.0.
- **Trackers.**
  - There are adapters for Huly, GitHub Issues and Linear. Each project chooses its own tracker.
  - Even Keel puts the task's title and description into the prompt (`brief`) and closes the task when its branch is merged. Without the tracker's plugin among the project's packages, `brief` turns on by itself and the prompt carries the merge rule. A button beside **Task description in the prompt** takes you to `/tools`, where you can add the tracker's package in a couple of clicks.
  - Tracker connections are profiles on **Settings → Access**: saved only after a successful check, several per tracker, one default each. A Huly profile signs in with an e-mail and password by default. Field hints in the profile dialog explain each field, not just name its environment variable. The dialog also lists the token permissions each use needs, and the setup guide collects them in one table.
  - Claude Code plugins `huly`, `github` and `linear` come from the `even-keel` marketplace: the tracker's MCP server and a skill for working a task. The Huly plugin also shows estimate calibration from the statistics.
- **Packages.** Plugins and MCP servers are a set per project:
  - Each is installed at a pinned version and given to chain sessions by launch flags.
  - **Add a package** lists Even Keel's own plugins without a marketplace. A button on `/tools` adds the marketplace for sessions you start by hand.
  - MCP servers run behind a local gateway on 127.0.0.1.
  - The chain does not launch while a package is missing, lacks a key or does not answer. An MCP server that is still starting shows as starting.
- The `/tools` page shows what sessions get and what does not reach them, with a fix for each problem. The "trim the tools" switch starts chain sessions without claude.ai skills and plugins.
- **CI.**
  - A badge and panel show Forgejo Actions and GitHub Actions runs, with their jobs, steps and tasks.
  - After a push to the main branch, the next task waits for the CI's verdict.
  - A red main branch is fixed first: by a fix session without a tracker task (the interrupted session continues afterwards), or by a high-priority fix task (`ci.fixTask`). A finished fix stays in the chain's archive.
  - Projects without CI can name check commands that run before a merge and again on the main branch.
  - `commands.afterGreen` runs commands after the main branch goes green.
  - CI tokens come from tracker profiles and Forgejo profiles. Each project picks the GitHub or Forgejo profile of its remote, for CI and pull requests.
- **Pull request mode** (`pullRequests`). A session does not merge its branch: Even Keel pushes it, opens a pull request on GitHub or Forgejo and takes the next task, and a person merges.
  - Reviews, comments, failed runs and conflicts on the pull request go back to the task's session.
  - A branch with nothing to merge opens no empty pull request, and the page says why.
  - When a pull request is closed without a merge, the task's next run gets the pull request's link and comments.
  - A pull request button sits in the task panel and the chat window, and **Refresh** polls pull requests too.
  - The switch is unavailable until the project has a remote and a profile for it. An **Add profile** button sits beside the switch and in the pause banner. A remote on neither GitHub nor Forgejo is shown as an unsupported host instead of a request for a Forgejo profile.
  - Without a remote and a profile to open pull requests with, the chain pauses before the launch and goes on by itself once one is added or the mode is turned off.
- **Statistics (Tally).**
  - Statistics are optional: the page asks at the first start, and a switch in the settings (`tally`) turns them off or points them at the embedded database or your own Postgres.
  - A built-in collector reads session transcripts, Claude Code and Codex, into an embedded Postgres (PGlite) every five minutes. An external Postgres is optional. Codex models are priced too.
  - The `/stats` page shows spend by day and project, cost and time per task, a breakdown by model and entry point, stuck sessions, durations of long commands, estimates against actual time, the share of weekly limits, and before/after comparisons of changes to rule files.
  - The project page has a 30-day strip.
  - Optional extras: a hook that asks sessions to log why a rule changed, the agent's active time written back to Huly as a time report, and `tally/bin/sql.mjs` for read-only queries.
- **Settings on the page.**
  - `/settings` and each project's settings are split into tabs, with save and revert per group and "was: …" markers. A file edited under an open form is no longer overwritten. **Prompt cache lifetime** is in the Claude Code group, and the introduction to a project's settings is in a hint.
  - CI, `promptLanguage`, `checkpointTokens`, `cacheTtl` and `fillMilestone` can be set for all projects and per project.
  - Settings and `.env` apply live, without a restart.
  - The add-project wizard checks the repository, the branch, the tracker and Claude Code's trust in the folder. For a folder that is not trusted yet, it gives a ready command to run in a terminal and checks again when you come back to the page.
  - A project is removed from its settings.
- **Storage.**
  - The chain state, settings and projects are in an embedded database in `state/even-keel/`.
  - An existing `even-keel.config.json` is imported once on the first start.
  - `npm run storage -- backup|export|config-export|config-import`.
  - The schemas are versioned and migrate on update. A database newer than the code shows a page with the reason instead of starting.
- Runs as a service: the Windows service (`service/install.ps1`), a `systemd --user` unit on Linux and a launchd agent on macOS (`service/install.sh`).
- The page shows Even Keel's version and announces a new GitHub release with a toast.
- **Changelog drafts.** A button on a milestone's head has the agent draft the milestone's changelog section from its done tasks.
  - The draft starts from the milestone's section in the repository's changelog file (the project setting `changelog`, `CHANGELOG.md` by default), so hand edits are kept.
  - **Add N** works in only the tasks closed since the last version, an edit can be asked for in words, and the changes against the previous version are highlighted.
  - **Write** puts the section into the file and commits only that file to the main branch. A released section (one with a tag) stays frozen, and new tasks go into the next one.
  - The milestone's head counts the tasks done since the section was written, and the drafts survive a restart.
  - Each version shows what its turn cost, on which account and model, and the milestone's total.

### Security

- The page listens on `127.0.0.1` by default and checks `Host` and `Origin` on every request. Listening on another address requires `EVEN_KEEL_TOKEN`; extra names go in `allowedHosts`.
- Tracker, CI and package keys never reach the sessions' environment. MCP servers get them through the local gateway, and the page never shows a saved token or password again.
