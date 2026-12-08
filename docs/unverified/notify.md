# What has not been verified: notifications

One area of [What has not been verified](../unverified.md), which says what an entry is, how to report a run into one and where a new one goes. No live check of this area has been made yet; its rows will go into a `verified/notify.md` of the same name.

## Notifications from a live event log (BTN-123)

The notifier ([`docs/notify.md`](../notify.md)) turns event log entries into notifications, glues repeats for 30 minutes, holds what falls into the quiet hours and sends one digest at their end, and does an action sent back from a notification (an answer, an account switch) on the person's behalf. Unit tests cover each piece on recorded entries (`src/notify/*.test.ts`); nothing has gone to a real channel, because this version has no channel kind (`CHANNEL_KINDS` is empty). Open until the first channel's task: that a real chain's entries give the expected kinds (a question, a held chain, a red main, a fix still red), that a digest comes within a minute of the quiet hours' end in the zone set on the page, and that an answer from a notification reaches the session and the event log.
