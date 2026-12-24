# Sessions: a question with options

A session that needs a decision of its user asks it on a card with options: in the chat, in the tracker's comment, in the event log and on the buttons of a notification. All of them read one neutral thing, `SessionView.ask` (`src/sessions/ask.ts`), whatever the agent is. Where it comes from depends on the agent (BTN-2138):

| Agent | Tool | Where the open question is |
| --- | --- | --- |
| Claude Code | its own `AskUserQuestion` ([`agents.md`](agents.md), "Questions and answers") | the pending call in the transcript, or the job file |
| Codex, OpenCode, Copilot | `ask_user` of the tasks server | the last `ask_user` call in the transcript that was not refused, until the next prompt |

A session has one question tool at most. A session of a project whose set has no tasks server has none unless it is Claude's: it asks in the last message of its turn, and its stop is told as [a stopped session](../web/event-log.md#a-stopped-session).

## `ask_user` (`src/taskmcp/ask-user.ts`, `asks.ts`)

- **The schema** is that of `AskUserQuestion`: 1 to 4 questions, each with `question`, `header`, `multiSelect` and 2 to 4 `options` of `label`, `description` and an optional `preview`. "Other" is the card's own. `checkQuestions` refuses what the card cannot show: a question or a label that repeats, a missing text, a wrong count. A missing header or description passes.
- **The call does not wait.** It answers that the user sees the question and the turn must end. The answer comes as the session's next prompt, the same `replyPrompt` a Claude session gets, so the question lives through a restart of the service and needs no process.
- **Nothing is kept of an asked question on the hub.** The fold of each agent's transcript opens the question from the finished call (`AskCalls`, `src/sessions/ask-call.ts`), with the call's id as the question's. `isAskCall` knows the tool by any agent's name of it: `mcp__…__ask_user`, `…_tasks_ask_user`, `…_tasks-ask_user`, `…tasks.ask_user`.
- **A refused call opens nothing.** A tool result with `isError` is `status: failed` in Codex's rollout, `state.status: error` in OpenCode and `success: false` in Copilot. On OpenCode 2 the call is inside a program of `execute` and has a status of its own there (`opencode.md`, "MCP calls"): a program that fails after the question was taken keeps the card.
- **The model that goes on after the call.** The monitor holds the question back while the turn runs (`toView`, `src/sessions/monitor.ts`), so an answer never stops a working turn. A resume's turn counts from its start: until the resume returns, the agent's list still has the stopped turn, so a new question of a held session waits too (`ResumeHolds.asksAnew`, BTN-2355). Several calls of one turn make one card. A session that merges after all closes its task as usual.
- **A turn cut off after the call** by a limit or an error is not retried: the question is out, so the fold gives no `apiError` while one is open.
- **Who sees the tool.** The launch adds `ask=1` to the tasks server's address for every agent but Claude (`asksThroughTasks`, `LaunchPlaces.asks`), and the server lists and takes `ask_user` only there (`TasksScope.asks`). A project chat gets it the same way, without `?task=`.
- **How the session learns of it** (BTN-2179). `codex exec` puts MCP tools among the deferred ones and shows the model only the server's name, so it asked in text. The first prompt of a session that has the tool therefore says to ask by it, to look it up by name and to end the turn after the call (`PROMPTS[lang].askUser`).
  - *What it opens with* (BTN-2392): the work and the condition of a question, before the tool is named. While it opened with "Put a question to the user…", small models took it for an order and asked instead of working.
  - *Who gets the line:* an agent of `asksThroughTasks` whose packages bring the tasks server: `PlanContext.asks` for a chain session, `ProjectChatsDeps.asks` for a chat, by the chat's own package choice. Claude never does.
  - *Where it stands:* in a chain session's launch and handoff prompts after the project's instructions (`withAskUser`, [`models.md`](models.md), "Prompts"); in a chat before the hand-over and the user's words (`ProjectChats.firstPrompt`). A resumed session has it already and is not told again.
  - *A refusal allowed in advance* (BTN-2412, `askRefused`): a chain session's line ends with the user's permission to follow the steps of a refusal, the move of its own task to Backlog included. The mode may be turned on after the start, and Codex's `auto_review` trusts the prompt, not a tool's answer. A chat is never refused and does not get it.
  - *Unattended:* a chain session gets that mode's rules instead. A chat gets the line all the same, since it may ask.
  - *Why not the server's `instructions`:* Codex shows the model only their first line, Copilot nothing ([verified](../verified/sessions.md)).
