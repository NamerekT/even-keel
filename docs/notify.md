# Notifications

Even Keel's events are seen only on its page. Notifications carry the ones that need a person to outside channels:
the browser and the phone (Web Push), Telegram, ntfy, Discord, a webhook. BTN-123 built the layer they all share — the
events, the settings, quiet hours and the actions a notification may offer; each kind of channel comes with a task of
its own and adds itself to the registries below.

The code is in `src/notify/`; the service's wiring is `src/service/notify.ts` (`wireNotify`); the page is
`web/src/pages/Notify*.tsx` with `notify.css`.

## The events

The source is the event log (`EventLog.add`, `docs/web/event-log.md`): the notifier listens to it and `classify`
(`src/notify/classify.ts`) turns an entry into a notification or into nothing. The kinds and their groups are
`NOTIFY_EVENTS` in `src/notify/model.ts`, a row of the page's table each, in its order.

| Kind | Group | Entry of the event log | Action |
| --- | --- | --- | --- |
| `ask` | need | `eventLog.ask`; the question is the session's `ask` | answer by an option |
| `chainHeld` | need | `eventLog.chainHeld`, the cause in its text | — |
| `limitSwitch` | need | `eventLog.limit` while another account can take over (below) | switch to it (`AccountControl.switchTo`) |
| `limitWait` | need | `eventLog.limit` with no such account | — |
| `red` | important | `eventLog.red` | — |
| `fixRed` | important | `eventLog.red` whose commit is the `end.commit` of the project's last finished fix in `fixes` | — |
| `signInEnds` | important | `eventLog.signInEnds`: an account's `loginExpiresAt` is within 3 days (`src/event-log/watch.ts`) | — |
| `queueEmpty` | info | `eventLog.chainEnded`, written by `endLane` (`src/chain/step.ts`) instead of "chain stopped" for that end | — |
| `update` | info | `eventLog.update`: `updates.available` names a release | — |

"Another account can take over" is an account of the same agent, not the active one, with no `switchProblem` and
`exhaustedReset(limits) === null`. The limit reset that burns (BTN-981) adds its row with that task.

A new channel gets the groups "need" and "important" (`DEFAULT_CHANNEL_EVENTS`).

## Settings

- `notifications` (global, `json`): `NotifySettings` — the channels without their secrets (`id` a GUID, `kind`, `name`,
  `address` the card shows, `events` the channel's column), `quiet` and `preview` (`full`, `event`, `none`: what the
  notification says on a lock screen). Checked by `notifySettingsOf` (`src/notify/settings.ts`).
- `notify` (project, boolean, `true` by default): `false` — none of the project's events is sent. What goes where is
  always the shared table; a project has no table of its own.

Every change of the group applies at once, with no draft and no save bar, as the page banners do. The full list of
keys is `docs/settings/inventory.md`.

## Quiet hours

`quiet` is `{ on, from, to, zone, urgent }`, `HH:MM` both ends, `to` before `from` runs past midnight, the same time on
both ends is no quiet hours. The zone is an IANA name kept with the hours: quiet hours are about the person, not a
device. `zone: null` — quiet hours are off; the page always writes its browser's zone, and the server's own zone is
never used (it is often UTC). A zone the server does not know is `notify.zone`.

In the quiet hours an event is held (`notify.held`) and comes in one digest within a minute of their end;
`urgent: true` lets the "need" group through at once.

## Glue

The same event again — the same kind, project and task or commit (`NotifyEvent.key`) — is not sent a second time
within 30 minutes (`GLUE_MS`) and is in a digest once. There is no setting for it.

## Actions

A notification may offer an action: answer a question by an option, switch the account. `NotifyActions`
(`src/notify/actions.ts`) issues each a short id the channel sends back with the choice (`notify/act`); it is done once,
on behalf of the person and without the page, after a check that it still holds. Each one, done or too late, is an
`eventLog.notifyAction` entry. A question answered elsewhere answers `notify.actionClosed` ("the question is already
closed"); an id not known (or older than a day — the newest 200 are kept) is `notify.actionUnknown`. The buttons in the
channels themselves come with the channels' tasks.

## Where it is kept

- the settings — the config (`notifications`, the projects' `notify`);
- `service_state` (`docs/storage/database.md`): `notify.secrets` (a channel's id to its secrets in its kind's shape: a
  bot's token, a webhook's address — in the clear, as the tracker profiles' are), `notify.held`, `notify.actions`.

No schema step was needed.

## Commands

`notify/events` (`channel`, `events`), `notify/quiet` (`quiet`), `notify/preview` (`preview`),
`notify/channel/rename` (`channel`, `name`), `notify/channel/remove` (`channel`; its secrets and lamp go too),
`notify/channel/test` (`channel`: a test message, the card's lamp from its answer), `notify/act` (`id`, `choice`,
`via`), `notify/project` (`project`, `on`).

There is no command that adds a channel: adding needs a kind, and the kinds come with the channels' tasks.

## Kinds of channel

Two registries, both empty until a channel's task fills them:

- the server's `CHANNEL_KINDS` (`src/notify/kinds.ts`): a `ChannelKind` sends one message and throws a `NoticeError`
  that says why it was not delivered. A channel of a kind this version does not know is kept, sends nothing and its
  lamp says so (`notify.unknownKind`). The page gets the known kinds in `state.notify.kinds`.
- the page's `CHANNEL_VIEWS` (`web/src/pages/notifyKinds.tsx`): the kind's tile in the "New channel" dialog, its icon
  (`channelIcon`, a bell by default) and its own form. The dialog shows the tiles of the kinds the server knows; with
  none it says which kinds are coming.

## The page

Settings → **Notifications**: "Channels" (cards like the home page's project cards, "Check", ⋯ with Rename and
Remove, "+ Channel" in the block's head, an empty state with the button), "What and where" (the event × channel table,
the "All channel events" row with a switch per column, `mixed` when part of the column is off; the arrow column marks
an event with an action, explained in the legend) and "Quiet" (quiet hours with the zone and its local time, the
"need" switch, the preview). A project's settings have a **Notifications** tab with one switch, "Send", over the
page banners' kinds.

The former Settings → Notices group is **Page banners** (`docs/web/config.md`). `dev:fake` shows three channels, one
of each lamp state; `?notify=empty` shows none (`docs/web/fake-states.md`).
