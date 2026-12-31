# Chain: unattended mode

## Unattended mode (`unattended`)

A switch on `/settings`, the Chain group, and a row right under the theme in the gear menu and the burger's sheet (`UnattendedRow`) — for when nobody is there to answer, at night say. Stored as Even Keel's setting row `unattended` (`docs/storage.md`; the command `chain/unattended` with `{ on }`); while it is on, the header is a night sky with a moon (`NightSky`, [`docs/web/header.md`](../web/header.md#the-night-sky)). The banner it had until BTN-1883 is gone, and so is its notice kind: a stored `notices.unattended` is dropped on read (`RETIRED_NOTICE_KINDS`, `src/notice/kinds.ts`).

- **The prompt.** `PROMPTS.unattended` (`src/chain/prompts.ts`) is appended to each new session's prompt — launch, handoff, "New session", fix and carry:
  - ask no questions and do everything the question does not hold up;
  - a question with a default option — take it, finish and merge, file the question as a task;
  - a task that cannot be finished without an answer — commit to its branch until `git status` is clean, do not merge, put the question with its options in a comment, add the question label, and as the last step move the task to Backlog (the post-commit hook moves the status forward, so after the commit and with a check).
  - The text names the project's main branch (`branch`), and in PR mode a task finished on the default option ends by `PULL REQUEST: .temp/pull-request.md` instead of a merge; a fix and a carry merge in PR mode too (`unattendedGitOf`, `src/service/unattended-git.ts`, for the prompt and the refusal of `ask_user` alike; BTN-2406).
  - A project without git gets `PROMPTS.plain.unattended` instead (`unattendedGitOf` gives `null` for it; BTN-961). It differs in having no commit, branch, merge or hook: a finished task ends by its result and `TASK DONE`; one that cannot be finished leaves the folder's files as they are and ends its turn without `TASK DONE`, which would close it.
  - Chat replies (resume and SDK steering) and automatic resumes do not add the text; sessions started before the switch was turned on get it only with a new session or a handoff, or in the refusal of `ask_user` ([questions](../sessions/questions.md)).
  - A question refused there is put on the task by the server itself, as a comment and the question label, whatever the model does next; the move to Backlog stays with the session (BTN-2408).
  - A session without the rules that ends its turn on a question in words gets nothing more (decided in BTN-2403): it has stopped, so writing to it is ruled out (invariant 1), and Even Keel does not put its words into the tracker, since it cannot tell a question from a report. The `unanswered` skip below covers it: the event log and the channels name the task with how its last message begins, and the answer is given in its chat.
- **A task moved to Backlog** with the question label stays open even when its session ends the turn with `TASK DONE` or `NO CHANGES:` against the rules ([cleanup.md](cleanup.md), "Parked with a question"; BTN-2409).
- **A task moved to Backlog** drops out of the chain like any task back in an inactive status: it is released, and the worktree or slot with its branch stays. Moved back to Todo once the user has answered, it gets a handoff that points at the answer (exception 9). The task's card does both in one press: the answer goes to the task as a comment, the question label comes off and the task is back in the chain (BTN-2431, `docs/trackers/layer.md`, "The answer to a question"). A clean tree matters in "slot" mode: a dirty slot is not taken, and a couple of parked tasks with litter would stop the chain.

## The two quiet-session skips (`src/chain/quiet.ts`)

Both work only in unattended mode; neither touches the session.

- **`unanswered`.** The current task's session is not mid-turn (a question it waits on counts), has no limit, paid-usage wait, failed launch (a model refusal, a refused plan or an unknown error, [exception 19](exceptions.md#the-list)) or checkpoint, and has been quiet for `quietMinutes` (10 by default, at least 1; shared and per project) — counted from the latest of its last response, the chain's taking of the task and the last `--resume` or handoff by a checkpoint or "New session" (`resumedAt`). The task is skipped as by "Skip" (`skip` in the log), so the night does not stand still when a session did ask or a hook sent it back. A merged task goes to Done within seconds and is never caught.
  - The launch log's `skip` entry carries `LaunchEntry.unanswered`, which a person's "Skip" does not: from it the event log writes `eventLog.skipped` and the channels get a notification (BTN-2139, [`docs/web/event-log.md`](../web/event-log.md#a-stopped-session)).
  - A carry session (`<KEY>-CARRY`) is let go the same way, as its "Skip" would ([`projects.md`](projects.md), "The carry session", BTN-693).
  - A fix session (`<KEY>-FIX`) is not: its "Skip" would let the chain launch tasks on a red main, so an idle fix holds the chain until the user answers or skips it.
  - A session asleep until an alarm it set itself is waited for within `wakeMinutes`: below.
- **`quietTooLong`.** The chain does not wait for a task in Done (`closing`) longer than 10 quiet minutes from the session's last response (`DONE_QUIET_MS`, a constant and no setting: it is another wait than the one above): the task goes to `released`, the released-task sweep cleans it up once its session is not mid-turn ([`cleanup.md`](cleanup.md), "Released tasks"), and the chain goes on.

A turn that ended on a background command (`shell`) is mid-turn for both: [`background.md`](background.md).

## A kept answer (BTN-2187)

A skipped task's session can be answered from the chat while its chain runs another task, whoever skipped it. Giving the answer at once would put two tasks to work and to merge side by side, so it is kept for the task's turn (`src/chain/held.ts`):

- **Kept.** `Talks.answer` stores it in `Shelved.answer` (its prompt, the words and files for the page, the session, the question) and takes the skip off; the task stays in `released` and returns to its place in the order. A second answer joins the first. Only a skipped task, or one that keeps an answer already, takes one: any other task beside the current one is refused with `chain.notCurrent` as before, and so is "New session" with a message.
- **Given.** When the chain is back at the task, `followHeld` resumes the same session with it (exception 6 of [`exceptions.md`](exceptions.md)) once the session is not mid-turn and its account and limit take a resume. The answer leaves the state before the delivery, so a restart in its midst does not give it twice. With the session gone, the new one gets the question and the answer at the end of its first prompt (`PROMPTS.heldAnswer`).
- **Given back.** If the session asks another question by then or did not take the answer, the words and files go back to the chat as an undelivered message (`giveBack`).
- **Dropped.** The cleanup of a task that is over drops its answer with a line in the log.
- **A reply in the tracker** is not kept: its question is read again once the chain takes the task back ([trackers](../trackers/layer.md#reading-the-answer)).

The page has the kept answers in `chain.answers` ([the banner](../web/session-panel/composer.md#banners-over-the-field)).

## A session asleep until its own alarm (BTN-2462)

A Claude session can end its turn and set its own continuation with `CronCreate` or `ScheduleWakeup`; its process lives on and starts the next turn by itself. What Even Keel reads of it and how the page shows it is in [`background.md`](background.md#a-turn-that-ended-on-an-alarm-of-its-own-btn-2462). For `unanswered`:

- **`wakeMinutes`** (60 by default, shared and per project, applied live) is how far ahead the alarm may be, counted from the same moment as the quiet minutes, for the chain to wait for it. A later alarm holds nothing: the task is skipped by `quietMinutes`, or "tomorrow at nine" would stop the night. `0` — no alarm is waited for. The comparison has two minutes of slack, since the CLI rounds an alarm up to a whole minute.
- **A recurring alarm** (`CronCreate` with `recurring`, a `/loop`) holds no longer than `wakeMinutes` from the last reply of a turn that no alarm began (`Wake.loopSince`), however many turns the loop has made since.
- **`ScheduleWakeup` set anew in every turn** is not recurring, so each one is measured from its own turn: a session that sets the next one every time holds the chain for as long as it does. Accepted: such a session is at work on something, and each step is within `wakeMinutes`.
- **The alarm passed and no turn began**: two minutes later (`WAKE_GRACE_MS`) the session is an ordinary quiet one, counted from its last reply, so by then its quiet minutes are usually over and the task is skipped at once.
- **A message from the chat** goes to the sleeping session at once, as to any session at rest; it does not wait for the alarm.
- `quietTooLong` does not look at alarms: the task is done.
