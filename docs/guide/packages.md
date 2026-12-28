# Packages

A package is a plugin or an MCP server. Even Keel keeps a set of them per project and gives it to chain sessions and the page's [project chats](project-chats.md) at every launch: a pinned version, installed with one button and updated with another, while a running task stays on the version it started with. A package you turn on or off for the project reaches the next session of every task, a postponed one too, and the sessions already running: at once or with your next message ([the chat window](chat.md#the-chat-window)).

The keys of packages, entered in the catalog, are kept in Even Keel's `.env`. MCP servers run behind a local gateway of Even Keel, so the keys never reach a session.

Installing a tracker's package for the first time is in [setup](tracker-connect.md#with-the-plugin).

- [Where packages are managed](#where-packages-are-managed)
- [Pinned versions](#pinned-versions)
- [Tracker servers and their profiles](#tracker-servers-and-their-profiles)
- [The `tasks` package](#the-tasks-package)
- [What other agents get](#what-other-agents-get)
- [Your own skills](#your-own-skills)

## Where packages are managed

Packages live in two places.

**Settings** → **Packages** is the catalog: adding a package, install, update, check (one or all), remove, whether it is on by default, the shared values of its settings and its keys.

Even Keel's own packages are always in the list, each with a line on what it is for. One that is off shows "not installed" and downloads nothing; such packages are folded under **N more, not installed** at the foot of their group, open by itself while you have installed none. A package's switch installs it and turns it on: the row moves up to the installed ones and shows the install under way or its error. **Remove** deletes the package's files and leaves the row off. Plugins of other marketplaces and MCP servers show up once you add them with **Add a package**.

![The shared settings at Packages: the package catalog with Check all, Update all and Add a package at its top; under Even Keel each of its own packages with its version or "not installed", a line on what it is for, and the switch of whether it is on by default](images/packages.webp)

**Project packages**, the wide button at the top of the **Sessions** tab of a project's settings, lists the packages turned on in it, or in amber the first problem among them. It opens the project's own set:

- a switch per package, with ↺ beside it when the project chose for itself — it puts back the catalog's default; a package of Even Keel's not installed yet is installed by it, for this project only;
- the package's problems in this project;
- its settings for this project.

Packages are grouped by source — Even Keel's, other marketplaces, MCP servers — and the plugins of trackers the project does not use fold under "N more".

### Adding an MCP server

**Add a package** → **MCP server** asks for a name and either an address with its headers or a command with its environment. Instead of typing them you can use the JSON a server's README gives: choose **Paste JSON** and paste it. Pasting it straight into the address or command field does the same.

- It reads `{"mcpServers": {…}}`, `{"servers": {…}}`, `{"<name>": {…}}` and one server alone (`{"command": …}` or `{"url": …}`), which you then name. Comments and a trailing comma are fine.
- **One server** fills the fields, so you see what you got, change it and press **Add**.
- **Several servers** are listed with a box each; the ticked ones are added. One already in the catalog, with a name the catalog cannot take or with neither an address nor a command says so and stays out.
- `cwd`, `timeout` and values too long for one line are saved with the server although no field shows them; anything else Even Keel does not use, such as `disabled`, is named as not taken.

A token written in the JSON is treated as one typed into the field: after saving, the page never shows it again. `${NAME}` stays a reference to the key `NAME`.

Package settings can be changed for every project (in the catalog) or for one project (in its packages). Settings you leave at their inherited value follow the package's defaults after an update; your changes stay. Reset a value to inherit it again. A running task keeps the defaults of its pinned version.

### The built-in `agent-bridge` plugin

The `agent-bridge` plugin is built in: every project has it from the first start, and its row shows a "built in" tag instead of the switches and **Remove**.

Handoffs, chat messages mid-turn, the check before a merge, standards and the badge's status line all run on its hooks. It puts nothing into a session's context until a hook has something to say, so each of these features is turned off by its own setting, not by the package.

**Update**, **Check** and its version work as for any package; after an update of Even Keel it needs no **Update**, as none of Even Keel's own plugins does ([Plugins](updating.md#plugins)).

### Project memory

A project's memory is the facts sessions save for later sessions of it. It lives in Claude Code's memory folder of the project, `~/.claude-memory/<project>`:

- Claude Code chain sessions use it as Claude Code's own memory, as the sessions you start yourself do.
- Codex and the other agents get it through the plugin's `memory` MCP server, which reads and writes the same files, and each session's prompt lists what the memory holds.
- A fact one session changed while another was working is not overwritten: the second session gets the new text and writes its change over it.
- Even Keel commits every change to a git repository of its own per project, in `state/even-keel/memory/`, so an old version can be brought back.
- A machine of a hub keeps copies of these folders over the link: each project of its pool, and any other folder there once you bind it to a project under **Other projects' memory** on the machine's page (a clone you work in by hand, say). Edits made while the machine is offline go to the hub when it is back; a folder neither in the pool nor bound is left alone.

## Pinned versions

An MCP server started as `npx -y <package>@<range>` is pinned with its whole dependency tree: Even Keel keeps the npm lock file next to the install, and an update that changes any dependency says how many in a notice (the list is in the log).

npm runs no install scripts of the package or its dependencies; a package that does not work without them has the **Install scripts** switch in its details, and the scripts then run as the service's user.

A server started any other way (`uvx`, `docker run`, `npx` without `-y`) fetches what it likes at every start: its row shows "version not pinned", and writing the command as `npx -y <package>@<version>` pins it.

## Tracker servers and their profiles

A tracker's MCP server connects with a tracker profile: the one the project picked, or, for a tracker that is only one of the project's [several task sources](tracker-several.md), the profile of its last source on that tracker; otherwise that tracker's default profile.

The profile supplies its whole set of connection fields: an optional address left blank uses the server's default, such as GitLab.com, even if the default profile points to a self-managed server. The GitHub, Linear and GitLab MCP servers use the profile's own token.

A Jira profile can connect Atlassian's MCP server through OAuth with one button instead of a separate MCP token; Even Keel keeps and refreshes that access, and the sessions never see it ([MCP through OAuth or a token](tracker-connect.md#jira-mcp-through-oauth-or-a-token)).

## The `tasks` package

The `tasks` package gives sessions Even Keel's own task tools, the same for every tracker: read a task and its comments, create tasks with their links, change fields and status, comment, and leave the handoff note. The project's statuses, labels and milestones come to the session from Even Keel, so it uses the right ones on any tracker.

A batch of tasks interrupted by a restart of the service can be repeated by the session without making duplicates. On GitHub, GitLab and Forgejo such a task carries a hidden marker at the end of its description, visible only when you edit its source; leave it there.

## The `logbook` package

The `logbook` package lets a session search and read the project's earlier sessions by their id, a piece at a time, from any machine of the pool. It is off until you turn it on for a project or a chat. With it on, a new session after a limit, a checkpoint or "New session" is told the old session's id and machine instead of the path of its transcript file, and a chat continued on another machine no longer gets a copy of the old transcript in its folder. A session reads only the sessions of its own project ([how it works](../sessions/logbook.md)).

When the old session's machine is not connected to the hub, the session reads the copy Tally keeps, which may lack the last few minutes and cuts long texts; a task's session is also told once the machine is back. With stats off there is no copy, and the session is told the machine is away.

When a project's tasks and chats run on more than one machine and the package is off, Even Keel offers it: the project's "What sessions get" turns blue, and its packages open with "Add the logbook package?". Add turns it on for the project; "Not now" hides the offer for that project in this browser.

## The `secrets` package

The `secrets` package lets a session ask you for an API key, a password or a code: you type it on the page, and the session learns only that you gave it or declined ([in the chat](chat.md#a-secret-the-session-asks-for), [how it works](../sessions/secrets.md)). It is off until you turn it on for a project or a chat.

## The `browser` package

The browser is a **preview** for now: it is new and may still change.

The `browser` package gives a session a browser with no window on the machine it runs on: the session opens the page it works on, presses, types, reads what changed and takes a picture of it ([how it works](../browser.md)). It can also check an animation frame by frame and take one page in several sizes, themes and languages as one picture. It is off until you turn it on for a project or a chat; an HTML file of a session, opened where there is no browser, [offers it](browser-tab.md#html-files) too.

- **You see the pages live** in a panel beside the chat and can click and type in them yourself: [the browser tab](browser-tab.md). Ask the session to open a page, and it opens there, not in your system browser. To have it use another browser, say so in the chat or in the project's instructions.
- **The browser is downloaded once to each machine**, about 200 MB, after you turn the package on. Until it is there the package's row says so; the chain does not wait for it, and a session that calls the browser is told to try again.
- **On Linux it needs system libraries.** Where they are missing, the row names the command to run on that machine; it needs `sudo`. The Docker image has them.
- **Sites open by themselves, and what is sent on a foreign one asks you.** On the machine's own addresses, such as `localhost:3000` or its address in the network, and on the sites you name under **The project's own sites** in the project's settings → **Sessions** the session does everything without asking. On any other site a button that sends, pays, deletes, publishes or signs asks you with a card in the chat every time ([in the chat](chat.md#a-site-the-session-wants-to-open)). **Don't ask…** on the card turns the question off, for that site or anywhere. All the switches, the one for being asked before such a site opens too, are in **Settings** → **Sessions**, **Browser: what asks you first**. Even Keel's own page never opens there.
- **Files go both ways.** The session gives a page files of its own working folder only, and a foreign site gets one after your yes. What a page downloads is saved into `.temp/downloads` of that folder, up to 1 GB a file. The session can open an HTML file of its folder too, such as a report it made. When its answer in a chat only names such a file by the path, Even Keel reminds the session, once a file, that it can open it beside the chat (not on OpenCode).
- **Sign-ins are kept for the project** on that machine, so the next session is signed in already. A session sees only its own tabs.
- **Passwords are hidden** from what the session reads, unless the page itself prints one as plain text and the session takes a picture of it. A password you gave Even Keel as a secret the session types by its name, without seeing it, and only on addresses you allowed ([in the chat](chat.md#a-secret-the-session-asks-for)). Use test accounts all the same: the session acts with whatever the browser is signed in to.
- The browser closes when its session ends, or after 15 minutes without use.

## What other agents get

- **Codex** sessions get the same set: the MCP servers, and of a plugin its skills and hooks (not its commands and agents), installed into each Codex folder on its first turn there and kept off for your own Codex sessions.
- **OpenCode** sessions get the MCP servers and a plugin's skills, plus the hooks of the plugins that bring OpenCode support: `agent-bridge` and Huly's do.

The chain does not start a task while a package of its project is not installed, lacks a key or does not answer. A server that does not answer is asked again by itself: while the project's chain runs, at least once a minute, and at once when you start or resume the chain.

Nor does it start a Codex task when Codex would not run a plugin's hooks (it checks that it trusts them first, and a new Codex version may change how): the session would go without the check before a merge and the context reminders. The page names the package; update Even Keel, or for now run the task on another provider.

## Your own skills

Your own skills need no package. Claude Code reads them from `~/.claude/skills`; Even Keel keeps them in `~/.claude-config/skills` (the same on every machine, [your Claude Code configuration](hub-machine.md#your-claude-code-configuration-on-every-machine)) and links each one into `~/.agents/skills`, where Codex, OpenCode and Copilot read them, so an edit of a skill reaches every agent at once. A skill of your own in `~/.agents/skills` stays as it is, and a link you made there to somewhere else too.

To delete a skill, delete it from `~/.claude/skills`, where you see it. Even Keel notices within seconds while it runs (or at its next start) and deletes the skill from `~/.claude-config/skills`: Codex, OpenCode and Copilot lose it at once, your other Claude accounts at their next launch, your other machines after their next sync. A skill deleted from `~/.claude-config/skills` goes the same way. The configuration's history keeps a deleted skill, so it can be brought back with git. Replacing the link in `~/.claude/skills` with a folder or a link of your own keeps the skill where it is.

A skill hidden from chain sessions — by **Hidden skills** under [Trim the tools](sessions.md#lean-sessions), or by `skillOverrides` in the project's `.claude/settings.json` — is hidden only in Claude Code sessions: Codex, OpenCode and Copilot chain sessions still see it. A skill that leans on Claude Code's own tools (Edit, `/rewind`, subagents) works poorly on another agent.
