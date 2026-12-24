# Sessions: limit resets a person presses

BTN-981. A subscription may hold resets of its limits that a person presses on the provider's site, each with an end: Claude's "Full reset" and "Fable reset", ChatGPT's full resets. Even Keel reads how many there are, of what kind and until when, shows them and reminds of the ones about to end. The limits themselves are in [`limits.md`](limits.md).

**Even Keel never spends a reset.** It never runs `/limit-reset` or calls `VividSundaeService/Open`, nor ChatGPT's `/consume` route: pressing one is the person's own act on the provider's site. A reset pressed there needs no word to the chain: it sees the open window as [an early reset](limits.md#chatgpt-codex-and-opencode).

## The model

`src/limits/resets.ts`, shared with the page. `RateLimits.resets` (`LimitResets`) is the count and `list`, a `LimitReset` each: what it empties (`clears`: the five hours, the all-models week, a model's own week) and `expiresAt`, `null` when the provider gave no date.

- **The kind** comes from what it empties (`resetKind`): the week with the five hours — full, the week alone — week, a model's week — Fable, the five hours alone — five hours. A reset that empties only limits Even Keel does not know is "Limit reset".
- **The stage** (`resetStage`): `last` within a day of the end, `soon` within the days of `notifications.resetDays` (3 by default), else `far`. One with no date is always `far`: no blue, no reminder.
- **What it gives back** (`resetGives`): the used percentages of the windows it empties, now.
- **How long a reading lives** (`currentResets`): two hours without a confirmation, then no reset is shown, since one may be spent by then. A reset past its end goes at once. Like the model weeks, the resets outlive a newer snapshot that does not tell them (a session's report, a rollout) and are dropped when older than the latest sign-in.

## Where they are read

A failure is silent on the page: no error and no banner, only no line on the account. The limits' own poll does not suffer from it.

### Claude

`src/claude/resets.ts`. `claude -p /usage` does not list the resets. The CLI's own `/limit-reset` reads them from `GET /api/oauth/usage?cedar_ember=1&skip_spend=1`, and so does `ClaudeResets`, after each successful `/usage` poll and with the access token of the account's own folder.

- `cedar_ember.grants[]` gives a reset for each of `resets_left`, with `ends_at` and `clears[]`. One not started, `paused`, spent or past its end is left out.
- No block, another shape, `eligible: false`, a refusal or a 429 means "not known", which is not zero. The next question then waits an hour (`ASK_AGAIN_MS`): the address shares its request limit with the `/usage` poll.
- The log gets one line when an account's outcome changes, not one a poll.
- An expired token is not renewed: the next CLI call does that.
- On macOS the sign-in is in the Keychain and is not read for this, so accounts there show no resets.
- **Only with `claudeResets` on** (BTN-2386), a shared setting, off by default and turned on through a warning: the risk of the client's name below is each person's own to take. Off, the sign-in is not read and nothing is asked or logged. A reading taken before it was turned off lives out its two hours.
- **The client's name** (BTN-2331). The server gives the list only to Claude Code: under the `User-Agent` `even-keel` it answered `eligible: false`, reason `surface` (the service's log, 2026-12-23). So this one request goes as `claude-cli/<version> (external, cli)`, the version being that of the Claude Code Even Keel runs; while it is not known nothing is asked. The maintainer chose this for want of a way through the CLI itself, knowing the provider may object. Every other request of Even Keel keeps its own name.
- The list itself was not seen live yet: [unverified](../unverified/claude-limits.md#the-list-of-claudes-limit-resets-btn-981).

**Ways through the CLI that were tried** (2.1.357, 2026-12-24), so that nobody looks again without a new version:

- `claude -p /usage` and the stream's `get_usage` control request ask `/api/oauth/usage` without the list: `cedar_ember` is `null` in the answer.
- The interactive `/usage` screen does ask `?cedar_ember=1`, but the answer is not written to `cachedUsageUtilization` of `.claude.json`. A `claude --bg /usage` session shows that screen in `claude logs`; on the account looked at it had no line about resets, and reading it would be a session per account per poll and a screen's wording to parse.
- With `ANTHROPIC_BASE_URL` on a local relay the CLI does not ask for the usage at all.
- `/limit-reset` is never run: it can spend a reset.

### ChatGPT

`src/limits/chatgpt.ts`. `wham/usage` has only the count (`rate_limit_reset_credits`, BTN-1269: `available_count`, and `applicable_available_count`, documented nowhere and not shown). The dates come from `GET wham/rate-limit-reset-credits`.

- It is asked only while the count is above zero: when the count changes, else every 6 hours; after a refusal an hour later. Users report 429 from frequent requests.
- The count is the truth: resets the list does not name are shown as full ones with no date.
- Not seen with a nonzero count: [unverified](../unverified/accounts.md#banked-chatgpt-limit-resets-on-the-account-card-btn-1269).

## On the page

The logic is `web/src/layout/limitResets.ts`, the parts are `AccountResets.tsx` beside it and `web/src/pages/LimitResetBand.tsx`, the words `web/src/i18n/reset-texts.ts`. Blue marks a reset about to end; nothing here is amber, since a reset is no warning.

- **The account's row** has a line under the name: "Full reset ends Jan 22, 08:59", or "2 resets, first ends …"; below 1200 px without the time. A press opens the list: the five nearest, each with its kind, end, time left and what it gives back now, then how many more there are, the provider's page and the account to sign in there with.
- **On a phone** the row has an icon only from `soon` on; before that the resets are an item of the row's menu. Both open the list from the bottom.
- **The header** has a blue icon beside the account while any account's reset is on its last day (`LastResetsLink`), not on a phone and not while the block shows one machine. A press opens the accounts and takes the icon away for these resets (`notices/dismiss` with the reset's end as the stamp).
- **The project page's banner** says that the chain waits for a limit and an account has a reset for it. It is the shared kind `limit.reset`: "Got it" closes it for this wait, "Don't show again" for every project ([`docs/web/header.md`](../web/header.md#the-banners)).

**How the banner finds the account** (`resetHold`). The chain does not keep whom it waits for. For a session stopped by a limit it is the hold's own account; for the next task it is the account of the project's `headerLevels` whose spent window ends when the wait does. The two times are compared to ten minutes, since polls name one end seconds apart. The reset must empty every spent window (`resetClearing`), a model's week included when the chain waits for it; with the month spent none does. A paused chain gets no banner: it would not go on by itself after the press.

## Reminders and the log

- **The notification** `resetEnds` ([`docs/notify.md`](../notify.md)) comes at `soon` and once more at `last`. Resets of several accounts that end in the same minute are one message. The first is not sent for an account with under 10 % used of everything the reset empties (`isUntouched`); the last day's always is. Folders of one ChatGPT account count once.
- **The event log** (`src/event-log/resets.ts`) has `eventLog.resetEnds`, `eventLog.resetUsed` and `eventLog.resetExpired`. A reset gone from the list counts as used only when the count dropped too: a provider that names a date anew has not taken the reset. One that ends while the resets are not known is let go with no entry.
