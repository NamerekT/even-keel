# People and what each may do

Several people may share one hub (BTN-502). This is the server's part (BTN-2299): who the people are, their roles and the one check on every API route. How a person signs in is [`sign-in.md`](sign-in.md).

A hub with one person behaves as before: that person is its owner, and an owner passes every check.

## Owners and roles

- **An owner of the hub** may do everything, in every project, with no role anywhere. There may be several; the last one can be neither removed nor turned into a member (`auth.lastOwner`), and the database's own statement holds that, so two removals at once leave one.
- **A member** has a role in each project they were given one in, and nothing in the others: `viewer`, `participant` or `lead`.
- **The owner key**, `Authorization: Bearer` with it, and this machine by a loopback name act as the first owner (`AccessBook.person`), with no device.

`People` (`src/access/people.ts`) holds the people and the roles in memory and writes each change first, so a check reads no database. A device's token has no rights of its own: it acts with its person's rights of this moment. When they change, or the person is removed, that person's open pages lose their event stream and are checked anew.

## Actions

The code asks for an action, never for a role. A role is a set of actions, one row of `ROLES` in `src/access/rights.ts`: a new role is a new row there (and a value of the `check` on `project_roles.role`, a database step), and no place that checks changes.

| Action | viewer | participant | lead |
| --- | --- | --- | --- |
| `project.view` — read its tasks, sessions, chats, files | yes | yes | yes |
| `project.work` — tasks and their order, start, resume, skip, answers, chats, a session's tab | | yes | yes |
| `project.stop` — stop, "stop after", stop blocks, out of the queue | | | yes |
| `project.deleteTask` — delete a task for good | | | yes |
| `project.settings` — settings, packages, labels, kept secrets | | | yes |
| `hub.use` — the models to pick from, dictation | | yes | yes |

Everything else of the hub is an owner's alone: `hub.projects`, `hub.settings`, `hub.accounts`, `hub.machines`, `hub.trackers`, `hub.updates`, `hub.people`, and these two:

- `hub.everything` — reads across every project that are not cut to a person's own ones: the state, its events, the launch log, most stats. Until BTN-2300 cuts them, a member's page does not open.
- `hub.hooks` — what a session's hooks ask; they come from the hub's own machine, which is an owner.

`self` is a person's own sign-in: their devices, passkeys and invitations, whatever their role. The handlers in `src/access/routes.ts` keep to that person's rows.

What reaches past one project is an owner's even when it sits in a project's settings: a tracker profile to use, a feed to add, an export to another tracker (they take any profile of the hub), the notification channels (each gets every project's events).

## The check

`gate` in `src/server.ts` stands ahead of every `/api/` route for a signed-in visitor; one not signed in gets the 401 as before. `Visitor.rights` comes from the guard (`src/server-guard.ts`).

- **No action declared** — 404, for an owner too, so a new route cannot go live unnoticed.
- **Not allowed** — 403 with `auth.notAllowed` when some role in the project would do, `auth.ownerOnly` when only an owner may. The command never runs.
- **An owner** passes before the body is read or anything is looked up.

### Declaring a route

The table is `src/access/needs.ts`. A POST is a line of `POSTS`: its name after `/api/`, the action, and the body's fields that say what it is about. A GET, or a route with a part of its path or its query to read, is a line of `ROUTES`; a named group of its pattern is the field.

A test goes through every command and query and fails on one without a line (`src/access/needs.test.ts`); another fails on a line whose command is gone. Two rules for a new line:

- **Name every field that leads to a project.** A relation names both tasks, an answer the project and the session.
- **A command that works without its project** (the value every project inherits, a search of all of them) keeps `project` in its line: a request without it then passes for an owner only.

### Which project

`lets` finds the project by the field: `project` is its id, and the rest go through `Places` (`placesOf`, `src/service/places.ts`).

- **A task** — by its key; two projects may share one, and the action must then be allowed in both. A feed's key is its project's; a moved task is found by the key it had.
- **A session** — by the launch log, else by the active chat whose session it is. The transcript of an archived chat's session is therefore refused to a member.
- **A chat, a card asking for a secret or a consent** — by its id.

A project that cannot be told is a refusal: the thing may be anybody's.

## Storage

`people.owner` and `project_roles` (step 105, [`docs/storage/database.md`](../storage/database.md)). A role goes with its person and with its project. Everybody from before the step is an owner.
