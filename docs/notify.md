# Notifications

Even Keel's events are seen only on its page. Notifications carry the ones that need a person to outside channels:
the browser and the phone (Web Push), Telegram, ntfy, Discord, Slack, a webhook. BTN-123 built the layer they all share — the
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
| `ask` | need | `eventLog.ask`; the question is the session's `ask`. Also `eventLog.secret`, a session waiting for a secret ([below](#a-secret-request)), `eventLog.consent`, its browser waiting for a yes ([below](#a-browsers-card)), and `eventLog.waits`, a session that stopped, with `eventLog.skipped`, its task skipped in unattended mode ([below](#a-stopped-session)) | answer by an option; none for a secret, a browser's card, a stop or a skip |
| `push` | need | `eventLog.push`: a session's `PushNotification` call ([below](#a-sessions-push)) | — |
| `chainHeld` | need | `eventLog.chainHeld`, the cause in its text | — |
| `chainAtStop` | need | `eventLog.chainAtStop`: the chain came to a stop block (`docs/chain/stops.md`) | — |
| `limitSwitch` | need | `eventLog.limit` while another account can take over (below) | switch to it (`AccountControl.switchTo`) |
| `limitWait` | need | `eventLog.limit` with no such account | — |
| `red` | important | `eventLog.red` | — |
| `fixRed` | important | `eventLog.red` whose commit is the `end.commit` of the project's last finished fix in `fixes` | — |
| `signInEnds` | important | `eventLog.signInEnds`: a sign-in's `loginExpiresAt` is within 3 days, the hub's or a machine elsewhere's, which the notice names (BTN-2602, `src/event-log/watch.ts`) | — |
| `resetEnds` | important | `eventLog.resetEnds`: a limit reset the person has not pressed ends within `resetDays`, then within a day; one for all the accounts whose resets end in the same minute ([`docs/sessions/resets.md`](sessions/resets.md#reminders-and-the-log)) | — |
| `queueEmpty` | info | `eventLog.chainEnded`, written by `endLane` (`src/chain/step.ts`) instead of "chain stopped" for that end | — |
| `update` | info | `eventLog.update`: `updates.available` names a release | — |
| `report` | info | `eventLog.report`: a project's report of a day or a week came, one for all the projects whose reports came at once; at most the newest of each kind after a time off, and none is told of in the quiet hours, so the digest never holds one ([`docs/reports.md`](reports.md#at-most-two-notifications)). Turning the reports on adds the row to every channel | — |

"Another account can take over" is an account of the same agent, not the active one, with no `switchProblem` and
`exhaustedReset(limits) === null`.

A new channel gets the groups "need" and "important" (`DEFAULT_CHANNEL_EVENTS`). A channel made before an event was
added keeps its column as it was: the new row is off there until the person turns it on.

### A stopped session

BTN-2137. A task's session that ended its turn with text and waits (`eventLog.waits`; when one is written is in
`docs/web/event-log.md`, "A stopped session") is an `ask` too: a question asked in words, on Codex, OpenCode
and Copilot in a project without the tasks server every question. The message's body is how the session's last message begins, a tap opens the task's chat, and there is no button:
the words have no options to press. It has no row of its own on purpose: a new row is off on the channels made before
it, and their people would get nothing. Its glue key holds the stop's time, so two stops are two messages.

BTN-2139. A task unattended mode skipped because its session waits (`eventLog.skipped`) is an `ask` of the same kind,
under its own name: "The task is skipped, its session waits for your answer". At night the quiet hours hold it for the
digest. With an open question card none is sent: the card's `eventLog.ask` went out already.

BTN-2731. A session that stopped on an error (`params.failed` of both entries: lamp `error` or an `apiError`) asks
nothing, so it has names of its own, "The session stopped on an error" and "The task is skipped, its session stopped on
an error"; the kind, the setting, the urgency and the tap stay those of `ask`.

### What a message is titled

The task's number alone (`SHOP-142`): it holds the project's key. Two projects of one key are told apart by what
`projectLabel` puts in brackets, `SHOP-142 (web)`. A project chat is "project: chat", an event with neither is the
project; reports and limit resets have titles of their own. No text of a message glues facts with "·"
(`web/src/design.test.ts` reads `src/notify/`).

### A session's push

BTN-2053. Claude Code's `PushNotification` tool notifies a terminal and, with Remote Control on, a phone; a chain
session has neither, and the CLI answers it "Terminal notification sent. Mobile push not sent (Remote Control
inactive)." Even Keel carries the call to its own channels instead:

