# The built-in tracker

A project's tasks come from a tracker. The built-in one needs nothing; any other needs a **tracker profile**, the account Even Keel signs in with ([Connecting a tracker](tracker-connect.md)). On top of that, a package gives the sessions tools to read and write tasks themselves.

## No account: the built-in tracker

Even Keel has a tracker of its own, kept in its state database: no account, no token, nothing to connect.

It is the first choice of the tracker in the setup and in **Add project**, and the one picked when you have no tracker profile; you give the project only its key (`APP` for `APP-12`). **Status** and **Settings** → **Trackers and CI** always show it.

A built-in project's **Tracker** → **Configure** holds:

- **Chain rules** with only the labels: the built-in tracker's statuses are fixed, so only which labels the chain takes or skips can be changed ([Chain rules](chain.md#chain-rules));
- **Project tasks**, where the milestones you name are created on save;
- **Components**;
- **Labels**.

A project with another tracker's tasks moves to the built-in one through the import ([Moving from a real tracker](#moving-from-a-real-tracker)), not by switching the tracker field.

For sessions to file and edit its tasks themselves — record decisions, split a task, link a blocker — a project needs the package `tasks@even-keel`, on from the start in a project you add ([With the plugin](tracker-connect.md#with-the-plugin)).

### Milestones

Under **Project tasks** the **Milestone order** block lists every milestone of the project, closed ones folded at the bottom. **+ New milestone** and a row's pencil open its editor: name, status (Planned, Active, Completed, Canceled), target date, description.

- The status is for you: the chain still follows its milestone rules and the tasks' statuses, and closing a milestone with open tasks only warns.
- A rename follows into the project's chain rules and milestone order.
- A milestone with done tasks cannot be deleted — cancel it. Deleting any other moves its open tasks to another milestone or to none, and drops it from the rules and the order.

### Components

**Components** sort a project's tasks by area, at most one a task: create, rename and delete them there, and pick a task's one in its card under **Milestone** (typing a new name there creates it). Deleting a component moves its tasks, closed ones too, to another component or to none. 
Sessions see each component with the first line of its description and pick a task's one by it, so say there what belongs to the component. One without it is marked **no description**; a session may write the missing one.

**Sessions may create components** at the top is on by default: a session that finds no fitting component, for a part of the project more tasks will come to, makes one with a description; it is marked **new** until you save it. Turned off, sessions take only the components of the list.

**Sessions must choose a component** under it is off by default. Turned on, a session that creates a task names its component or says that none fits, so fewer tasks are left without one. Tasks you create yourself are not affected. A Huly or Jira project with components has the same switch in **Tracker** → **Configure** → **Project tasks**.

**Machines.** A component can say where its tasks run: open it and pick **Windows**, **Linux** or **macOS**, or tick [machines](hub-projects.md#a-task-only-on-some-machines) by name. All three systems are there even before the project has a machine of each; picking all three is **any**. Its open tasks then run there without setting each one; before you save, the window says how many of them follow and how many keep a choice of their own. A task already started stays where it is.

A session that files a task for a system none of the project's machines has, by the task's own choice or its component's, puts it in **Backlog** and says so. Move it on yourself once such a machine is there; it does not leave Backlog by itself.

The chain does not look at components otherwise, except for **Lanes by component** on a project that runs several tasks at once: a task then waits while another task of the same component runs, so tasks at once seldom edit the same files. A task without a component runs beside any.

### Labels

**Labels** lists the project's labels, each with its **meaning**: one short phrase that says when to put it. Every session reads the meanings as it starts and picks a label for a new task by them, so write them for a reader who does not know the project. A task that no label fits stays without one.

- `Question` and `Bug` are Even Keel's own: they are in every project and cannot be renamed or deleted.
- **+ New label** and a row's pencil open the editor. A new name typed into a task's card opens it too, since a label needs a meaning.
- A label marked **no meaning** came from an earlier version or from another tracker: give it one, or sessions see only its name.
- **Merge…** turns one label into another on every task, closed ones too. It cannot be undone.
- A rename or a merge follows into the project's chain rules. A window warns before a deletion or a merge that changes which tasks the chain takes: with the label of **Don't take** gone, the chain takes the tasks it kept for you.

**Sessions may create labels** at the top is on by default: a session that finds no fitting label may make one together with its meaning; it is marked **new** until you save it. Turned off, a session takes only the labels of the list.

### Estimates

The card's **Estimate** has a pencil: type minutes or hours ("20", "1h 20m", "1.5h"), Enter saves, an empty field clears it.

A task with subtasks shows a second row: **Estimate with subtasks** and **Time with subtasks** add up the task and every subtask under it, at any depth, closed ones included. The time turns amber past one and a half of that summed estimate, so a parent is never "over" just because its subtasks did the work.

### Attachments and edits

A screenshot or any file becomes the task's attachment when you paste it (Ctrl+V) or drop it into the task's description while you edit it, or pick it with the `+` under it (on a phone it offers Camera, Photos and Files, as the chat does). A picture shows in the text, every file is listed under **Attachments** in the card, and the task's session gets their paths to open.

- The files lie next to the state database, in `state/even-keel/files`, and `npm run storage -- backup` copies them.
- A file over 25 MB is refused; the limit is **Attachment size limit, MB** in **Settings** → **Interface**.

An edit of a task's title or description in its card is saved when you leave the field, close the card or close the tab; only Escape on the title and **Cancel** in the description editor drop it. The browser keeps what you typed until Even Keel has it, so an edit cut off by a closed tab is sent again the next time you open the card, and a note you have not sent waits in its field.

### Change history

The task's journal also records every change of its fields — status, title, description, priority, milestone, estimate, run, labels, parent, links and subtasks — with who made it: you, an agent with its model, or Even Keel itself (a status the chain moved).

One author's changes within five minutes make one entry, a table of each field's old and new value; a description change folds out its difference.

The journal shows the newest entries first, the field for your note right under its heading; **N more** at the bottom shows the older ones. The filter over the journal shows **All**, only **Comments** or only **Changes**. Tasks created before your Even Keel version kept the journal have no history of their earlier changes.

A session reads the history only when it asks for it, so it costs no context otherwise.

## Moving to a real tracker

To take a built-in project to a real tracker, open its **Settings** → **Tracker** and press **Move to another tracker**.

1. **Pick** the tracker profile and the project in it (and a key where the tracker needs one). The window counts what will move (tasks, comments, attachments, links, milestones, labels), shows which status each of your statuses becomes there, and lists what will not move: labels and milestones the tracker lacks (create them there and press **Check again**), priority or estimates it cannot hold, links to closed tasks. A label the tracker has without a description gets its meaning there; Jira's labels have no descriptions.
2. **Choose what goes with the tasks.** Both choices hold for the whole copy:
   - **Move the closed tasks too** takes every task, done and canceled ones as well, so the decisions and links behind finished work move with it. Trackers do not accept back-dated tasks: a closed task is created and closed on the day of the copy, and its journal starts with the dates it was created and closed in Even Keel. Everyone subscribed to the project gets a notification for each such task, and on GitHub its limits on creating issues stretch a long move over hours.
   - **Change history as one comment** gives each task one more comment, a table of when, who, which field and its old and new value. Without it the history stays behind: no tracker accepts past changes through its API.
3. **Move** copies the tasks with their statuses, parents, links, attachments and journal; without the first switch, closed ones stay in Even Keel.
4. **Compare.** When the copy ends, Even Keel counts both sides again — only what the tracker keeps — and shows them side by side; a row that did not match is red and names the tasks short of it. **Repeat** brings over what is missing (a task deleted there is created again); **Switch without them** switches as it is.
5. **Switch to <tracker>**, once every task is copied, moves the project: the chain takes its tasks from there in the same order, and the old tasks stay in Even Keel marked "Moved to <key>". The switch waits until the chain no longer works on the project: stop or pause it, and let a task it holds finish.

![The window "Move to another tracker" after the copy: the GitHub profile and repository, the bar "Moved 8 of 8", the note that all tasks are in GitHub, the Check table with tasks, comments, attachments, links, milestones and labels here and in GitHub, every row matched, and the Switch to GitHub button](images/tracker-move.webp)

The switch keeps a report of the transfer: the plan with what did not move, the count of both sides and what was switched without. It stays as long as the project, under **Transfers** on the project's **Tracker** tab, and the event log's line of the switch opens it.

**Who writes there.** Every comment the copy writes, the summary too, comes from the profile's account and starts with who wrote it and when. A personal token always writes as its owner; for the copy to write as a bot, add a profile on the bot's own token:

- GitHub — a GitHub App;
- Linear — an OAuth application;
- GitLab — a project access token;
- Huly or Forgejo — a separate account;
- Jira — a separate user, which takes a paid seat.

**While it runs.** The copy runs in the service: close the window or the tab and come back to it. While it runs, the project's tasks cannot be edited.

- When the tracker takes no more writes for now (its rate limit), the copy waits the time the tracker names, or a pause that grows while it keeps refusing, and goes on by itself; the window says until when it waits. To GitHub it writes no faster than 60 a minute and 400 an hour, so as not to be refused: a large project takes a while, and once the hour's share is spent the copy waits for the next one, the window saying until when.
- A restart of the service breaks the copy off, and it goes on by itself once the service is back.
- When a request fails for a moment (a timeout, a network cut, a failure on the tracker's side), the copy tries again by itself after a few seconds, then after longer pauses, some seven minutes in all.
- A failure that lasts longer, or a refusal such as a wrong token or an archived repository, stops the copy; **Continue** goes on from where it stopped.

## Moving from a real tracker

To bring a project's tasks into the built-in tracker, open its **Settings** → **Tracker** and press **Move to the built-in tracker**. Huly, GitHub, Linear, Forgejo, GitLab and Jira all give their whole history: GitHub's, Forgejo's and GitLab's issues, not their pull or merge requests; Linear's archived issues too, not those in its trash; of a Jira issue in several versions or components, the earliest version and the first component.

1. **The plan.** The window reads the whole project, closed tasks too, and counts what will move — tasks, comments, attachments, links, milestones, labels, components and changes. It shows which status each of the tracker's statuses becomes, and lists what stays behind: links and parents in other projects, time reports, the change history where the tracker gives none, and the milestone fields it does not keep. Milestones move with their target date, status and description, those without tasks too; Linear's have no status and arrive planned, and a closed one without a closing time (Huly's, GitLab's and Jira's) takes the time its last task closed.

   Keep the window open while it reads: on a big project that takes minutes, and closing the window, or leaving the page, stops the read, so the next opening starts it anew. Once read, the plan is kept for half an hour.
2. **Authors.** Under **Authors** you choose what each author of the tracker's tasks, comments and changes becomes here: the agent, you, or a person under their own name. Each starts as the tracker marks it, and the choice can no longer change once the copy begins. Its **Tasks** column counts the tasks the author created, its **Changes** column their other changes.
3. **Move** copies every task under its own number, with its status, parent, links, attachments, comments with their authors and dates, and the change log. Nothing changes in the tracker, and the chain keeps working with it while the copy runs. The copy runs in the service, as the move the other way: close the window and come back; **Continue** goes on after a stop. When it ends, both sides are counted and shown side by side, in a window laid out as the move the other way ([its picture](#moving-to-a-real-tracker)); **Repeat** brings over what is missing, **Switch without them** switches as it is.
4. **Switch to the built-in tracker** moves the project once the chain no longer works on it, and keeps the transfer's report under **Transfers**. Before the move it brings over the new tasks and those changed in the tracker since the copy (Linear, Forgejo, GitLab and Jira give no reliable time of a change, so there every task is read again) and counts both sides again; the window shows each step with its count, and you may close it meanwhile.

### Coming back after a move

A project that moved from the built-in tracker to Huly, GitHub, Linear, Forgejo, GitLab or Jira comes back the same way, to its old tasks:

- the tasks that left return to their old numbers with everything written there meanwhile, and the project gets its old key;
- the tasks created there get the next free numbers; point at **New** in the plan to see which;
- the tasks that stayed here closed are not touched;
- the copy gives the tracker's milestones no date, description or status, so where a milestone there has no date or description, or is simply planned or open, yours stays; what is filled in there replaces it;
- a task deleted there, or moved elsewhere, becomes Canceled here with a note in its journal.

The numbers of that tracker keep working: a link in a description or a commit, the search and a session asking for a task by its number there all lead to the task here. If another project has the old key by now, give that project another key or press **Keep the key**.

You can move out and back as often as you like. A second move to the same place makes new tasks beside those of the first: the plan says how many lie there, and you close them yourself.
