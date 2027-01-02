# Page: milestones, components and labels in the project settings

The "Project tasks" tab of a project's main tracker window (Tracker tab → "Task sources" → the main tracker's "Configure", `docs/web/project-settings.md`): the milestone order of any tracker, and on the built-in tracker the milestone table and the Components and Labels tabs. Routes and rules of the built-in lists are in `docs/trackers/builtin.md`.

## Milestone order

BTN-792, `MilestoneOrder.tsx`, the drag in `web/src/ui/useDragList.ts` (shared with the queue). A block under the milestone rules on the "Project tasks" tab, in either filter mode.

- It lists `ProjectOrder.milestones`, the live milestones the service sends with the chain: those of the chain's tasks, the project's own waiting blockers and the backlog, from the main tracker and the feeds (`TaskLists.milestones`, `milestoneSequence` in `src/chain/milestone-sequence.ts`).
- A milestone closed in the tracker stays in the list while open tasks carry it: `TaskMilestone` has no closed flag.
- The head says "auto" while the project has no `milestoneOrder` and offers "Back to automatic" once it has one; a milestone the saved list lacks carries "new".
- A drag or the arrow keys on a handle send the whole visible list at once (`project/milestone-order`, `{project, order}`; an empty order unsets the key), outside the window's draft and save bar, so every "new" mark clears; the row stays where it was dropped until the next state.
- The setting is read only in the project form, like `notices`.
- `order.later` and `order.against` carry the fix `milestoneOrder`: "Open the milestone order" opens the project's settings on the Tracker tab and the main tracker's window on this tab (the `sourceScope` tab in `settingsStore.ts`, read by `SourceDialog`'s `initialTab`).

## The built-in tracker's milestones

BTN-1287, `MilestoneTable.tsx`, `MilestoneDialogs.tsx`, `milestoneTable.css`, texts `t.milestones`. On a project of the built-in tracker the order block is this table instead: **every** milestone of the project, from `builtin/milestones`, not only the live ones.

### The table

- The head keeps "auto" / "Back to automatic", puts the order's explanation under a "?" and "+ New milestone" at its right.
- The open milestones (planned, active) come in the chain's order (`milestoneSequence` over their names and target dates and `milestoneOrder`) and are dragged as above. Each row is a button with columns — handle, place, name (with "new" while no task has it), "Open", "Target", "Status" and a pencil — never facts joined by "·". The target's tip gives the full date and "in N days".
- The closed ones (completed, canceled) are folded under "Closed milestones · N", not dragged, with "Tasks" and "Closed" for their columns; the closing date's tip names the target it had.
- On a phone the place, the pencil and the status word go (a dot alone, the canceled one a ring, the legend under a "?" in the column's head), and a tap opens the editor.

### The editor

- A dialog (a sheet from the bottom on a phone) with the name, the status as four equal buttons, the target date, the read-only closing date with its "?", the Markdown description and the facts "Open", "Closed", "Created".
- A new milestone cannot start completed or canceled and has neither facts nor deletion.
- Closing one with open tasks shows a warning band with their keys as tags, and its primary button reads "Close milestone".
- "Delete milestone" at the foot's left is off, with a tip, while the milestone has closed tasks; otherwise it asks where the open tasks go — "To another milestone" with a pick or "No milestone" — with the consequences (it leaves the milestone order and the chain rules) under a "?".
- Refusals are the dialog's band.

## Components

BTN-1288, `ComponentList.tsx`, `ComponentDialogs.tsx`, `componentList.css`, texts `t.components`. A tab after "Project tasks" in the window of a project on the built-in tracker, and only there.

- One card, its "?" saying what a component is and that the chain does not read it, "+ New component" at its head's right.
- At the top the switch "Sessions may create components" (`sessionComponents`, BTN-2514), drafted like the labels' one.
- Under it "Sessions must choose a component" (`componentRequired`, BTN-2615, `ComponentRequiredSwitch`), once the project has a component or the switch is on. Huly and Jira have no Components tab: there the switch is at the foot of the card of "Project tasks" under "Components", shown when the tracker named a component (as "Lanes by component" is) or it is on.
- A [table](../design/table.md), by name at first: the name, the description's first line cut with "…", "Open" and "Total" ("—" for none); the whole row opens the editor. "new" marks a component a session made until a person saves it, an amber "no description" one without it. With none yet, a line says so, and that sessions make them while the switch is on. On a phone each row is the name with the two counts; the description is left out, the marks and the machines stay under the name.
- The editor (a narrow dialog, a sheet on a phone) has the name and the Markdown description, the "?" of its heading saying that sessions pick by the first line; an existing component also its "Open", "Closed" and "Created" facts and "Delete component" at the foot's left. A session's component says which task it was made for and is saved as it is, which clears "new".
- Deleting asks with "Open" and "Closed" and, when it has tasks, "To another component" with a pick of the rest, or "No component"; the "?" says that closed tasks move too and the journal keeps the old name.
- Refusals (a taken name, a task the chain holds or a live session has) are the dialog's band.

## Labels

BTN-2279, `LabelList.tsx`, `LabelDialogs.tsx`, `labelRules.ts`, the look of `componentList.css`, texts `t.labels`. The last tab of the window of a project on the built-in tracker, and only there.

- At the top the switch "Sessions may create labels" (`sessionLabels`): a drafted setting, saved and put back with the window. Everything under it lands at once, as on the Components tab.
- A [table](../design/table.md): Even Keel's own labels first in the order of names, with the tag "built-in" and nothing to press. The meaning stands whole, on as many lines as it takes, since the label is read for it. An amber "no meaning" stands in its place where there is none, and "new" marks a label a session made until a person saves it. On a phone each row is the name with the two counts, the meaning under them.
- The editor has the name and the meaning (Enter saves from both), and for an existing label "Open", "Closed", "Delete" and "Merge…". A session's label is saved as it is, which clears "new". The focus goes to the field to fill; with both filled it goes to none, so a phone's keyboard stays down.
- "Delete" says how many tasks lose the label, "Merge…" which label its tasks get; nothing is picked at first, as a merge cannot be taken back. A band warns where the chain takes other tasks after it (`labelRule`, `mergeEffect`): the rules name the label deleted, the rule moves to the label that stays, or the merged tasks come under that label's rule.
- **The card.** The labels field lists each label with its meaning under it and searches both. A name the project has no label of opens the same editor with the name filled in; "Create and add" makes the label and puts it on the task in one write.

## Rows that outlive their tab

BTN-1499, `useKeptRows` in `keptRows.ts`.

- The last answer of `builtin/components`, `builtin/labels/list` and `builtin/milestones` per project is kept for the page's life: a tab mounts on it and asks again behind, an edit asks anew, and no answer started before it overwrites the newer one.
- The window asks for the components and the labels as it opens (`useEarlyRows`, off the page's loader), and the project page's own read of the milestones (`useProjectMilestones`) fills the table's, so even the first switch to either finds its rows.
- When it does not, the window's glide follows: for `FOLLOW_MS` (2 s) after a switch, a change of the content glides too — mid-glide toward the new height from where the frame is, after it from the height it ended at — so "Reading the components…" grows to the table rather than cutting it off and jumping (`useHeightGlide`). While it glides the frame carries `data-gliding` and the body hides its scrollbar, the gutter kept (`addPackage.css`).
- In `dev:fake` `?delay=1000` makes the answers late enough to see it.