- `TranscriptFold` keeps the last call (`pushOf`, `src/sessions/push.ts`): its tool use id, time and `input.message`,
  flattened and cut at a word boundary to 200 characters with "…" (`PUSH_TEXT_LIMIT`, what the tool asks the model
  for). It is the summary's and `SessionView`'s `push`; only Claude has the tool, Codex and Copilot none.
- `watchedOf` holds `push|<session>|<call>` while the call is younger than 10 minutes (`PUSH_FRESH_MS`): one entry a
  call, and a transcript read late (a machine that joins, a restart) repeats no old one. The entry is a warning
  `eventLog.push` with the task and the cut text, placed in the task's chat (`view: 'ask'`), so the page shows it as a
  toast with "The whole message is in the session's chat window" under it.
- A project chat's session (its id in `state.chats`, BTN-2056) has no task: the entry carries the project, the chat's
  id and name and is placed in the chat (`view: 'chat'`); the notification goes under the project with the chat
  (`chat {id, name}`, task null, glue key the chat and the text), and a tap opens `/p/<project>#<chat id>`.
- A channel's message has the session's words as its body under the task's number (the event's name only with the
  "event" preview); a tap opens the chat (`eventPath`). The glue key is the task and the text: the same words again
  within 30 minutes are one message.
- The cut is made once, in the fold, so every channel and the log get the short text; the whole one is in the chat.
- The session's own tool result still says the phone was not reached: a hook cannot rewrite a built-in tool's result.
  So the mailbox hook sends the tool's name on `PostToolUse` (`tool` in `POST /api/sessions/<id>/mail`), and after a
  `PushNotification` the answer's `context` holds `PUSH_DELIVERED_NOTE` (`pushNoteOf`, BTN-2059): Even Keel delivers
  the notification, "Mobile push not sent" concerns Remote Control only, do not send it again.

## Settings

