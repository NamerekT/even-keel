# A task pinned to machines

Which machines may take a task: named by a person or by its component, as machines, as systems, or both. The words (lane, pool) are in the index's table, [`docs/machines.md`](../machines.md); the pool itself is in [`pool.md`](pool.md).

BTN-1623: a person names the machines one task may run on — a check that needs a bench on one computer, say. BTN-2512: the choice may name a system ("any Windows"), and a component of the built-in tracker may have one for all its tasks. The automatic match of a machine's inventory (tools, video card, memory) against a project's needs is BTN-1000; it can lie on the same check later.

## The choice

`MachineChoice` (`src/machine/choice.ts`, shared with the page) is a list of strings: a machine's id, or a system as `os:windows`, `os:linux`, `os:macos`. A machine fits when any entry fits it (`fits`); an empty list fits every machine. Another kind of requirement can be one more prefix beside `os:`.

- **A system is matched at every step**, not turned into machines when picked, so a Windows machine joined later fits by itself. The hub knows a machine's system from its kind (`src/machine/about.ts`, `hubSystems`); one whose system is not known fits only by its id.
- **The levels** (`placeOf`): the task's own choice, else its component's, else any machine of the pool. `taskPlace` (`src/service/task-place.ts`; on the page `web/src/machineChoice.ts`) reads both for a task.
- **The task's own**: `TaskRun.machines` (`src/sessions/runs.ts`), next to its provider, model and effort; `task_runs.machines`, step 78 (`docs/storage.md`). Absent (`null` in the database) — no choice, the component decides; `[]` — the task's own "any", over the component. A run of before BTN-2512 kept `null` for "any", so it reads as no choice, which was the same thing then. It is the hub's own state, never a tracker label or status (invariant 2). A run that names only machines, `[]` too, is still a run (`taskRunOf`).
- **The component's**: `builtin_components.machines`, step 107, `null` — any. It reaches a task as `componentMachines` with every read of the built-in tracker, so a save of the component, a task's move to another component and a component's deletion with a move all take effect with the tracker's refresh right after them. It is Even Keel's own too: no import or copy to another tracker carries it, and the change history does not tell of it. Components of Huly and Jira have none.

## The chain

