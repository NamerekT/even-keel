# Huly

The adapter `src/huly/` through `@hcengineering/api-client`. Its source gives the tasks server's editor (`editor.ts`, BTN-779; [`tasks-server.md`](tasks-server.md#on-huly)). What Huly does for each capability of the contract — the card, comments, `create`, milestones — is in [`layer.md`](layer.md); its import in [`import.md`](import.md#huly).

## The client, loaded and installed on demand

The `@hcengineering/*` packages are loaded on the first connection, never on import (`connectHuly`, `withClient` in `profile.ts`, Tally's `connect`): a service without a Huly profile never loads the client. `src/huly/lazy.test.ts` holds this in a fresh process.

The npm package does not carry the client either (BTN-666): it is ~19.5 MB in ~3,200 files, a third of the install.

- **Where it is looked for.** Every load goes through `hulyClient.require` (`src/huly/client.ts`): first the code's own resolution — a clone has the packages in `devDependencies` — then `state/huly-client/` of the data folder, taken only when every package of `HULY_CLIENT` is there at its pinned version. An update of Even Keel that pins new versions installs anew.
- **The install.** When neither has them, the service writes a `package.json` of `HULY_CLIENT` into that folder and runs `npm install --omit=dev` there (`installDependencies` in `src/packages/npm.ts`); the call that found nothing throws `huly.clientInstalling`. The install starts at the service's start and on every change of the profiles when a Huly profile exists (`installForProfiles`), otherwise on the first load — the check of a new profile then answers `huly.clientInstalling` and is pressed again in a minute.
- **On the page.** While it runs or after it failed (`huly.clientFailed` with npm's error) the state carries the notice in `hulyClient`, and `/status` shows a "Huly client" tile with Retry (`huly/install`; off while installing). A failed install is not retried by itself.
- The chain needs nothing of its own for the wait: a Huly connection that throws is a tracker `down`, and the next poll connects again. Tally's worker thread only looks for the client (`install: false`) and leaves the install to the service.
- `src/dependencies.test.ts` keeps `@hcengineering/*` out of `dependencies` and `HULY_CLIENT` equal to their `devDependencies`, pinned exactly.

## Tiptap is overridden (BTN-698)

`@hcengineering/text` asks for Tiptap `^2`, which has no fix for GHSA-cp6q-959q-f8rh, so `HULY_CLIENT_OVERRIDES` pins every `@tiptap/*` package under it at a 3.x release. The same map is the `overrides` of Even Keel's `package.json` and of the data folder's, and a data folder counts as installed only with the Tiptap packages at that version too.

On Tiptap 3, `@hcengineering/text`'s HTML conversion (`htmlToJSON`, `jsonToHTML`, the `html` format of `fetchMarkup`/`uploadMarkup`) throws in Node. Even Keel uses only the `markdown` format, which goes through `text-core` and `text-markdown` and never reaches Tiptap. A new `@hcengineering/*` version is checked against this: `src/dependencies.test.ts` fails when its `@tiptap/*` list has a package the override lacks, and `src/huly/client.test.ts` runs the real Markdown round trip. Drop the override once Huly moves to Tiptap 3.

`domutils` is pinned in the same map and checked the same way: 3.x has no fix for GHSA-qx47-vpjg-465w, and Huly's `text-html` still takes `htmlparser2` 9, which asks for `^3`. The converters use only its `Parser`, never `domutils`. Drop the pin once Huly takes `htmlparser2` 11 or later.

## Projects and keys

The project key is the Huly project identifier, unless the optional `huly` names another (BTN-172): then the key is only Even Keel's (`BTNR` with `huly: BTN`), the task ids are Huly's (`BTN-300`), and `connectHuly` looks the space up by the named identifier (`spaceOf`). The wizard picks the Huly project and offers its identifier as the key; a second project on it may keep that key (BTN-271, the page tells them apart by `projectLabel`) or take its own.

## Threads under comments (BTN-897)

A reply in a comment's thread is a `chunter:class:ThreadMessage` attached to the comment, not to the issue, so a query of the issue's `ChatMessage`s misses it. `card`, `file` and `commentsAfter` read the replies with `attachedTo` in the comments' ids (`repliesTo` in `source.ts`):

- The card nests them under their comment in `TaskComment.replies`; the page's card shows them under it, and `task_read` prints each as `#### ↳ reply: …`.
- `commentsAfter` gives the later comments, the replies in the question's own thread and those in the later comments' threads in one list by time (`answersAfter`), so an answer typed in the question's thread reaches the session.
- `file` finds a reply's attachments too.

A `findAll` of `ChatMessage` or `ThreadMessage` with any `projection` answers no documents (BTN-1019, checked live; a projected `Milestone` query is fine), so these are always read whole: with `{ _id: 1 }` there `file` found only the issue's own attachments.
