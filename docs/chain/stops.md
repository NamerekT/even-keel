# Chain: action blocks (BTN-980)

An action block stands between the tasks of a chain and starts no agent. There are two, both made by a person on the page, both one-off: "Stop the chain", and "Stop the chain until" a day and a time, when it starts again by itself. They live only in Even Keel: no tracker knows of them, they have no key, and repeats or a schedule are not there on purpose. The code is `src/chain/stops.ts` (`ChainStops`), kept per project in `ChainState.stops` (`chain_lists`, list `stops`).

A stop never touches a session (invariant 1): it is only a limit on what the chain takes next, and the chain stops at it as after the person's Stop with no task running.

## Where a stop stands

- **The anchor.** A stop keeps `before`, the task right below it, or `null` for the end of its `milestone`. There is no index to go stale: the chain's order may be rebuilt on every read of the tracker.
- **A task that left.** When the anchor task is closed or goes back to the backlog, the stop goes over to the next task still there of the same milestone, else to the end of the milestone (`reanchored`, called from `setTasks`).
- **The milestone is over.** A stop at the end of a milestone none of whose tasks is left stands at the top: the chain has come to it.
- **Two at one border.** The end of one milestone goes before a stop at the top of the next one, whichever was put first (`ranked`); the page shows them in that order.
- **Refused:** a task not in the chain, a place above a running task (`chain.stopAboveRunning`), a time already over (`chain.stopPast`), a stop gone meanwhile (`chain.stopGone`).
- **New ids** of a project's tasks move the anchors along (`Dispatcher.rename`).

## What the chain does

- **Nothing below is taken.** `LanePlacement.nextOf` cuts the order at the first stop, for every lane, even when only waiting tasks are left above it and a lane is free. The fix of a red main and feedback on a pull request are work under way and are still taken.
- **Reaching it.** The chain is at the stop once its last lane finds nothing above it (`reach`): while another lane works, the free one just ends. The chain stops and writes `eventLog.chainAtStop`, the notification "The chain reached a stop" (`docs/notify.md`). A plain stop is gone at once; a timed one stays with `reached` and the page shows it yellow with a countdown.
- **The time comes.** The dispatcher's regular check (`due`) removes a reached stop whose time is over and starts the chain. The stop is in the state database, so it holds over a restart, and a time that passed while the service was down starts the chain after it.
- **Reached after its time**, a timed stop is passed without stopping and without a notification (`passDue`).
- **Start** takes the chain past the stop it stands at, and past the next ones too while nothing can be taken above them (`passOnStart`).
- **A new time** of the stop the chain stands at moves the start; made plain, it waits for Start. **Removed** there, the chain stays stopped.

## The commands

`chain/stop/add` (`before`, `milestone`, `until`), `chain/stop/move`, `chain/stop/time` (`until`, `null` for a plain one), `chain/stop/remove`. A drop of a task across a stop sends `chain/order` with `stops`, the anchors that changed with it: the order and the stops are taken together or not at all (`Dispatcher.reorder`).

How it looks and is put on the page is in [`../web/project-page/stops.md`](../web/project-page/stops.md). The scenarios are `src/e2e/stops.test.ts`.
