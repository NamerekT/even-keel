# secrets

Secret requests for Even Keel's sessions: a session asks for an API key, a password or a code, the user types it on Even Keel's page, and the value never passes through the model. The server is not a separate process: Even Keel's MCP gateway answers it in the hub, so it works only while Even Keel runs.

| Tool | What it does |
| --- | --- |
| `secret_request` | asks for a secret by its name, what it is for and the site or service; `fields` asks for several at once (a login and its password) in one card, each with its own label and a `mask` flag — `false` shows what is typed, for an e-mail or a login; waits up to 10 minutes for the answer and says for each secret whether the user gave it or declined; "still waiting" — call it again with the same arguments. A secret Even Keel keeps already is answered at once, without asking the user, and so is a request for a service it keeps other secrets of; `new: true` asks for another one all the same, `replace: true` for a new value of one that no longer works |

- The user sees the request over the field of the chat's window and types the value into a field that is only written, never shown back. A channel's notification only says that the session waits for a secret and links to the page; a value is never taken through a channel.
- A given secret lives as long as its chat or task, or for the project when the user ticks it; the project settings list them with what each is for and its date, with "Replace" and "Remove".
- The server's `instructions` name the secrets kept for the session that starts: the project's and its own chat's or task's, never a value and never another chat's or task's. Claude Code and OpenCode show the model the list, Codex only its first line, Copilot nothing.
- A chain running unattended declines at once what is not kept already: there is nobody to ask.
- It guards against an accidental leak (the transcript, the stats, the log, a notification), not against a model that tries to take the secret on purpose.

How it is built: [`docs/sessions/secrets.md`](../../docs/sessions/secrets.md).
