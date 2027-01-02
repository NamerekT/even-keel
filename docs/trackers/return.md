# The way back to the built-in tracker (BTN-1294)

A project copied out of the built-in tracker ([`copy.md`](copy.md)) comes back by the import ([`import.md`](import.md)): the same window, routes, stages, check and switch. This file holds only what differs. The code is `src/builtin/import-return.ts` and `src/builtin/former-names.ts`.

There is one rule for any number of rounds: the correspondence of the project's last copy (`tracker_export_tasks`) says which task of the tracker is which old one here.

## Which tasks go where

`returnFacts` reads the last copy, and `returningSource` shows the import the source as the built-in tracker is to have it, so `runImport`, the check and the last pass know nothing of the numbers.

- **A task the copy made** comes under the number it had here. Its row is updated, never made again.
- **A task filed there since** gets the next free number, in the order of its number there. The number is written to `tracker_import_tasks` before the task (stage `pending`), so a repeat after a stop gives the same one.
- **A task the copy did not take** (closed before it) is not touched.
- **A task gone from the tracker**, deleted or moved elsewhere: the import's run, and the last pass again, closes the old one as Canceled with the journal line "Deleted in <tracker>." (`cancelGone`). One closed here already keeps its status and gets the line. The plan counts them (`back.gone`).
- **A copy of an earlier round** still lying in the same place is passed over, and a link to it goes to the newest copy of the same task (`relinked`); a change log entry that names it takes that task's number here.
- **A copy whose old task was deleted here** is passed over too.

Without a finished copy to that very place and tracker, old tasks cannot be matched, and the plan is refused with `import.hadBuiltin`. The tasks an unfinished ordinary import has written are not old ones: that import goes on as it began.

## What a returned task takes

- **Fields** as they stand in the tracker. A field the tracker has no place for, by the losses of the copy's plan, keeps the value it had here: priority, estimate, milestone, component, labels, a parent, links of a kind the copy could not carry.
- **Milestones** (BTN-2842). The copy gives a task only its milestone's name, so the milestones of the tracker may be empty. An empty date or description there leaves the one here, and `planned` (an open milestone of GitHub) does not undo `active`, `completed` or `canceled`; a filled field is taken from there, so a milestone closed there closes here. The check counts such a milestone as matched.
- **The status** stays the old one while the copy stands where the copy put it: "In Review" that became "In Progress" there is still in review. For a copy put into the tracker's default status that means open and not under way.
- **The journal** without what the copy wrote there: an entry with the head of `journalEntry` (`copiedEntry`) is the project's own and is here already. The "Moved to" note goes at the switch.
- **Files** the task has here by name and size are marked `here` and not taken again.
- **Changes** later than the end of the copy only.
- **Links** taken off there go here too (`unlinkTask`), only between returned tasks and only of a kind the copy carried.

What the task was before is kept in `tracker_import_tasks.base`, so a repeat and the check count only what came.

## The key

The project gets its old key back (`tracker_exports.source_key`). When another project or feed has it by now, the plan and the start are refused with `import.keyTaken`; `keepKey: true` in `builtin/import/plan` and `builtin/import/start` keeps the tracker's key. The key an import began with is `tracker_imports.return_key`; the switch checks it again, since a project may take it meanwhile.

The switch then renames the saved order, the skips and the tasks' runs from the tracker's keys to the new ones, in two passes, as the numbers of both may overlap.

## The plan

`ImportPlan.back` (`ImportBack`): `key`, `returned`, `fresh`, `stay`, `gone` (the ids) and `numbers` — each new task's id there and here. Absent on an ordinary import. The window: [`docs/web/transfers.md`](../web/transfers.md).

## Former names

A number written in a text — a description, a comment, a commit, a branch — is not rewritten. It becomes the task's second name: the switch writes every task's id in the tracker to `builtin_former_names` (step 102), pointing at the task's row, so it holds over any number of rounds. `FormerNames.find` looks there and in the last copy, and answers with the task's key now, wherever the project is.

- **A live key always wins**: a former name is asked only for an id that no project's tracker gives.
- **Where it works:** `task_read`, `task_update` and `task_comment` by `key` ([`tasks-server.md`](tasks-server.md#former-names)); the card and its files (`src/tracker/control.ts`), so an old address opens the task; the links the page makes of keys in texts (`EvenKeelState.formerPrefixes`); the search; Tally ([`cost.md`](../tally/cost.md#a-project-moved-to-another-tracker-btn-1076-srctask-movests)).
- **Where it does not:** the links and the parent in the arguments of the tasks server take only keys of now.
- `task_id` has no foreign key: the name of a task deleted here still says that its copy is an old one.

## Another copy to the same place

The copy never updates old copies: it makes new tasks beside them. The plan counts those that were still there when the project came back (`ExportPlan.earlier`, `copiesLeft`), and the window asks the person to close them. The copy itself is as always, by the tasks' new correspondence.

The whole way over two rounds is a scenario of `src/e2e/builtin.test.ts`; the parts are in `src/builtin/import-return.test.ts`.
