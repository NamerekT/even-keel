# Does a five-minute cache save a Claude subscription's limit?

No. Over 33 days of randomized tasks a five-minute prompt cache was 12–17% cheaper at API prices and saved nothing of the subscription's five-hour limit: the limit counts a five-minute cache write as if it were an hour-long one. The queries are in [`cache-ttl-limits.sql`](cache-ttl-limits.sql), the trial's switch in [the cache document](../sessions/cache.md#the-cache-trial-btn-1412).

## The trial

- **Assignment.** From 2026-11-24 02:14 UTC to 2026-12-26 23:40 UTC each chain task got its cache lifetime from its number: mod 4 is 0 or 1 — five minutes, 2 or 3 — an hour. Handoffs and keep-warm pings kept the task's lifetime. The main threads of the five-minute tasks wrote only five-minute cache, those of the hour tasks only an hour's.
- **Data.** Five-hour limit windows of three accounts that held tasks of both kinds and peaked below 100%.
- **Model.** Window peak, % = k(account) × (other $ + q₅ × $ of five-minute tasks + q₁ × $ of hour tasks), in API prices, pings included; least squares, a 90% interval by bootstrap over the windows.
- **Rules written before the data.** q₅/q₁ ≤ 1.05 — the limit follows dollars, five minutes stay the default; ≥ 1.10 — a subscription goes back to the CLI's own choice, an hour; between them — more windows.

## Result

| Windows | n | q₅/q₁ | 90% interval | "The limit ignores the lifetime" predicts |
| --- | --- | --- | --- | --- |
| All | 47 | **1.21** | 1.13–1.31 | 1.20 |
| Opus 5.5 only | 37 | 1.19 | 1.11–1.31 | 1.18 |
| Opus 5.6 only | 8 | 1.27 | 0.84–1.60 | 1.25 |
| Peak of 20% and more | 43 | 1.21 | 1.13–1.33 | |

"The limit follows dollars" predicts 1.00 and is outside the interval. Leaving out any one window moves the ratio between 1.18 and 1.25. A second model, which prices only the discount of the five-minute writes, says the same: the limit ignores 126% of it (93–149%), where 0% would be "dollars" and 100% "ignores".

What it means for a task, per output token, five minutes against an hour, pings included:

| Model | Tasks, 5 min / 1 h | At API prices | As the limit counts |
| --- | --- | --- | --- |
| Opus 5.5 | 327 / 314 | −12% (−14…−10) | +4% (+2…+7) |
| Opus 5.6 | 146 / 146 | −17% (−19…−15) | +5% (+2…+8) |

Five minutes need the pings: 1,215 against 7 for the hour tasks, about $35 against $0.2. With them the cache rarely went cold: 10 rebuilds in 469 pauses of 5–55 minutes against 1 in 471.

## Deviations from the rules

- **47 windows, not 60.** Two of the three accounts stopped getting chain work by 2026-12-10. The interval already lies above 1.10, so more windows would not change the decision.
- **A weight for Opus 5.6, added after the data were seen.** The chain moved to it on 2026-12-21 20:02 UTC, and a dollar of it takes 0.53 of what a dollar of 5.5 took from the limit. One coefficient an account no longer fits (an error of 16 points against 2.7 with the weight). The Opus 5.5 windows need no such weight and give the same answer. The weight is Anthropic's holiday promotion, not the model: from 2026-12-21 19:00 UTC to 2027-01-03 paid plans' usage counts at half the rate. With that half taken out, a dollar of Opus 5.6 takes 1.05 (1.02–1.09) of what a dollar of 5.5 took over the whole trial, and 1.02 (0.99–1.05) against the last ten days of 5.5: the ratio drifts by as much from week to week, so no difference between the models is proven.
- The interim look of 2026-12-02 (18 windows) gave 1.13 (1.07–1.19); no decision was taken on it.

## Limits of it

One person's Claude subscriptions, one kind of work, two Opus models. Anthropic does not publish how the limit counts a cache write, and may change it.
