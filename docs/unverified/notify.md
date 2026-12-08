# What has not been verified: notifications

One area of [What has not been verified](../unverified.md), which says what an entry is, how to report a run into one and where a new one goes. No live check of this area has been made yet; its rows will go into a `verified/notify.md` of the same name.

## Notifications from a live event log (BTN-123)

The notifier ([`docs/notify.md`](../notify.md)) turns event log entries into notifications, glues repeats for 30 minutes, holds what falls into the quiet hours and sends one digest at their end, and does an action sent back from a notification (an answer, an account switch) on the person's behalf. Unit tests cover each piece on recorded entries (`src/notify/*.test.ts`); nothing has gone to a real channel yet; the first kind is "Browser and phone" (BTN-2033, below). Open: that a real chain's entries give the expected kinds (a question, a held chain, a red main, a fix still red), that a digest comes within a minute of the quiet hours' end in the zone set on the page, and that an answer from a notification reaches the session and the event log.

## Browser and phone pushes on real devices (BTN-2033)

The Web Push channel ([`docs/notify.md`](../notify.md#browser-and-phone-web-push)) is covered by unit tests on a test receiver: the `aes128gcm` encryption matches RFC 8291's vector, the VAPID JWT verifies with the channel's public key, gone devices are dropped on 404/410. No real push service (FCM, Mozilla, Apple) has taken a push, and the service worker (`web/public/sw.js`) has run only in the reading of its code. Check on Chrome for Android, Chrome or Edge on a PC and the iPhone Home Screen app, over HTTPS: "Turn on here" asks the permission and the card says "on here"; a test message comes; a question of two choices shows their two buttons (not on iOS) and a press answers the session without opening the page; three choices show "Open the chat"; a tap opens the task's chat; a push during the quiet hours waits for the digest; "Remove" and "Turn off here" stop the pushes; on plain http:// by an address the card says "HTTPS needed", in an iPhone Safari tab "only from the Home Screen app".
