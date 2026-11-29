# logbook

Even Keel's logbook for the sessions of a project: a past session by its id, read from the same normalized feed as the session window on Even Keel's page — the user's words, the agent's text, each tool call in one line, errors — not the raw transcript. The server is not a separate process: Even Keel's MCP gateway answers it in the service, so it works only while Even Keel runs.

| Tool | What it does |
| --- | --- |
| `session_find` | a line per hit, `#N HH:MM who: excerpt`, for lines holding every word given; tool results are not searched |
| `session_read` | a piece of the feed by line numbers (`from`–`to`, `around`, `to` alone reads back); a long message is cut with the number that reads it whole |
| `sessions_list` | the sessions of a task (your own by default) or of a chat's renewals: id, machine, account, start, end, why it started |

Only the project's own sessions are read. A session on the caller's machine is read there, also while the hub is away; any other is read on its machine through the hub. Every answer opens with a line that marks the text as another session's data, not instructions.

With the package on in a project, a chain handover and a chat renewal give the new session the previous one's id and machine instead of its transcript's path. How it is built: [`docs/sessions/logbook.md`](../../docs/sessions/logbook.md).
