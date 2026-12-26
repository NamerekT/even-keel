# Chain: a restart mid-move and what a handoff leaves

A move is a touch of a session that goes on: an answer, a resume, a handoff. Which moves there are and when each is made is in [`exceptions.md`](exceptions.md); here is how one cut short by a restart is seen through and what a handoff keeps. The words are those of [`docs/chain.md`](../chain.md#words-of-the-area).

## A service restart in the middle of a move (BTN-164)

While the dispatcher resumes or replaces the session of a running task, `CurrentTask` holds `starting` and the kind of move (`move`: `answer`, `resume`, `relay`, `restart`, `message`, `checkpoint`, `review`, `returned`, `unblocked`, `unskipped` — the `Move` type of `src/chain/model.ts`), and for an answer or a new session with the user's message its text and the question it answers (`reply`, `ask`). After a `message` move the new session keeps the user's message in `message` for the chat's handoff view until the next move (BTN-1281, `docs/sessions/chat.md`). A landing's message is no move: it waits in its own record ([exception 13](exceptions.md)). Neither is a task on its way to another machine: its mark is `CurrentTask.leaving` ([`docs/machines/pins.md`](../machines/pins.md#a-session-on-the-wrong-machine-btn-2513)).

Loading the state keeps these marks for a task with a session; a cut first launch is dropped and pauses the chain with `chain.interrupted`. The chain's next step sees the move through (`Handovers.recover`) before the limit and the checkpoint:

- no session of the task read yet — it waits;
- the task already has another session — the chain takes it and logs the move;
- the old session works, replied after the move began or waits on another question — the move went through (an answer or a resume is logged);
- otherwise the move is made again: the answer or the feedback delivered once more (`review` keeps its text in `reply`), "New session" and the handoff of a returned task repeated with the same reason and blockers, the limit step redone, a checkpoint left to its mark, which is still the last line.

Within one process the step never sees these marks: moves and steps run one after another. The marks are transient, like `answering`, so they did not change `SCHEMA_VERSION`.

## What a handoff leaves

- **A snapshot.** Every handoff (a limit, "New session", a checkpoint, a returned, unblocked or unskipped task) writes `<state>/handoffs/<new session>.json` (`src/chain/snapshots.ts`): the whole prompt, the note's path and its text as read just before the launch, the reason in the launch log's words and the previous session. The note file is overwritten by the next handoff and goes with the worktree; its text read for the snapshot is also kept in `handoff_notes` as the previous session's note, beside the notes given to `handoff_write` (BTN-1046). Tally loads the snapshots into `handoffs` (`docs/tally.md`). A failed save is a warning in the log; the handoff goes on.
- **Past a session that never answered** (BTN-650: no `lastReplyAt` and no text or tool line — a bad key, no credit, a refusal at the start). `Handovers.handOver` remembers by task the session each handoff started and the answered session it carried on from (`HandoffSession` with its transcript path, in its own account's folder). A handoff from the failed session takes the steps, the last message, the note and the main transcript from the remembered one, and adds a line per failed session after it with its last API error and its transcript (`answered`, `failedOf` in `src/chain/relay.ts`, `PromptTexts.failed`); several failed ones in a row add up. The folder, the branch, the stop and the reason stay the failed session's. The memory does not outlive a restart: then the handoff carries the failed session alone ([unverified](../unverified/sessions.md#a-handoff-past-a-failed-session-btn-650)).