- **Unattended mode** refuses the call of a chain session. The refusal says that the turn goes on, since a Codex session took the tool's "end your turn right after it" for a refused call too and left its task unparked (BTN-2197). It carries the whole rules of the mode, how the task is parked included, from the prompt's own text in the project's prompt language (`unattendedSteps`, `src/chain/relay.ts`; with the project's main branch and its PR mode, or those of a project without git): a session started before the mode was turned on has none in its prompt (BTN-2403). A project chat may ask: its person is at the page.
- **The refused question is kept on the task by the server** (BTN-2408, `KeptQuestions`, `src/taskmcp/kept-question.ts`): the steps arrive and small models mostly do not follow them, and the question was then only in the session.
  - *What is written:* a comment with each question and its options (`refusedComment`) and the tracker's question label, if it has one. The refusal then says that both are there, not to write them again, and to take the label off if the task is finished after all.
  - *How the refusal ends:* on the one call left to the session, `task_update` with its key and Backlog. Told only what was done already, `gpt-6-luna` took the task for put off and never tried to move it.
  - *Codex's reviewer refused that move* four times of six while nothing in the prompt of a session started before the mode allowed it ([verified](../verified/codex.md)). The prompt allows it since BTN-2412; whether that is enough is [not checked live](../unverified/codex.md). A refused move leaves the task in progress with its question on it.
  - *Not the status:* the session may still take a default and finish, and statuses are not the dispatcher's to move (invariant 2). A task the session does not park is skipped by `unanswered` ([unattended mode](../chain/unattended.md)).
  - *No answer is read from that comment:* `TrackerQuestions` follows only the questions it published itself, so the comment sends the person to the session's chat, or to a comment and the task moved back into work.
  - *A repeat* of the same question adds no second comment. That is remembered in memory, so a restart between the two calls may leave a double.
  - *A failed write* is a line in the log, and the refusal does not claim it. A fix or a carry session has no task of its own: nothing is written.
- **The hub away.** A machine checks the question itself and answers as the hub does, adding that the answer may take longer: there is nothing to send, the question reaches the hub with the session's facts.

## Why not the agents' own tools (research, 2026-12-14)

The condition for an agent's own tool: in the way Even Keel runs it, the question is seen before the turn ends, can be answered from the page and lives through a restart of the service. Checked on the installed CLIs against a scripted model ([verified](../verified/sessions.md)); only Claude's passes.

- **Codex** (0.173.0 and 0.177.4, `codex exec`) has two tools, both offered with no flag.
  - `request_user_input`: `exec` refuses the request, the model gets `{"answers":{}}` at once and decides by itself. 0.177.4 no longer offers it by default.
  - `request_user_input_async`, on newer models only (`gpt-6.1-sol` has it, `gpt-5.5` does not): the call answers `{"accepted":true}`, the question becomes a line of text and the model works on.
  - Every turn turns both off with `-c tools.experimental_request_user_input.enabled=false` (`NO_OWN_QUESTIONS`, `src/codex/cli.ts`). `--disable send_async_message` does not.
  - The app-server has `item/tool/requestUserInput`, but the chain's turns do not go through it (openai/codex#52675), and a pending request lives in its process.
- **OpenCode** (1.19.6): `opencode run` makes its session with the rule `question: deny`, so the `question` tool is not offered, with `OPENCODE_ENABLE_QUESTION_TOOL=1` or without. Through `opencode serve` it works by the code, but a question waits in the server's memory.
- **Copilot** (1.0.122): with the prompt on stdin `ask_user` is not offered even without `--no-ask-user`; it belongs to the interactive mode and ACP. The flag stays.
