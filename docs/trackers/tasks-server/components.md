# The tasks server: components and attachments (BTN-895)

A subtopic of [`../tasks-server.md`](../tasks-server.md).

**`component`** of `tasks_create` and `task_update` is the task's one component by name (`null` clears it), on an editor with `components: true`:

- Huly — the project's components;
- Jira — the issue's components replaced by the one;
- the built-in tracker — the project's ([`builtin.md`](../builtin.md#components-btn-1288));
- elsewhere it is refused with "name the area with a label".

What a session reads of them and how it makes one (`newComponent`, BTN-2514): [`builtin.md`](../builtin.md#components-btn-1288).

**"Sessions must choose a component"** (`componentRequired`, BTN-2615; off by default). On, and a tracker of the project names at least one component, the schema of `tasks_create` requires `component` of every task and takes `null`, "none fits": the model sees a required field before the call, where the reminder after it went unheeded.

- A tracker without components, with an empty list or whose vocabulary did not read asks for nothing. The vocabulary is read apart from the other fields, so a failure never takes `component` out of the tools.
- One schema serves all the project's trackers: `component: null` for one that keeps no components is taken silently. On an address without a project, any project with the setting on requires the field.
- A call without the field is not refused (the whole batch would be sent again, BTN-2514): the answer ends with `no component: …`. An explicit `null` leaves that task out of the line.
- A session gets the schema with its tools, so a change reaches the next session.

The chain's read gives the component back as `TrackerTask.component` (BTN-1273, for "Lanes by component", `docs/machines.md`): Huly's by its label (the issue's `component` and its `tracker:class:Component`), Jira's first of `components`, the built-in tracker's by its name; absent — none.

**`attach`** of `tasks_create`, `task_update` and `task_comment` is a list of paths of files of the session's working folder, read by the service and sent through the editor's optional `files` (`TaskFiles`: `attach`, `comment`):

- the built-in tracker — `builtinTaskFiles`, only with its files store;
- Huly — storage upload, an `attachment:class:Attachment` on the issue or on the comment's `ChatMessage`;
- Jira — issue attachments; a comment with files is uploaded to the issue and ends with `Attached: a, b`;
- GitLab — project uploads, their Markdown appended to the description or the comment;
- Forgejo — assets of the issue, or of the comment after it is posted;
- Linear — `fileUpload` signs a storage URL, the bytes go by `PUT` with its headers and never the key, then `attachmentCreate` per file, or the asset links in the comment;
- GitHub has no upload API and refuses it.

`tools/list` shows the two fields only where a tracker of the address's project has them (`TasksTools.fields` in `calls.ts`); a hand session without a project gets both.

**The path guard** (`readUploads`, `src/taskmcp/files.ts`):

- the folder is the live chain session's `cwd` of the address's task, else the project's repository (`folderOf` in `src/service/account-packages.ts`); with neither, nothing is attached;
- a path is relative to it or absolute, resolved with `realpath`, so `..`, a symbolic link or a junction past the folder is refused;
- `.env` and `.env.*` (but `.env.example`) and anything under `.git` are refused inside it too;
- at most 10 files a call (`UPLOADS_PER_CALL`), each no larger than the `attachmentLimit` setting; the built-in tracker also has a ceiling per task ([`builtin.md`](../builtin.md#the-ceiling-of-a-task)), asked through the editor's `files.check`.

Everything is read and checked before the first write. A refusal by either limit names the size and the limit and ends with `ATTACH_REFUSED` (`src/tracker/attach-refusal.ts`): nothing was written, do not retry with the same file, send the call without it or with a small picture (BTN-2205).
