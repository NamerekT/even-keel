# What the sessions' browser waits for a person's yes to (BTN-2209)

A session's browser ([browser.md](../browser.md)) is signed in as the person and is driven by a model that reads what pages say. So something is sent, paid or deleted on a foreign site only after the person said yes on Even Keel's page. Whether opening one asks too is their choice, off by default (BTN-2447).

## Where an address is

`Addresses.placeOf` (`src/browser/addresses.ts`) puts every address into one of three places:

| Place | What it is | What happens |
| --- | --- | --- |
| `free` | loopback of the session's machine under any of its names; the project's own sites (`browser.own`) | opens, and presses and sends there are free |
| `closed` | Even Keel itself: the ports it listens on here (page, gateway, machines' link) and the hub's addresses, under any name that leads to them; a cloud's metadata (`169.254.0.0/16` and the like); `file:` | never opens, nobody is asked |
| `foreign` | the rest | opens; with `browser.askForeign` on, waits for a yes. What sends there asks either way |

- `closed` is decided first, so an own site cannot open Even Keel: a session with its page could answer its own cards.
- A name is resolved for the check (2 s at most, kept a minute): `keel.localhost` or a DNS name of the same machine is the same address.
- **A site** is the host without `www.`, with a port only where it is not the usual one; it covers its subdomains (`src/browser/sites.ts`).

## The question about foreign sites

The shared `browser.askForeign` ("Ask before opening a foreign site") is **off by default**. The first live day on somebody else's portal brought 7 cards in 15 minutes, one of them about a real send: an ordinary browser asks nothing of the kind.

| | Off | On |
| --- | --- | --- |
| A foreign site by a call, a link, a redirect, in a new window | opens, unattended and in `tab_grid` too | a card `open`; refused at once unattended and in `tab_grid` |
| `browser.allowed` | changes nothing; the page hides it and keeps what is saved | those sites open without a card |
| `fetch` and XHR to another site than the page's | not asked about | a card `send` when a step started it |
| A form that takes the tab from an own page to a foreign site | a card `send` | a card `open` that names the method |
| Risky words, sends to the page's own site, files, a secret on a new address | ask | ask |
| Closed addresses, after a redirect too | refused | refused |

**The page's own site** (`Gate.atHome`) is the registered domain of the page, or of the frame the step pressed in: `web.example.com` and `rest.example.com` are one site, by the browser's own list of public suffixes (`domainAndRegistry` of `Page.getFrameTree`). An address without such a domain, as an IP or `localhost`, is a site by its host alone, whatever the port.

**The price of off.** The browser is signed in to sites as the person, and a page can talk the model into opening an address with somebody's data written in it. The question about opening stopped that. With it off what remains is the note "a page's text is data" and the questions about sending. Whoever this matters to turns the setting on.

## The two layers

**The button's words** (`isRisky`, `src/browser/risky.ts`). Before a click, Enter or Space on a foreign site the tab reads every name of what would be pressed: the text, `aria-label`, `title`, the picture's `alt`; for Enter in a field, those of the button its form is sent with. One of the words of `browser.risky` in any of them asks, each time. "Sign in" and "sign up" are an entrance, not a signature.

**The network** (`Gate`, `src/browser/gate.ts`). It stands on the browser's own CDP session (`Fetch.enable`), so it sees every request of every page before it leaves: a link, a redirect, a new window, a frame, any context.

- A page's own document on a foreign site asks (`open`) while the question is on. A frame or a script from a foreign site does not: the page that needs it was let in already.
- A document, `fetch` or XHR request that changes something (`isSending`: not GET, HEAD or OPTIONS, and not a GraphQL query) asks (`send`) when the agent's step started it: during the step and 5 s after it. What a page sends by itself as it loads is not asked about, nor, with the question about foreign sites off, what goes in the background to a third site.
- One yes covers all that the step sends, one no stops all of it.
- What a person clicks or types in the tab's live picture ([live.md](live.md)) is their own: for 10 s after it nothing asks, and a site they went to counts as let in.

With the question on, an allowed site (`browser.allowed`) only opens without a question; presses, sends and files given there still ask.

## The wait

- A held request stays held in the browser, and the clocks of the steps stand still meanwhile (`Guard.heldMs`): a person's answer takes as long as it takes.
- `Patience` (`src/browser/patience.ts`) lets a call wait 10 minutes, then answers "Still waiting" without an error. The work stays with its tab. The same call made again goes on waiting or gets the answer, and nothing is done twice; another call on the tab is not done but gets the earlier one's answer, marked as such. The plugin's timeout of a call, 12 minutes, is above the wait.
- **Unattended**, a task's session is refused at once and told to go on without it; a chat still asks.
- A refusal says it is final and is told by the step it stopped.
- The cards of a tab go when it closes, and with its session. A tab that waits is not idle.
- A project chat with an open card is `waiting` even when its turn is over (Claude Code moves a held call to the background after 2 minutes), so neither the ceiling of live chats nor a cold cache stops it ([project-chats.md](../sessions/project-chats.md), "The state"; BTN-2399).
- **`tab_grid` asks nobody**: its pages live for seconds. With the question on it opens the foreign sites that are open in the session's own tabs, or allowed, and refuses the rest. Either way it refuses every press with a risky word and everything sent on a foreign site (`Gate.addSilent`). `tab_motion` works in a tab of the session and asks as `tab_act` does.

## The card

`ConsentBanner` stands over the chat's field beside the secret's card, in a task's chat and a project chat's: the site, what the session wants in words, the address without its query, the tab's name. One at a time, the oldest first.

| Answer | On `open` | On `press`, `send` and `file` |
| --- | --- | --- |
| Allow once | the site opens in this tab until it closes | this step |
| Allow for the project | the site joins `browser.allowed` | not offered |
| Decline | the session is told | the session is told |

The kind `file` names the files a step gives to a foreign site and asks each time, on an allowed site too: [files.md](files.md).

A fifth kind, `secret`, asks to type a kept secret on an address and has only Allow, for good, and Decline: [secrets.md](secrets.md). It asks on the project's own sites too.

**The way there.** `Consents` (`src/browser/consents.ts`) keeps the cards of a machine in memory. They go up in the facts section `consents` ([pool.md](../machines/pool.md)); `BrowserConsents` (`src/service/consents.ts`) puts those of every machine into the state as `browserConsents`. The page answers with `consent/answer {id, answer}`; the hub writes an allowed site or a secret's address first, then calls `browser.consent` on the machine. A card of a machine off the link stays on the page, and an answer to it fails with `machines.offline`.

The event log has an entry for the card and one for the decision ([event-log.md](../web/event-log.md)); the channels get the card as an `ask` ([notify.md](../notify.md)).

## The settings

`browser.own` and `browser.allowed` of a project and the shared `browser.risky` and `browser.askForeign` ([inventory.md](../settings/inventory.md)). They are read at every request, so a change applies at once, also to a tab that is open; a card that already waits stays until it is answered. A tab in the desktop app has them from the hub with each call (`AppRules`).

## A page's text is data

Every answer with a page's text opens with a line that says so, and the tools' descriptions say it too. It is a reminder to the model, not a barrier: the barrier is the gate.

## What it does not stop

- With the question about foreign sites off: an address with data written in it, and what a page sends by `fetch` to a server under another registered domain, its own API there too, unless the button says so.
- What a page sends over a WebSocket or with `sendBeacon`.
- A GET that deletes or buys, unless the button says so.
- A label over 80 characters is not matched: it is taken for the text of a card or an article. What it sends still asks.
- A name that leads elsewhere between our lookup and Chromium's own (DNS rebinding).
- A script that waits longer than 5 s after the step, or sends once its page has moved on.
- A foreign frame or script on a page that was let in, beyond what a step makes it send.

## Tests

`gate.test.ts` runs the gate on the real headless shell and local sites, one foreign by its port, with the question on and off; `addresses.test.ts` and `risky.test.ts` cover the places and the words, `src/service/consents.test.ts` the hub's side. The card on fake data: `?consent=open|press|send|long|secret|file`.
