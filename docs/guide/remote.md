# The page on other devices

The page is at `http://localhost:4747` by default. It can be installed as an app (the install button in the address bar of Chrome or Edge) and then opens in its own window; browsers offer this on `localhost` or over HTTPS only. For Windows there is also [an app of its own](desktop.md), which stays in the tray and works over plain `http://` too.

## Answering from the phone

Sessions can be answered from the page's chat or the tracker.

To answer them in Claude's own app as well, use Remote Control: a Claude account added from the page with a claude.ai sign-in has it on, and the page links each session's Remote Control. For an account where it is off, **Turn on Remote Control** in the account row's menu or the session panel turns it on from the account's next session.

Codex sessions have no remote control: the Codex app and ChatGPT on the phone do not list them, so they are answered only from the page's chat or the tracker.

## Notifications on the phone and the PC

The **Browser and phone** channel (Settings → **Notifications**) sends a system notification to a browser even when no page is open. It is one channel for all your devices, and each device is turned on from its own page: open Even Keel on it and turn on the **This browser** switch on the channel's card; the same switch turns it off. "N devices" lists the rest, with **Remove** for a device you no longer use.

- The page must be open over HTTPS or by `localhost`: over plain `http://` the card says HTTPS is needed. A proxy such as a Tailscale Service gives the page HTTPS ([below](#reaching-the-page-from-another-machine)). [The desktop app](desktop.md#notifications) needs none; its switch is **This app**.
- On an iPhone or iPad notifications come only to the Home Screen app: in Safari, **Share** → **Add to Home Screen**, open the page from there and turn it on.
- A tap opens the page where the event is, such as the task's chat with the question; a project chat's question opens that chat's window on the project page. A task session's question of two choices also gets a button for each on a PC or Android, and one of more choices gets **Open the chat**; an iPhone shows no buttons, nor does a project chat's question. A task's session that stopped with its question in plain words (the only way Codex, OpenCode and Copilot ask) notifies you after about two minutes, with how its message begins and no buttons: a tap opens its chat. A task [unattended mode](chain.md#unattended-mode) skipped because its session waits for you notifies the same way. There is no typed answer from a browser notification; Telegram has one (below).
- A notification shows when its event happened, so one that arrives late says how old it is. The same event again replaces it instead of adding a second one. Once the question is answered (on the page, in Telegram, in the session's window), its notification quietly turns into "Answered", without buttons. Otherwise it says what happened: "Session ended", "Chat archived" or "Continued in a new chat" for a question nobody answered; "Switched to X" for an account switch, whether you pressed it or switched another way, and "Limit reset" once the limit came back; "No longer current" when the offer is a day old or the reason was lost in a restart. A notification of something that lasts turns too once it is over: a held chain into "Chain resumed", a limit with no other account into "Limit reset" (or "Switched to X" if you switched), a red main into "main is green again" (your project's branch name in place of main), a sign-in ending into "Signed in again", a limit reset about to end into "Reset used" or "Reset expired", a stopped session, its task skipped or not, into "Answered" once it goes on; a chain stopped meanwhile or a project removed gives "No longer current". A session asking for attention, an empty queue and a new version stay as they came. A notification you swiped away or tapped does not come back as "Answered" on that device. While the page is open in front of you, its own toast tells the event and the device shows no system notification; an open page also clears the notifications of questions already answered, and their "Answered", from the device's notification list. An ntfy channel's notification of an answered question leaves the drawer (an ntfy server 2.16 or newer).

### Telegram

A **Telegram** channel is a bot of your own that sends the notifications to your chat and takes answers back. The hub needs no outside address for it: Even Keel asks Telegram for the presses itself.

1. In Telegram, make a bot with @BotFather and copy its token.
2. Settings → **Notifications** → **+ Channel** → **Telegram**, paste the token and press **Next**.
3. Open the link the dialog shows on your phone and press **Start** in the bot's chat: the dialog shows your chat. The bot sends a test message; press its button to check that buttons work, then **Connect**.

The bot talks only to that chat and does not answer anyone else. A session's question comes with its options numbered and their numbers on the buttons; **Answer in text** asks for a reply, and the next message you send goes to the session as written. A question answered on the page or elsewhere turns into "Answered" and its buttons go; the other endings use the same words as the phone notifications above. A message without buttons (a held chain, a red main, a sign-in ending) stays in the chat as it came. When a limit runs out and another account is ready, the message has **Switch to** that account; once you switch another way or the limit resets, the button goes with why. Telegram keeps presses for a day: ones made while the hub was down longer are lost, and their messages are closed.

### ntfy, Discord, Slack and a webhook

These four only send: a notification has no buttons and comes with a link to its place on the page, where you answer a question. Add one with Settings → **Notifications** → **+ Channel**. **Add** sends a test message first, and the channel is made only once it arrives; otherwise the dialog says why.

- **ntfy** — subscribe to a topic in the ntfy app. Leave the server empty for ntfy.sh or give your own; the dialog offers a random topic name, since anyone who knows a topic on ntfy.sh can read it. An access token is needed only on a server that asks for one. ntfy works with a page without HTTPS.
- **Discord** — in the Discord channel's settings, **Integrations** → **Webhooks** → **New Webhook**, copy its URL. The card shows the webhook's name.
- **Slack** — add the Incoming WebHooks app to your workspace, pick the channel and copy the webhook URL (the free plan has it too).
- **Webhook** — any address of your own, such as a Home Assistant automation or a desk lamp. Even Keel POSTs the event as JSON:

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

  `event` is the kind of event (`ask`, `chainHeld`, `chainAtStop`, `limitSwitch`, `limitWait`, `red`, `fixRed`, `signInEnds`, `resetEnds`, `queueEmpty`, `update`, `report`), `digest` for what quiet hours held, or `test`; `group` is `need` ("You are needed"), `important`, `info`, or `null`. `project`, `task` and `url` are `null` when there are none. A project chat's question has `task` `null` and `chat` with the chat's `id` and `name` (`null` until it has a title); otherwise `chat` is `null`. **What the notification itself shows** changes only `title` and `text`. A Slack or Discord address is refused here: add it as its own channel.

A link uses an address the page was already opened at from another device, an HTTPS one first ([below](#reaching-the-page-from-another-machine)); until then a message comes without a link. When a channel stops taking messages, its card says "not answering" and the reason is in its tip; **Check** sends a test message again.

## Reaching the page from another machine

By default the page listens on `127.0.0.1` only, and nothing else on the network sees it. That is on purpose: the page starts sessions with automatic permissions, writes answers into waiting sessions and signs Claude accounts in and out, so whoever reaches it drives your machine.

Read what the page trusts before you open it to the network:

- Requests by a loopback name — `localhost`, `127.0.0.1`, `[::1]` — need no sign-in: the sessions' hooks reach the page so, and so does a browser on the machine itself. A proxy or tunnel on the same machine that forwards a loopback name, or runs before the sign-in is on, must decide itself who can reach Even Keel.
- The sessions' hook routes (`/api/sessions/<id>/…`) need no sign-in from this machine by a loopback name or by the address `EVEN_KEEL_HOST` names: that is where the sessions ask. By a proxy's name or a name in **Other names of the page** they ask for a sign-in like the rest of the page.
- A public tunnel without its own authentication lets anyone who knows its address drive the page and start sessions with automatic permissions.
- A name in **Other names of the page** only lets the page answer by that name; it does not check who comes. HTTPS encrypts the connection but does not decide who may enter either.
- The page and the MCP gateway trust every OS user account on this machine, not just the account running Even Keel. Another local user can call the page at `127.0.0.1:4747` or the gateway at `127.0.0.1:4748` (the default ports) without a token, including the tasks server's tools for any project, and can run code as the service account. Install Even Keel on a machine with no other users, or trust every user as much as the service account.

Even Keel refuses requests that another site could send from your browser; when a proxy sits in front, keep the response headers it passes on. Open Even Keel directly in a tab or its installed app: the page and its sign-in screen cannot be embedded in a frame.

There are two ways to reach it from elsewhere.

**A proxy on the same machine** (recommended):

1. Start the proxy. For example a Tailscale Service, `tailscale serve --service=svc:even-keel --https=443 http://localhost:4747`, which also gives the page HTTPS, so it can be installed as an app. nginx refuses a request over 1 MB unless told otherwise, so files attached to a task do not get through: give it `client_max_body_size 100m;`, or more if you raised **Attachment size limit, MB** above that.
2. The proxy forwards the name it was reached by: add that name, such as `even-keel.example.ts.net`, under Settings → **Sign-in and devices** → **Other names of the page**.
3. Turn the sign-in on: invite your first device ([below](#signing-in-on-a-new-device)) or set the owner key (`EVEN_KEEL_TOKEN` in `.env`). From then a request by the proxy's name is asked to sign in. Until then who gets in is decided by the proxy alone — the tailnet's access rules — and the settings say "Sign-in is not set up".

**Listening on the network:**

1. Set `EVEN_KEEL_HOST` in `.env` to `0.0.0.0` or the machine's address.
2. Add the names or addresses you open the page by under **Other names of the page** (the address of `EVEN_KEEL_HOST` itself is let in).
3. Set `EVEN_KEEL_TOKEN` in `.env`: without the key the service does not start.

Plain HTTP shows the key to anyone on the way and has no passkeys, so prefer a proxy with HTTPS.

## Signing in

`EVEN_KEEL_TOKEN` is the **owner key**: 16+ characters, e.g. `node -e "console.log(crypto.randomBytes(24).toString('hex'))"`. Once it is set, a browser that is not signed in gets the sign-in screen with two ways in.

**Passkey** — one button that opens the browser's own passkey dialog (Face ID, Windows Hello, a phone, a security key). A passkey needs:

- HTTPS or `localhost`. On plain `http://<address>` the screen offers only the key and says why.
- A name, not an IP address. Opened as `http://127.0.0.1` or any other IP, the page has no passkey buttons — open it by `localhost` or an HTTPS name.
- The same name the page was opened by when the passkey was added. Its row in the settings shows that name; on a name with no passkey yet the screen offers only the key.
- A real browser. An app's built-in browser (a link opened in a messenger) may have no passkeys at all: the screen then says so — open the page in Safari or Chrome.

**Owner key** — the first sign-in and the way back in: whoever can read the hub's `.env` can always sign in, so if every passkey is lost, sign in with the key and add a new one. After the key the screen offers to add a passkey on this device. After 10 wrong keys from one address, or 50 from all of them, the key is refused for up to 15 minutes and the screen says how long to wait; a passkey and devices signed in already keep working.

Settings → **Sign-in and devices** lists the passkeys (add, remove) and the devices signed in — when each was last seen and from where — with **Sign out** on each and **Sign out everywhere but here**. A device signed out loses its open page at once and is asked to sign in again. A device that has not opened the page for 90 days is signed out by itself; for 30 days after, the list shows it greyed, marked "unused for 90 days", with the day it was signed out. Changing the owner key signs out every device that signed in with the old key; passkey sign-ins stay.

An old link with `?token=<key>` still works: it signs the browser in and drops the key from the address. The key still stays in the browser's history and in the access log of a proxy on the way, so prefer the sign-in screen, and change the key if such a link was shared. Scripts send `Authorization: Bearer <key>`.

## Signing in on a new device

A new phone or laptop does not need the owner key: invite it from a device that is signed in already.

1. On the signed-in device open Settings → **Sign-in and devices** and press **Invite a device** under "Devices". The link goes to the address the page is open by. Another device cannot open `localhost`, so on a page open by `localhost` the link goes to the address the page was last opened by from outside (with a choice when there were several). When there was none yet, the window asks for it: type the address the new device opens the page by, such as the proxy's HTTPS name with its port. Even Keel remembers it for the next invitation; **Another address** in the window types a different one.
2. On the new device scan the QR with its camera, or open the link from **Copy the link**. It shows two digits and waits. Where Even Keel is installed as an app (on an iPhone, "Add to Home Screen"), the system camera would sign in the browser, not the app: press **Scan a QR** on the app's sign-in screen instead.
3. On the first device the window now says which device opened the link and shows its two digits. Press **Let in** only if they are the same as on the new device; otherwise **Decline**.
4. The new device signs in and offers to add a passkey, so next time it needs nothing.

![The Invite a device window on the first device: the address the link goes to, the QR, the link with its copy button in the corner, and "Waiting for the link to be opened" with the ten minutes the link lives](images/invite-device.webp)

![The new device, phone-sized: "Sign-in by invitation" with the digits 4 7 and "Waiting for approval where the link was made"](images/invite-new-device.webp)

![The same window once the phone opened the link: "Safari on iPhone opened the link", the same digits 4 7, and Decline and Let in](images/invite-device-digits.webp)

A link lives 10 minutes and lets in one device: the first one to open it takes it, any other gets "already used". Closing the window does not cancel the invitation: it stays a row under "Devices" with **Let in**, **Decline** and **Cancel** until it is decided or expires, and any signed-in device can decide it. A browser that is signed in already does not take a link.

Invitations work without the owner key too. On such a hub the first **Let in** turns the sign-in on: from then the proxy's name asks every browser to sign in, and the device you pressed **Let in** on stays signed in. Signing devices out does not turn it off. To go back to a hub that asks nobody, press **Turn sign-in off** under "Sign-in by key": every device is signed out. Lost every device? Open the page by `localhost` on the hub itself, or set the owner key and sign in with it.