- `notifications` (global, `json`): `NotifySettings` — the channels without their secrets (`id` a GUID, `kind`, `name`,
  `address` the card shows, `events` the channel's column), `quiet` and `preview` (`full`, `event`, `none`: what the
  notification says on a lock screen), `resetDays` (1–30, 3 by default: how many days before its end a limit reset is
  told of and turns blue on the page). Checked by `notifySettingsOf` (`src/notify/settings.ts`).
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
the buttons its own way (Web Push: [below](#browser-and-phone-web-push), Telegram: [below](#telegram)). An answer
goes to the session the way the page chat's does (`answerSession`, `from: 'page'`), so it is not a new way to touch a
session (`docs/chain/exceptions.md`). `issue` gives the channel `{ id, choices, text }` — `text` when the answer may be
words of its own (`answerText`: the text as it is, no option; the log keeps its first line, cut to 120).

A message carries the page's `path` a tap opens, not an address: a question opens `/p/<project>#<task>` (its chat), a
task `/p/<project>?task=<task>`, a project `/p/<project>`, a limit or a sign-in `/accounts`, the rest `/`
(`eventPath`, `src/notify/texts.ts`). A channel outside the browser would join it to the page's address.

A project chat's question (BTN-2056) is its own event log entry, `eventLog.chatAsk`: the service gives the event log
the active chats (`ProjectChats.refs`), and an asking session whose task is a known chat is that chat's question, not
a task's. It opens `/p/<project>#<chat id>`: the project page opens the Chats panel with that chat's window, the
hash staying the chat's (BTN-2071), an archived chat too; a chat the service no longer knows leaves the list open. The title names the chat by its
title (`chatTitleOf`) or "Chat", never by its `chat-…` id. It has no action (`action: null`), so no answer buttons — a tap
opens it, Telegram gives "Open the page": a chat is answered through `chats/send`, not `answerSession`.

### A secret request

A session waiting for a secret (BTN-2075, [secret requests](sessions/secrets.md)) is the event log's `eventLog.secret`,
written by `watchedOf` for each open request: the secret's name and the task, or the project, chat and its title. In
the channels it is an `ask` event with no action (`classify`), its glue key the chat or task with the secret's name; a
tap opens that chat. The message says that a secret is waited for and, at the "full" preview, names it (several,
comma-separated). It never carries a value: that is given on the page alone, never through a channel. Its notification closes by the request itself, not by the session's `ask` ([A closed event on the
phone](#a-closed-event-on-the-phone)): a session in a `secret_request` call is not asking.

### A browser's card

What a session's browser waits for a yes to (BTN-2209, [consent](browser/consent.md)) is `eventLog.consent`, an `ask`
event with no action: the yes is given on the page, where the card says what it is for. The message says only that the
browser waits for a permission, at the "full" preview too. It is glued and closed as a secret request is, but by the card's id (`consentKey`, `src/notify/holds.ts`):
two presses of one button are two events.

## Where it is kept

- the settings — the config (`notifications`, the projects' `notify`);
- `service_state` (`docs/storage/database.md`): `notify.secrets` (a channel's id to its secrets in its kind's shape: a
  bot's token, a webhook's address — in the clear, as the tracker profiles' are), `notify.held`, `notify.actions`. The
  Web Push channel's secrets are `{ vapid: { publicKey, privateKey }, devices: [{ id, subscription, browser, system, at }] }`
  (`PushSecret`, `src/notify/webpush/devices.ts`); a Telegram channel's are `{ token, bot, chat }` (`TelegramSecret`);
  an ntfy channel's `{ server, topic, token }` (`token` `''` — none), a Discord, Slack or webhook channel's `{ url }`
  (`src/notify/oneway/fields.ts`);
- `service_state`'s `notify.telegram` (`TelegramStore`): the next update's id per channel, the bot's messages with
  buttons (the newest 100) and the "Answer in text" prompts waiting (the newest 20);
- `service_state`'s `notify.pushed` (`PushedRecord[]`, `src/notify/closing.ts`): the Web Push and ntfy notifications
  to close once their event is ([A closed event on the phone](#a-closed-event-on-the-phone)).

No schema step was needed.

## Commands

`notify/events` (`channel`, `events`), `notify/quiet` (`quiet`), `notify/preview` (`preview`),
`notify/channel/rename` (`channel`, `name`), `notify/channel/remove` (`channel`; its secrets and lamp go too),
`notify/channel/test` (`channel`: a test message, the card's lamp from its answer), `notify/act` (`id`, `choice`,
`via`), `notify/project` (`project`, `on`), `notify/push/add` (`subscription` — the browser's
`PushSubscription.toJSON()`, `agent` — its user agent), `notify/push/remove` (`device`), `notify/push/dismissed`
(`tag`, `endpoint` — the service worker's, BTN-2157). The query `notify/push/key`
answers `{ channel, key }` and makes the Web Push channel on its first call. `notify/telegram/start` (`token`),
`notify/telegram/connect`, `notify/telegram/cancel` — the steps of connecting a bot ([Telegram](#telegram)).
`notify/oneway/add` (`kind` — `ntfy`, `discord`, `slack` or `webhook`; `server`, `topic`, `token` for ntfy, `url` for
the rest) sends a test message and makes the channel only once it went through
([ntfy, Discord, Slack and the webhook](#ntfy-discord-slack-and-the-webhook)).

There is no general command that adds a channel: each kind adds its own (Web Push through `notify/push/key`, Telegram
through `notify/telegram/connect`, the one-way kinds through `notify/oneway/add`).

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

- **Sending** (`kind.ts`): a payload `{ title, body, path, urgent, buttons, act, tag, at, silent }`, encrypted as
  RFC 8291 `aes128gcm` and signed with a VAPID JWT (`sub` — the repository's address), TTL a day, `Urgency: high` for
  "You are needed". An event's push has its tag (`eventTag`) as `Topic` too, and `at` is the event's time (a digest's
  and a test's — the sending's). A device the push service answers 404 or 410 is dropped. None reached —
  `notify.pushNoDevices` or `notify.pushFailed`.
- **Buttons**: Chrome shows two at most, so an action of two choices gets their buttons (the `action` is the choice's
  id, `act` its id and channel), one of three and more a single "Open the chat" (`open`, no `act`). iOS shows none —
  a tap only. There is no text answer from a push.
- **The service worker** `web/public/sw.js` (served at `/sw.js`, scope `/`, `no-cache`): `push` shows the notification
  (`requireInteraction` when urgent and not silent, `timestamp` from `at`, `tag` with `renotify` unless silent); a choice's button posts `/api/notify/act` with the page's cookie and opens the
  page only when refused; a tap or "Open the chat" focuses a window of the page and navigates it to `path`, or opens one.
- **The page in front** (BTN-2157): a window of the page focused and visible, the push shows nothing — the page's own
  toast tells the event, and a replacement only closes the notification of its tag. Chrome asks a push to show
  something only while no tab of the site is in front. The other devices and channels get theirs as usual.
- **Swiped away or tapped** (BTN-2157): `notificationclose` and `notificationclick` post `notify/push/dismissed`
  (`tag`, the subscription's `endpoint`); the hub keeps the device on the event's record (`PushedRecord.dismissed`),
  and the replacement goes to the channel's other devices only — none left, nothing is sent. A replacement or a
  digest posts nothing. A notification that went into Windows' notification centre unanswered gives no event: it gets
  the replacement.
- **The shade** (BTN-2157, `useShadeClear` in `webPush.ts`): while the page is visible, at each state and when it comes
  back in sight, it closes through `registration.getNotifications()` the notifications of the events closed
  (`state.notify.closed`: the tags the notifier closed within the day, kept in memory, so none after a hub restart) and
  every replacement (`data.closed`). iOS Safari's support of it is not known
  ([unverified](unverified/notify.md#no-push-while-the-page-is-in-front-a-swiped-notification-stays-gone-btn-2157)).
- **The page** (`web/src/pages/webPush.ts`, `NotifyPush.tsx`): `pushSupportOf` says whether this browser can —
  `insecure` (not HTTPS and not localhost), `iosBrowser` (an iPhone or iPad tab: only the Home Screen app gets pushes),
  `unsupported`, `blocked` (refused in the browser). Turning it on asks the permission first (Safari grants it only
  straight from the press), subscribes with the channel's key (a subscription of another key is replaced) and sends
  `notify/push/add`. This browser is known by its device id — `base64url(sha256(endpoint))` cut to 22, computed alike
  on both sides (`deviceIdOf`, `browserDeviceId`).
- **The card**: "N devices" opens "Devices" (this browser with "Turn off here", the rest with "Remove", an iPhone as
  the Home Screen app without buttons), then this browser's line: "This browser" with a switch (BTN-2058) that turns it
  on and off without a confirmation and stays inactive while a request runs, or the reason it cannot with the way out
  in a tip. The health word shows only when it is not "working".
  `dev:fake` puts its own browser in (`setPushBrowser`): `?push=off|insecure|iosBrowser|blocked|unsupported|app`.
- **The desktop app** (BTN-2363) is a device too, with no push service: its endpoint is `app:<uuid>`, and its pushes go
  over the page's event stream ([`desktop.md`](desktop.md#notifications)).

## Telegram

BTN-2034. Channels of kind `telegram` (`src/notify/telegram/`, `TelegramChannels`): a bot of the person's own each,
talking to one chat. The hub needs no outside address: each bot is long-polled (`getUpdates`, a 50 s timeout,
`poller.ts`; a failure waits 2 s, doubling to 5 min, and turns the card's lamp red through `Notifier.mark` until a poll
answers again). The next update's id is kept per channel, so an update is handled once over a restart.

- **Connecting** (the dialog's three steps, `NotifyTelegram.tsx`): `notify/telegram/start` checks the token's shape and
  `getMe` (`notify.telegramToken`; a bot already connected — `notify.telegramTaken`) and polls the bot for
  `/start <code>`, the link `t.me/<bot>?start=<code>` the page shows (`state.notify.telegram`, `TelegramPendingView`).
  The chat that sends it is the channel's chat; the bot answers it with a test button, and its press shows "the button
  works". `notify/telegram/connect` makes the channel (`notify.telegramNoChat` before "Start"); `notify/telegram/cancel`
  or the dialog closed drops the bot being connected. Nothing of it outlives a restart.
- **Only its chat**: a message or a press from any other chat is left unanswered, and `/start` again does nothing.
- **A message** (`format.ts`, `postOf`): the title in bold, the text cut to fit 4096 characters with the link "in full
  on the page", a question's options numbered in the text and only their numbers on the buttons (five in a row); a
  single choice (the account switch) has its own button. A question gets "Answer in text"; a message with a path gets
  the page's button ("Open the chat on the page" for a question). The page's address is the first `https://` origin
  of the access settings, or the first one; none — no link and no button; a `400` on the message (an address Telegram
  does not take as a link) sends it again without them.
- **Buttons** carry only short ids, `callback_data` being 64 bytes at most: `a:<action>:<choice>`, `t:<action>`, `k`
  (the test). A press does the action through `NotifyActions.perform`, shows the outcome in a toast and edits the
  message: its text, the outcome in italics, no buttons; a switch done says "✓ Switched to <account>". A press of an
  action already gone says why where that is known (`NotifyActions.ending`: "Answered", "Switched to X", "Limit
  reset"), else a closed question — "the question is already closed", a switch — "No longer current", an id not known —
  "this button is out of date".
- **Answer in text**: the bot sends a prompt with `ForceReply` (the field's placeholder — the task, cut to 64); the next
  text message — a reply to the prompt or to the question, or no reply at all — goes to the session as it is
  (`answerText`), and the bot answers "Sent to <task>".
- **Closed elsewhere**: each time the state is built anew, right after the notifier's `review`, and once at the start,
  `review()` edits the message of an event that closed to why, in the words a Web Push gets
  ([A closed event on the phone](#a-closed-event-on-the-phone)): a question by the notifier's `askClosing`, an action
  gone by `ending`. Telegram keeps updates for 24 hours: presses made while the hub was down longer are lost, and their
  messages are closed so — "No longer current", the reason not kept over a restart.
- `dev:fake`: `?telegram=start|linked|pressed` opens the dialog's steps at "waiting for Start", the chat known, the
  button pressed.

## ntfy, Discord, Slack and the webhook

BTN-2035. Four kinds that only send (`src/notify/oneway/`): one POST per message, no buttons, no answers. A message
comes with a link to its place on the page ("Open on the page", "Open the chat on the page" for a question); the page's
address is the same as Telegram's (`pageOrigin`), none known — no link. Each POST has 15 s; a refusal is
`notify.hookFailed` with the HTTP status and the channel's own words (ntfy's `error`, Discord's `message`, Slack's plain
text, an HTML page dropped), or the network error's code — never the address, which holds the secret. The card's
"Check" and its lamp are the shared ones ([Settings](#settings)).

- **Adding** (`addOneway`, `kind.ts`; the dialog is `web/src/pages/NotifyOneway.tsx`): the fields are checked, a test
  message is sent, and only then are the channel and its secret kept; a refusal stays in the dialog and makes nothing.
  The new card's lamp is green from that test. Names: "ntfy", "Discord", "Slack", "Webhook" ("Вебхук").
- **ntfy**: the server (`https://ntfy.sh` when empty; a path under it is kept for a server behind a prefix), the topic
  (ntfy's rule: 1–64 of `A-Z a-z 0-9 - _`; the form offers a random `even-keel-…`) and an optional access token, sent
  as `Bearer`. The JSON goes to the server's root: `{ topic, title, message, priority, click }`, priority 4 for "You are
  needed", 3 otherwise, `click` the page's link; an event's message has its tag as `X-Sequence-ID`. The card shows
  `host/path/topic`. Works with a page without HTTPS.
- **Discord**: a channel webhook's address (`https://discord.com/api/webhooks/…`, also `discordapp.com`, `canary.`,
  `ptb.`). Sent with `?wait=true`, so the answer is the message, and its author — the webhook's name — is the card's
  address. One embed: the title, the text with the link as `[label](url)`, red for "You are needed";
  `allowed_mentions: { parse: [] }`, so an `@everyone` in a session's text pings nobody.
- **Slack**: an Incoming Webhook's address (`https://hooks.slack.com/…` or `hooks.slack-gov.com`), works on the free
  plan. `{ text }` in mrkdwn: the title in bold, the text (`&`, `<`, `>` escaped), the link as `<url|label>`; unfurls
  off. The card shows no address: the whole of it is the secret. A Slack app with buttons is left to the community.
- **The webhook**: any `http://` or `https://` address; a Slack or Discord address is refused (`notify.hookIsKind`):
  they take only their own shape and would refuse ours. The card shows the host. The body (`WebhookPayload`,
  `format.ts`):

  ```json
  {
    "event": "ask",
    "group": "need",
    "project": { "id": "6b1f…", "name": "Demo" },
    "task": "DEMO-12",
    "chat": null,
    "title": "DEMO-12",
    "text": "A session waits for your answer: Which database should the cache use?",
    "url": "https://even-keel.example.com/p/6b1f…#DEMO-12",
    "path": "/p/6b1f…#DEMO-12",
    "urgent": true,
    "at": "2026-12-08T09:30:00.000Z"
  }
  ```

  `event` is a kind of [the events](#the-events), `digest` (what quiet hours held) or `test`; `group` is `need`,
  `important`, `info`, or `null` for `digest` and `test`; `project` and `task` are `null` when the event has none;
  `url` is `null` without a page address. A project chat's question has `task` `null` and `chat`
  `{ "id": "chat-…", "name": "…" }` (`name` `null` while the chat has no title); `chat` is `null` otherwise. The
  preview setting governs `title` and `text` only: the other fields are
  always sent, so an automation can tell the events apart with the preview at its shortest.

## A closed event on the phone

BTN-2060. A push may reach a phone late (Chrome's battery saving on Android, the push service); a question answered
meanwhile must not hang there as fresh. Discord, Slack and the webhook are left alone: there a message is a chat's
history, not a notification waiting.

- **The tag**: an event's message carries `stamp` (its key and time, `NotifyMessage`); its tag is the key's SHA-256 in
  base64url cut to 32 (`eventTag`, `src/notify/closing.ts`) — what RFC 8030's `Topic` takes, and within ntfy's
  sequence id. Web Push uses it as the notification's `tag` and the `Topic`: the same event again replaces the
  notification shown, and a push not delivered yet is replaced by the next of its topic. ntfy gets it as
  `X-Sequence-ID`, so a repeat updates the message. The system shows the event's time (`timestamp`), so a late push
  says how old it is.
- **What is kept**: a kind with `close` (`ChannelKind`; Web Push and ntfy only) gets a `PushedRecord` per channel and
  event it took, for the events that close — a question (`ask`, a project chat's too, with no action; a secret
  request's has the secret's name in `ask.secret`, BTN-2156), the account
  switch it offered, and a state (BTN-2074, `hold`, `Hold` in `src/notify/holds.ts`): the chain held (its project), a
  limit with no other account (its project and the account active when it was sent), a red main and its fix (the
  project), a sign-in ending (the account's folder key, the machine elsewhere it is on, and the end told), a stopped session (its project, id and the
  stop's time, BTN-2137), a skipped task whose session waits (the same and the task, BTN-2139), limit resets
  about to end (the accounts and the end told, BTN-981). A question's record goes after a day
  (`ACTION_TTL_MS`, the push's TTL); a switch's stays until it closes, at the latest when its action goes after a day;
  a state's stays until it ends. The newest 200 are kept, a removed channel's go with it.
- **When it is closed** (`Notifier.review`, each time the state is built anew, before Telegram's; `closingOf`). First
  `NotifyActions.settle` withdraws each switch the state made moot (`switchClosing`), so a late press does nothing and
  its notifications say why; then each record whose event closed gets its word (`Closing`, `closingText` in
  `src/notify/texts.ts` — the one source for Web Push and Telegram). Each record closes once.

  | The event | How it ended | Words (en / ru) |
  | --- | --- | --- |
  | A question of a task or a chat | the session is in the state but no longer waits on that ask (answered on the page, by a button, in the tracker, by Remote Control, or it asked another question — that one is a new push) | Answered / Отвечено |
  | the same | the session the state showed since the hub started is gone, and a chat continued from that chat is active (`ChatRef.previous`) | Continued in a new chat / Продолжен в новом чате |
  | the same | a chat seen active since the start is no longer among the active ones | Chat archived / Чат в архиве |
  | the same | the session is gone otherwise (stopped, the task closed) | Session ended / Сессия завершена |
  | the same | the session not shown since the start (the hub just restarted) | — the record waits |
  | A secret request | the request is open (`SecretRequests.cards`, the state's `secretRequests`) | — the record stays |
  | the same | the request was shown open since the hub started and is gone (given, declined) | Answered / Отвечено |
  | the same | the request was not shown open since the hub started (requests live in memory, so a restart loses them) | — the record waits until the session calls again or leaves |
  | the same | the session is gone | as a question: Session ended, Chat archived, Continued in a new chat |
  | A limit's account switch | its button pressed on a notification (Web Push, Telegram) | Switched to X / Переключено на X |
  | the same | the active account changed another way (the page, the automatic switch): X is the one active now | Switched to X / Переключено на X |
  | the same | the spent account's limits are read and no longer spent | Limit reset / Лимит сбросился |
  | the same | the action is a day old, or gone over a restart (the reason is not kept) | No longer current / Уже не актуально |
  | The chain held | no lane of the project is paused on an error and one is not paused | Chain resumed / Цепочка пошла |
  | the same | a lane paused by hand, the error gone | — the record waits |
  | A limit with no other account | no lane of the project is on the limit (`limitUntil`, `modelWeek`, paused on `chain.limitSpent`), the same account active | Limit reset / Лимит сбросился |
  | the same | the same, another account active now | Switched to X / Переключено на X |
  | the chain held, the limit | the chain the state showed since the hub started is gone (stopped) | No longer current / Уже не актуально |
  | A red main, its fix red | no red of the project (`pageEvents`) and its counted CI's push green; with no counted CI (another kind, the guard off), no red with its chain shown since the start | B is green again / B снова зелёный |
  | the same | a push being judged, or running | — the record waits |
  | A sign-in ending | the account's `loginExpiresAt` is later than the one told, and it need not sign in | Signed in again / Вход обновлён |
  | the same | the account is gone | No longer current / Уже не актуально |
  | the same, on a machine elsewhere | the machine reports a later end of the signed-in folder | Signed in again / Вход обновлён |
  | the same | the folder or the machine is gone | No longer current / Уже не актуально |
  | the same | the machine not heard since the hub started | — the record waits |
  | A limit reset about to end | gone from every account told of, before its end | Reset used / Сброс потрачен |
  | the same | the same, after its end | Reset expired / Сброс сгорел |
  | the same | an account's resets are not known now, the end not reached | — the record waits |
  | the same | the end passed with the resets not known, or the accounts are gone | No longer current / Уже не актуально |
  | A stopped session | it went on, or rests at a later stop (that one is a new push) | Answered / Отвечено |
  | the same | the session has ended | Session ended / Сессия завершена |
  | the same | no lane's current task has this session any more (closed, skipped, handed over), or the chain the state showed is gone | No longer current / Уже не актуально |
  | the same | the session is not read yet (the hub just restarted) | — the record waits |
  | A skipped task whose session waits | as a stopped session, whether the chain goes on or ended | Answered / Отвечено, Session ended / Сессия завершена |
  | the same | the task is no longer among the skipped ones and no lane has its session | No longer current / Уже не актуально |
  | A state of any kind | its project removed from the config | No longer current / Уже не актуально |

  X is the account as the page names it (`accountNameOf`, `src/account/name.ts`; the page's `accountName` wraps it,
  and a test holds its agents' names to the page's `account.agents`). A switch the hub could not do because it no
  longer held says why the same way. The bare "Closed" is gone: a reason not known is "No longer current". B is the
  project's `branch`. A state is read from the state built last (`holdsOf`): the lanes of `chain.active`, `pageEvents`,
  `ci`, the accounts — not from the event log.
- **News that does not end** (a session's push, the queue empty, a new version) is not closed: it is kept by nothing
  and stays as sent (BTN-2073).
- **Telegram** edits only its messages with buttons (`TelegramStore.sent`): a state's message has none, and stays as
  sent — there a message is the chat's history.
- **Web Push** sends a replacement with the same `tag` and `Topic`: the old title, the closing word, no buttons,
  `silent`, no `renotify`, urgency normal. Removing it without showing anything is not possible: Chrome wants each
  push to show something and shows its own "updated in the background" otherwise. So the hub decides who gets one:
  not a device that swiped the notification away or tapped it; and a device with the page in front shows none
  ([Browser and phone](#browser-and-phone-web-push), BTN-2157).
- **ntfy** gets `PUT /<topic>/<tag>/clear` with the channel's token: the notification leaves the drawer as read.
  Sequence ids came with ntfy server 2.16.0 and the Android app 1.22.2 (January 2026); an older server ignores the
  header, and its refusal of `clear` is only a log line, never the card's lamp.

## The page

Settings → **Notifications**: "Channels" (cards of one height in a row, "Check", ⋯ with Rename and
Remove, "+ Channel" in the block's head, an empty state with the button), "What and where" (the event × channel table,
the "All channel events" row with a switch per column, `mixed` when part of the column is off; the arrow column marks
an event with an action, explained in the legend) and "Quiet" (quiet hours with the zone and its local time, the
"need" switch, the preview). A project's settings have a **Notifications** tab with one switch, "Send", over the
page banners' kinds.

The former Settings → Notices group is **Page banners** (`docs/web/config.md`). `dev:fake` shows three channels, one
of each lamp state, the first of them "Browser and phone" with three devices; `?notify=empty` shows none
(`docs/web/fake-states.md`).
