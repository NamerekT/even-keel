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
closed"); an id not known (or older than a day — the newest 200 are kept) is `notify.actionUnknown`. Each channel draws
the buttons its own way (Web Push: [below](#browser-and-phone-web-push)).

A message carries the page's `path` a tap opens, not an address: a question opens `/p/<project>#<task>` (its chat), a
task `/p/<project>?task=<task>`, a project `/p/<project>`, a limit or a sign-in `/accounts`, the rest `/`
(`eventPath`, `src/notify/texts.ts`). A channel outside the browser would join it to the page's address.

## Where it is kept

- the settings — the config (`notifications`, the projects' `notify`);
- `service_state` (`docs/storage/database.md`): `notify.secrets` (a channel's id to its secrets in its kind's shape: a
  bot's token, a webhook's address — in the clear, as the tracker profiles' are), `notify.held`, `notify.actions`. The
  Web Push channel's secrets are `{ vapid: { publicKey, privateKey }, devices: [{ id, subscription, browser, system, at }] }`
  (`PushSecret`, `src/notify/webpush/devices.ts`).

No schema step was needed.

## Commands

`notify/events` (`channel`, `events`), `notify/quiet` (`quiet`), `notify/preview` (`preview`),
`notify/channel/rename` (`channel`, `name`), `notify/channel/remove` (`channel`; its secrets and lamp go too),
`notify/channel/test` (`channel`: a test message, the card's lamp from its answer), `notify/act` (`id`, `choice`,
`via`), `notify/project` (`project`, `on`), `notify/push/add` (`subscription` — the browser's
`PushSubscription.toJSON()`, `agent` — its user agent), `notify/push/remove` (`device`). The query `notify/push/key`
answers `{ channel, key }` and makes the Web Push channel on its first call.

There is no general command that adds a channel: each kind adds its own (Web Push through `notify/push/key`).

## Kinds of channel

Two registries, a kind in each per channel's task:

- the server's `channelKinds` (`src/notify/kinds.ts`, built with the language and the hook that drops gone devices):
  a `ChannelKind` sends one message and throws a `NoticeError` that says why it was not delivered. A channel of a kind
  this version does not know is kept, sends nothing and its lamp says so (`notify.unknownKind`). The page gets the known
  kinds in `state.notify.kinds`.
- the page's `CHANNEL_VIEWS` (`web/src/pages/notifyKinds.tsx`): the kind's tile in the "New channel" dialog, its icon
  (`channelIcon`, a bell by default), its own form, its own part of the card (`Card`, in place of the address) and
  `single` — one channel of the kind at most, its tile gone once it is there. The dialog shows the tiles of the kinds
  the server knows; with none it says which kinds are coming.

## Browser and phone (Web Push)

BTN-2033. One channel of kind `webpush` (`src/notify/webpush/`), made by the first `notify/push/key`: the service
makes its VAPID key pair then (P-256, `crypto.ts`) and keeps it in the channel's secrets. Each browser turns itself on
from its own page; the channel sends to every device it holds.

- **Sending** (`kind.ts`): a payload `{ title, body, path, urgent, buttons, act }`, encrypted as RFC 8291 `aes128gcm`
  and signed with a VAPID JWT (`sub` — the repository's address), TTL a day, `Urgency: high` for "You are needed". A
  device the push service answers 404 or 410 is dropped. None reached — `notify.pushNoDevices` or `notify.pushFailed`.
- **Buttons**: Chrome shows two at most, so an action of two choices gets their buttons (the `action` is the choice's
  id, `act` its id and channel), one of three and more a single "Open the chat" (`open`, no `act`). iOS shows none —
  a tap only. There is no text answer from a push.
- **The service worker** `web/public/sw.js` (served at `/sw.js`, scope `/`, `no-cache`): `push` shows the notification
  (`requireInteraction` when urgent); a choice's button posts `/api/notify/act` with the page's cookie and opens the
  page only when refused; a tap or "Open the chat" focuses a window of the page and navigates it to `path`, or opens one.
- **The page** (`web/src/pages/webPush.ts`, `NotifyPush.tsx`): `pushSupportOf` says whether this browser can —
  `insecure` (not HTTPS and not localhost), `iosBrowser` (an iPhone or iPad tab: only the Home Screen app gets pushes),
  `unsupported`, `blocked` (refused in the browser). "Turn on here" asks the permission first (Safari grants it only
  straight from the press), subscribes with the channel's key (a subscription of another key is replaced) and sends
  `notify/push/add`. This browser is known by its device id — `base64url(sha256(endpoint))` cut to 22, computed alike
  on both sides (`deviceIdOf`, `browserDeviceId`).
- **The card**: "N devices" opens "Devices" (this browser with "Turn off here", the rest with "Remove", an iPhone as
  the Home Screen app without buttons), then this browser's line: "on here" with the green lamp, "off here" with "Turn
  on here", or the reason it cannot with the way out in a tip. The health word shows only when it is not "working".
  `dev:fake` puts its own browser in (`setPushBrowser`): `?push=off|insecure|iosBrowser|blocked|unsupported`.

## The page

Settings → **Notifications**: "Channels" (cards like the home page's project cards, "Check", ⋯ with Rename and
Remove, "+ Channel" in the block's head, an empty state with the button), "What and where" (the event × channel table,
the "All channel events" row with a switch per column, `mixed` when part of the column is off; the arrow column marks
an event with an action, explained in the legend) and "Quiet" (quiet hours with the zone and its local time, the
"need" switch, the preview). A project's settings have a **Notifications** tab with one switch, "Send", over the
page banners' kinds.

The former Settings → Notices group is **Page banners** (`docs/web/config.md`). `dev:fake` shows three channels, one
of each lamp state, the first of them "Browser and phone" with three devices; `?notify=empty` shows none
(`docs/web/fake-states.md`).