- **Who may be picked.** `projectMachines` (`src/machine/pins.ts`, BTN-2424): every machine of the project's list, turned on or off, not revoked, and the own one while none is turned on, since the tasks run there then. The state carries them as `projectMachines`; `pools` (`pinnable`) stays those that take tasks. The card marks one turned off "turned off"; one revoked or taken out stays in the run, "not in the pool".
- **A machine off the choice** cannot run the task (`ChainMachines.runs`, `src/machine/chain-machines.ts`), the same path as a machine that `lacks` the account ("The project's account on a machine", `pool.md`): its lane stays free and takes the next task, a lane of a machine that fits takes the pinned one, and what depends on it waits for it.
- **A started task does not move by a change of the choice**, only when its session gives it back ([below](#a-session-on-the-wrong-machine-btn-2513)). The machine holding the task (`machine_tasks`) keeps counting as one that fits once the task launched there, whatever the task or its component says later: it goes over by "Reassign" ("A machine gone", `landings.md`), by hand. One that only holds it, its launch refused or still waiting, does not, and the task leaves it (BTN-2120).
- **No machine of the choice free or online**: the task waits, and the chain goes on with the others; once only such tasks are left, the project waits at the head of the queue and a machine that fits, back or new, takes the task.

The chain's tests are `src/chain/pinned.test.ts` and `src/machine/chain-machines.test.ts`, end to end `src/e2e/elsewhere.test.ts` and `src/e2e/builtin.test.ts` (a component on a system no machine has).

## A session on the wrong machine (BTN-2513)

A session that finds its task cannot be done or checked on its machine ends the turn with the last line `CHANGE MACHINE: <system or machine> — <why>`, and the hub sends the task there (`MachineChange`, `src/chain/machine-change.ts`; [exception 18](../chain/exceptions.md) of invariant 1).

- **The prompt** (`withMachine`, `placeAround` in `src/service/task-place.ts`): the session's machine, the project's others that take tasks now, and the rule — check before the first edit, leave the folder untouched, end with the line. Nothing is said with one machine, or in a project without git, where nothing tells an untouched folder; such a project's mark is not acted on either.
- **The mark** is read from every agent's transcript (`changeMachineOf`, `src/sessions/marks.ts`), through Markdown around it and without a reason too. The name is a machine's name or id, or a system (`entryNamed`, `src/taskmcp/run-machines.ts`). For the page and the event log it is no question.
- **The move**, one step after another, each safe to repeat:
  1. `CurrentTask.leaving` and a `changeMachine` entry of the launch log, which is no launch; the task's event log says from where, to where and why;
  2. the task's own machines (`TaskRun.machines`) become what the line asks, over the component's. A person's choice that has it is narrowed: "Windows or the server" becomes Windows (`narrowed`);
  3. the session, the folder and the branch go by the cleanup of after Done, never by force, so work that came meanwhile stays (`Cleanups.vacate`);
  4. the lane lets the task go. With a free place on a machine that fits, the lane goes there with it, so with `width` 1 the task keeps its turn; otherwise it waits like any pinned task ("The waits") and the lane takes the next one.
- **A restart or a lost link midway**: `leaving` is seen through from where it stopped. A cleanup that fails for another reason pauses the chain with `chain.machineNotLeft`, and "Resume" tries again.
- **It stays**, the session left as with a question, with the reason in `CurrentTask.stays`:

| Code | When |
| --- | --- |
| `chain.staysWork` | the folder has commits beyond `main`, or uncommitted or untracked files |
| `chain.staysChosen` | a person picked machines for the task, and none of them is what the line asks |
| `chain.staysHere` | the line names the machine or the system the session is on |
| `chain.staysUnknown` | it names no machine or system of the project, or nothing |
| `chain.staysMoved` | such a line moved the task before (the `changeMachine` entry): two machines could send it round for ever |
| `chain.staysUnchecked` | git could not tell whether the folder is untouched |

  A later turn asks anew. A person who then picks machines on the card that leave this one out has answered it: the task goes by that choice, a second time too, unless its folder has work. The row shows the chip "wants another machine" (`StaysChip`, `web/src/pages/PinWaitChip.tsx`), its tip the reason and its press the card.

The tests are `src/chain/machine-change.test.ts`, `src/sessions/change-machine.test.ts` and "CHANGE MACHINE" in `src/e2e/elsewhere-pool.test.ts`.

## The waits

`pinWaits` (`src/machine/pins.ts`) gives the state's `pinWaits` by project and task (`PinWait`, `src/state.ts`):

| Value | When | On the row |
| --- | --- | --- |
| `busy` | every machine of the choice online runs the project or is full | the tag's tip; the tag looks like any other, being only a queue |
| `offline` | none of them is on the link, or the holder is away | the tag's tip, the tag dimmed |
| `off` | none is turned on, one at least is still in the project (`ChainMachines.listed`) | the tag's tip, the tag dimmed |
| `none` | the choice names a system, and no machine of the project fits it | the chip "no Windows machine" |
| `gone` | all named are revoked or taken out | the chip |
| `elsewhere` | a machine off the task's own choice holds the task; never told of a component's choice, since nobody has to act on it | the chip |

`busy` and `offline` are counted by the machines turned on. The chain row names the machines once, in the pinned machines' tag (`MachineTag`, `web/src/ui/`; BTN-1807), a system as "any Windows" with the system's sign (on a phone several choices are their signs alone); the tip names the component the choice is from. The chip next to it (`PinWaitChip`, `web/src/pages/`) is a button that opens the task's card, where the choice is changed. The phone's line (`BlockTail`) shows the same. A pinned task not yet running shows its choice as the row's tag (`pinnedMachines`, `web/src/lanes.ts`), as a running task shows its machine, and an inherited one only until its first session; the machine's page counts it only on its machines (`placedOn`).

## Setting it

- **On the card** (`docs/web/project-page/task-card.md`, "Machines") and **in the component's window** (`docs/trackers/builtin.md`, "Components"), one picker for both: `MachinePicker` (`web/src/pages/`). Both have a button for every system, one no machine of the project has too: a task may be set on a system before such a machine joins, and waits for it (BTN-2694). All three systems picked are "any" (BTN-2610, `anyForAll`, `web/src/machineChoice.ts`): a press leaves `[]`, the machines named beside them gone, and a choice saved with all three is shown so. It is the page's rule: a run set through the tasks server is kept as sent.
- **A session** through the tasks server: `run.machines` of `tasks_create` and `task_update` (`docs/trackers/tasks-server.md`, "Run"). A session that files tasks is told the project's machines with their systems, `machines: Workstation (Windows), home-server (Linux)`, machines of one system too, since a task may need a check on another (BTN-2608; `machinesLine`, `src/taskmcp/run-machines.ts`): a chain session in its prompt after the labels, a session by hand at the end of `tasks_list`. The rule of when to set a system without being asked is in the skill `tasks:task`.

**A choice no machine of the project fits** (BTN-2608, `src/taskmcp/placement.ts`), the task's own or its component's; a machine turned off or out of the link is in the project and counts, and an unknown pool says nothing.

- **A new task without a status** takes one before the chain (the tracker's `UnStarted` status the chain does not take: the backlog) instead of the default, and the answer says so, with the system. A named status stays, with a warning, as does the default where there is no such status or where the system of some machine is not known. A person moves the task on once there is a machine: nothing does it by itself.
- **`task_update`** moves no status: it warns when the run changes the task's machines, and when another component brings its own to a task with none.
- **A title that names a system** (`Windows` with the capital, `Linux`, `macOS`; descriptions are not read) on a new task with no machines of its own or its component's, in a project with a machine of another system, ends the answer of `tasks_create` with one line: the task may go to any machine, and how to set the system.

## `dev:fake`

- `?chain=pins` — three machines turned on and a mini turned off; ABC-6 pinned to the laptop, free, ABC-7 to the laptop, busy, ABC-8 to the desktop, off the link, ABC-9 to a revoked machine, ABC-11 to the mini. `/p/ABC?chain=pins&task=ABC-11` opens the card with the pick.
- `?chain=systems` and its variants — choices by system and by component (`docs/web/fake-states/machines-header.md`, "The chain over machines").
