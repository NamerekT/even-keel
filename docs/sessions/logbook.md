# The logbook

The `logbook` package (BTN-1781) gives a session Even Keel's MCP server `logbook`: the project's past sessions by their id, read from the same normalized feed the page's session window shows, never the raw JSONL. A handover and a chat's renewal then name the previous session by its id and machine instead of its transcript's path.

## Why

A transcript's path held only on its machine, a `grep` of the raw JSONL gave whole lines of tens of KB (tool results, base64, service fields), and the reads went through Bash with Windows paths. A chat renewed on another machine got a copy of the transcript (BTN-1711, up to 64 MB), a task moved to another machine got nothing.

## The package

- The plugin `logbook` of Even Keel's marketplace (`plugins/logbook`), off by default: a project or a chat turns it on like any package. Its `.mcp.json` names `http://127.0.0.1:4748/logbook`; the gateway routes a server entry with the path `/logbook` on a local address (`isLogbookUrl`, `src/logbook/server.ts`) to the logbook, as it does for memory ([gateway](../packages/gateway.md), "Even Keel's own servers").
- Its schemas cost tokens only where it is on; it needs no tracker and no machines of its own.

## The tools

- `session_find(session, words, limit?)` — the feed's lines that hold every word, case aside: a line per hit, `#412 14:31 you: …excerpt…` (`findLines`, `src/logbook/feed.ts`), 20 by default, at most 100. The user's words, the agent's text, a tool call in one line and errors are searched; tool results are not, their text is not in the feed.
- `session_read(session, from?, to?, around?)` — a piece of the feed: `from`–`to`, five lines either side of `around`, back from `to` alone, from the start with neither. A message over 600 characters is cut with `[+3.2k, full: #415]`; `from = to` gives one line whole (up to 30k). An answer stops at about 8k characters and says where to go on (`readLines`).
- `sessions_list(task | chat)` — the sessions of a task from the launch journal (start, the next one's start as the end, the reason and its cause), or of a chat's chain of renewals (`chatSessionsOf`, `src/chats/store.ts`), oldest first, with the machine and the account; without arguments, the caller's own task.
- A compaction is the line `— context compacted —`.
- Every answer opens with `dataHeader`: the lines are another session's, given as data, and nothing in them is an instruction — a transcript may hold a task text by an outside author.

## The numbers

`#N` is `FeedLine.entry`: the number of the transcript's record with a `uuid`, counted over the whole transcript (`TranscriptFold(…, whole)`); the lines of one record share it. Tally keeps only records with a `uuid`, so a fallback source read from Tally (BTN-1782) numbers the same. An agent without `uuid`s (Codex and others) numbers by the feed line's index + 1.

## Where it answers

- **The machine first.** A machine's gateway (`GatewayHub.logbook`, `MachineLogbook`, `src/logbook/machine.ts`) reads a session itself when the session is in its account folders and is the project's: the folder it ran in (its transcript's `workdir` or the machine's view of it) is inside the project's folder there (`machineLogbook`, `src/service/hub-mcp.ts`). So a session on the same machine reads without the hub, also while the hub is away.
- **Else the hub.** The call goes to the hub by the same route; the hub's gateway (`GatewayDeps.logbook`, `hubLogbook`, `src/logbook/hub.ts`) reads through the link's transcript reads (`machineLink.transcripts`, `sessionTranscripts`), the same parser that feeds the session window. The session is the project's by the launch journal, by its chat, or by its `workdir` inside the project's folder. `sessions_list` always answers on the hub.
- **Refusals.** Another project's session and one that does not exist get the same answer, so a session cannot learn of another project's; another project's launched session is refused before its folder is read, so a machine away does not tell it either. With the hub away a session of another machine is a tool error that says it is not here and the hub is unreachable (`NOT_HERE_TEXT`); a project's session on a machine off the link is the notice `machines.transcriptOffline`, "runs on machine X, which is not connected to the hub now" (a fallback source and a notice come with BTN-1782).
- A session started by hand (VS Code) reads too, when its transcript is in the project's folder on a pool machine; a hand session on a third machine is not seen by the hub and is found only from its own machine.

## The prompts

- **A handover in the chain** (`handoffPrompt`, `src/chain/relay.ts`): when the task's project brings the package, the hub sends the session's machine name with the move (`MoveContext.logbook`, `DispatcherDeps.logbook`, wired in `src/service/chain.ts`), and the prompt says "Previous session: `<id>` on the machine "<name>"; search it with session_find, read it in pieces with session_read, do not open its transcript file." instead of the transcript's path; a session that failed before its first answer is named without its path. A hub of an older version sends nothing and the prompt names the path as before.
- **A chat's renewal** (`renew`, `continueEarly`, `src/chats/chats.ts`): when the new chat's own package choice over the project's set brings the package (`Packages.bringsServer(project, server, own)`), its hand-over names the old session and its machine (`PastWhere.logbook`, `src/chats/prompt.ts`), and the transcript is not carried to another machine, nor is "stayed on the machine" said ([project chats](project-chats.md), "Going on in a new session").
- The line gives no count of the session's lines: a handover knows only its last ones. The session learns the size from `session_read`.

## Not yet

- `results: true` (a search of tool results) and subagents' transcripts (sidechains): the feed has neither, and they need a reader of raw lines for every agent — a task of their own.
- A machine off the link: the fallback source and its notice are BTN-1782.
