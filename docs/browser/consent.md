# What the sessions' browser waits for a person's yes to (BTN-2209)

A session's browser ([browser.md](../browser.md)) is signed in as the person and is driven by a model that reads what pages say. So something is sent, paid or deleted on a foreign site only after the person said yes on Even Keel's page, unless they turned that question off (BTN-2448). Opening one asks nobody by default (BTN-2447).

## Where an address is

`Addresses.placeOf` (`src/browser/addresses.ts`) puts every address into one of three places:

| Place | What it is | What happens |
| --- | --- | --- |
| `free` | the session's machine: its loopback under any name that leads there, its own network addresses and its own name; the project's own sites (`browser.own`) | opens, and presses and sends there are free |
| `closed` | Even Keel itself: the ports it listens on here (page, gateway, machines' link) and the hub's addresses, under any name that leads to them; a cloud's metadata (`169.254.0.0/16` and the like); `file:` | never opens, nobody is asked |
| `foreign` | the rest, the other machines of the network among them | opens; with `browser.askForeign` on, waits for a yes. What sends there asks by the switches below |

- `closed` is decided first, so an own site cannot open Even Keel: a session with its page could answer its own cards. The same goes for its ports under the machine's network addresses and names.
- A name is resolved for the check (2 s at most, kept a minute): `keel.localhost` or a DNS name of the same machine is the same address.
- **A dev server under another address** (BTN-2448) is `free` as `localhost` is: `http://192.168.x.x:3000` of the session's machine, its hostname, and a name all of whose addresses are loopback (`loop.example.com` → 127.0.0.1). A name that leads to the machine's network address is foreign, its hostname aside: whoever owns the name decides where it leads.
- **In a tab of the desktop app** "this machine" is the session's one, not the person's computer. The machine sends its names and addresses with the call (`here`, `thisMachine`); an address the computer of the app has too is not taken for the machine's (`elsewhere`).
- **A name that changes its mind** (DNS rebinding): a foreign page could turn its own name to 127.0.0.1 and act on the machine unasked. So a host whose page once came from another computer (`Response.serverAddr`, `Addresses.met`) is not free by its name until the service restarts, wherever it leads then.
- **A site** is the host without `www.`, with a port only where it is not the usual one; it covers its subdomains (`src/browser/sites.ts`).

## The switches

Each kind of question has a shared switch, in the settings under "Browser: what asks you first" (`Asks`, `src/browser/asks.ts`):

| Switch | Key | By default | Off |
| --- | --- | --- | --- |
| Opening a foreign site | `browser.askForeign` | off | the next section |
| Risky buttons | `browser.askRisky` | on | a button with a word of the list is pressed, and what it sends asks no more either: the button had named it; the words of `browser.risky` are kept, dimmed on the page |
| Sending data to a foreign site | `browser.askSend` | on | nothing a step sends asks; a button with a word of the list still does |
| Giving files to a foreign site | `browser.askFiles` | on | files are given, and what the same step sends with them asks no more either |

- What is off is not refused either: unattended and in `tab_grid` it goes through.
- **A secret has no switch.** Its question is asked once an address and for good, whatever is off and whoever's site it is.
- Data sent to the project's own site is free from a foreign page too: the card names the site it goes to, so making that site the project's own has to stop it.

## The question about foreign sites

The shared `browser.askForeign` ("Opening a foreign site") is **off by default**. The first live day on somebody else's portal brought 7 cards in 15 minutes, one of them about a real send: an ordinary browser asks nothing of the kind.

| | Off | On |
| --- | --- | --- |
| A foreign site by a call, a link, a redirect, in a new window | opens, unattended and in `tab_grid` too | a card `open`; refused at once unattended and in `tab_grid` |
| `browser.allowed` | changes nothing; the page hides it and keeps what is saved | those sites open without a card |
| `fetch` and XHR to another site than the page's | not asked about | a card `send` when a step started it |
| A form that takes the tab from an own page to a foreign site | a card `send` | a card `open` that names the method |
| Risky words, sends to the page's own site, files | ask by their switches | ask by their switches |
| A secret on a new address | asks | asks |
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

With the question on, an allowed site (`browser.allowed`) only opens without a question; presses, sends and files given there ask by their switches.

## The wait

- A held request stays held in the browser, and the clocks of the steps stand still meanwhile (`Guard.heldMs`): a person's answer takes as long as it takes.
- `Patience` (`src/browser/patience.ts`) lets a call wait 10 minutes, then answers "Still waiting" without an error. The work stays with its tab. The same call made again goes on waiting or gets the answer, and nothing is done twice; another call on the tab is not done but gets the earlier one's answer, marked as such. The plugin's timeout of a call, 12 minutes, is above the wait.
- **Unattended**, a task's session is refused at once and told to go on without it; a chat still asks.
- A refusal says it is final and is told by the step it stopped.
- The cards of a tab go when it closes, and with its session. A tab that waits is not idle.
- A project chat with an open card is `waiting` even when its turn is over (Claude Code moves a held call to the background after 2 minutes), so neither the ceiling of live chats nor a cold cache stops it ([project-chats.md](../sessions/project-chats.md), "The state"; BTN-2399).
- **`tab_grid` asks nobody**: its pages live for seconds. With the question on it opens the foreign sites that are open in the session's own tabs, or allowed, and refuses the rest. A press with a risky word and what is sent on a foreign site it refuses while their switches are on (`Gate.addSilent`). `tab_motion` works in a tab of the session and asks as `tab_act` does.

## The card

`ConsentBanner` says the site, what the session wants in words, the address without its query, the tab's name. One at a time, the oldest first.

| Answer | On `open` | On `press`, `send` and `file` |
| --- | --- | --- |
| Allow once | the site opens in this tab until it closes | this step |
| Allow for the project | the site joins `browser.allowed` | not offered |
| Decline | the session is told | the session is told |
| Don't ask…, On the site | the site joins `browser.own`, the step has its yes | the same |
| Don't ask…, Anywhere… | the settings open at the switch of this kind; the card goes on waiting | the same |

The kind `file` names the files a step gives to a foreign site, three and "+N", and asks each time, on an allowed site too: [files.md](files.md).

A fifth kind, `secret`, asks to type a kept secret on an address and has only Allow, for good, and Decline: [secrets.md](secrets.md). It asks on the project's own sites too.

**One question, one place** (`web/src/pages/consentPlace.ts`, BTN-2448). The card stands over the chat's field while the chat is seen: beside the tab, or as the small window over it. Where it is not — a phone with the tab open, 761–802 px where the panel lies over the chat, the chat folded into its bubble, a chat without a field — the card stands over its tab and its menu opens downwards. A card of a tab that is not the one on view stays in the chat. While the card is in the chat and its tab is on view, the whole card is of the tab's yellow; it fades to grey with the tab closed or changed, and is the same card. The tab's foot says "The agent waits for your answer" wherever the card is, a secret's too.

**On the site** (`consent/ownSite {id}`, `BrowserConsents.own`). The site is written first and the card has its yes after: the other way round the next step could ask again before the rule is there. The machine does not hear the yes: the site is taken off again and the card shows the reason. In place of the card stays a line with **Ask again** (`consent/askAgain {project, site}`), which takes the site off; what was done there stays done. A new question, the site taken off elsewhere or the chat closed takes the line away.

**Cards nobody needs any more** (`BrowserConsents.settle`). At every change of the settings the hub says yes to the cards that would not be asked by the new ones (`needless`): the others of the same site, and those of a kind just turned off. It is done at the hub, for the cards of older machines too; a machine off the link has it when it is back. A secret is never answered so.

**The way there.** `Consents` (`src/browser/consents.ts`) keeps the cards of a machine in memory. They go up in the facts section `consents` ([pool.md](../machines/pool.md)); `BrowserConsents` (`src/service/consents.ts`) puts those of every machine into the state as `browserConsents`. The page answers with `consent/answer {id, answer}`; the hub writes an allowed site or a secret's address first, then calls `browser.consent` on the machine. A card of a machine off the link stays on the page, and an answer to it fails with `machines.offline`.

The event log has an entry for the card and one for the decision ([event-log.md](../web/event-log.md)); the channels get the card as an `ask` ([notify.md](../notify.md)).

## The settings

`browser.own` and `browser.allowed` of a project, the shared `browser.risky` and the four switches ([inventory.md](../settings/inventory.md)). They are read at every request, so a change applies at once, also to a tab that is open and to the cards that wait. A tab in the desktop app has them from the hub with each call and at each change (`AppRules`, `Apps.rulesChanged`). A hub of an earlier version sends an app or a machine none of the three new switches: each is on then.

**Who may.** `consent/ownSite` and `consent/askAgain` need the right to the project's settings, the first the right to answer the card too; the switches need the right to the shared settings (`src/access/needs.ts`). A session has no way to them through its browser: Even Keel's page is `closed` there.

## A page's text is data

Every answer with a page's text opens with a line that says so, and the tools' descriptions say it too. It is a reminder to the model, not a barrier: the barrier is the gate.

## What it does not stop

- With the question about foreign sites off: an address with data written in it, and what a page sends by `fetch` to a server under another registered domain, its own API there too, unless the button says so.
- What a page sends over a WebSocket or with `sendBeacon`.
- A GET that deletes or buys, unless the button says so.
- A label over 80 characters is not matched: it is taken for the text of a card or an article. What it sends still asks.
- Whatever a person turned off, on a site or anywhere.
- A name that leads elsewhere between our lookup and Chromium's own, on its first visit: once its page has come from another computer it is foreign for good.
- **A request from the session's shell.** On the hub's own machine any command sent by a loopback name is let in as the owner's ([sign-in.md](../web/sign-in.md)), `consent/answer`, `consent/ownSite` and the settings among them. The gate stands in the browser alone. A plain `curl` there is refused by the Protection group "Requests to Even Keel's address", on by default ([protection.md](../sessions/protection.md#even-keels-address-btn-1127)); a script the session wrote, or a project with the group off, gets past. The cards stop a session that a page talked into something, not one that looks for a way round: against that, a separate OS account or machine ([the guide](../guide/security.md)).
- A script that waits longer than 5 s after the step, or sends once its page has moved on.
- A foreign frame or script on a page that was let in, beyond what a step makes it send.

## Tests

`gate.test.ts` runs the gate on the real headless shell and local sites, one foreign by its port, with each question on and off; `addresses.test.ts` and `risky.test.ts` cover the places and the words, `src/service/consents.test.ts` the hub's side, `web/src/pages/ConsentSpot.test.ts` the card, its menu and its place. The card on fake data: `?consent=open|press|send|long|secret|file|files|two`, with `&panel=live` beside its tab, `&refuse=consent` for a refusal.
