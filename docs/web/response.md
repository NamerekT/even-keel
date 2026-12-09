# How the page answers a press

A press answers at once, everywhere: a control shows its new value, a button shows it is busy, a dialog or a page opens. Nothing on the page may look as it did before the press while the press is still on its way, and nothing may look done before it is (BTN-2061).

## The rule

- **A control that writes at once** (a switch, a checkbox, a radio, a choice that saves without a save bar) goes through `useOptimistic` (`web/src/live/useOptimistic.ts`, the logic in `optimistic.ts`). The control shows the person's choice from the press; only that control is `aria-busy` while its command runs and until the state carries the value. Quick presses fold: one command per key is in flight, the last choice is sent after it. A refusal (`send` answers false, `useCommand` has already shown why) puts the saved value back. The hold ends when a *changed* state equals the wanted value, or 15 s (`OPTIMISTIC_LIMIT_MS`) after the answer: then the state's value is shown whatever it is.
  - `Switch` and `SwitchField` (`pages/settingsParts.tsx`) take `busy`, the key's `busy()`, as `aria-busy`. `useCommand` marks the pressed button `aria-busy` until the answer, but not a `role="switch"` one: its removal at the answer would wipe the switch's own mark while the value is still on its way (BTN-2063). `Select` (on its combobox) and `Segmented` (on its group) take `busy` the same way (BTN-2065).
  - A task card's pick (status, priority, the milestone of a tracker's own card) goes through `useCardPick` (`pages/useCardPick.ts`): `useOptimistic` whose write gets the value the field held before, the last landed pick's until the card is read anew, so a pick folded after another is not refused as a conflict with it.
  - Several fields sent as one command (the quiet hours: on, from, to, zone, "You are needed") are one key holding the whole value, so quick changes of different fields fold into one command with all of them.
  - On it since BTN-2063: unattended mode (Settings → Chain and the gear's menu), trimming tools (Settings → Sessions), the quiet hours and the notification text (Settings → Notifications), a project's "Send", the page banners' switches and a project's own choice of them, a profile's on/off switch. Since BTN-2064: a package's "By default" and "Install scripts" (Tools → Packages), a project's package switch with its reset to the default, a machine's switch in a project's pool (the tab "Machines" and the machine's settings tab), a machine's "Own settings". Since BTN-2065: a task card's status, priority and milestone, the languages of the setup's first step. A value read by the page itself rather than carried by the state (a project's pool, the machine page) is read again after the answer, and that read confirms the hold.
  - The projects picked in the joined machine's window are a dialog's own field: "Connect" sends them, nothing writes at the press.
- **Never `disabled={sending}`** on such a control. `useCommand().sending` is one flag for the whole form and goes off at the POST's answer, before the state: every field locks on a press, then unlocks showing the old value, and a second press may undo the first. Nor `disabled={editor.busy}` on a card's pick: it is the same for every field of the card. `optimisticGuard.test.ts` counts, per file, `Switch*`/`Select`/checkbox/radio tags with `onChange` and a `disabled` on `sending` or `editor.busy`; a draft its own button saves (a task's run) is in the baseline. A file may not go over its baseline, and a file that went under must lower it.
- **A button that starts an action** stays busy until the state shows the result, not until the POST answers. `useCommand` does it by itself since BTN-2066: the command's promise ends at the stream's `stateBuilt` mark of the build that serves it (`interface.md`, "The state stream"), so `sending` and the button's `aria-busy` last until the new state is on the page. `useLanding` and `useHold` stay for a result that comes later than that build: a command the service carries out afterwards (`chain/restart`), a save that may come `late` (`interface.md`, "Modals and busy marks").
- **A form with a save bar** stays as it is: its fields are a draft and the bar holds "Saving…" through `useLanding` (`settings-forms.md`).
- **A dialog's own fields** may lock while the dialog submits: nothing else on the page waits on them.
- **A dialog, a card or a page opens at once.** A lazy chunk shows a placeholder where it lands, never `Suspense fallback={null}` (`design.test.ts` refuses one); data it reads arrives into a skeleton or a loader in place (BTN-2067).
  - A lazy window falls back to `ChunkWait` (`web/src/ui/ChunkWait.tsx`, `chunkWait.css`): a modal of the window's size — `card` the task card, `window` the transcript and the chat, `wide` and `narrow` the dialogs, the first three the whole screen on a phone — with the loader and a close button; Escape, the cross and the backdrop close it as the window's own close would. Its styles are its own, since the window's come with the chunk. A view in the page's flow (Outside the chain) falls back to `Loading` in place.
  - The chats' window shares one boundary with the new-chat dialog: a chat started there keeps the dialog through its `startTransition` until the window's chunk is in; a chat opened from the list gets the placeholder.
  - The chunks of the task card and the transcript window (`pages/chunks.ts`) are fetched once the page is idle after its first render (`prefetchOnIdle`, `web/src/ui/prefetch.ts`: `requestIdleCallback` with a 5 s timeout, a 1.5 s timer where Safari has none), so their first opening seldom waits for the network. A failed fetch is dropped; a missing chunk after a new build still reaches the page's `vite:preloadError` reload.

## Where the time goes

Measured 2026-12-09 on a hub of about 1 MB of state, on loopback; Tailscale adds its round trips.

| Step | Time |
| --- | --- |
| POST of a command, answer `{ok}` (it runs `catchUp(true)` first) | 0.10–0.14 s |
| the next state frame: `broadcastSoon('state')` waits out `SOON_WINDOW_MS` (200 ms) when a frame was built just before | 0–0.2 s |
| building and serialising the state (`GET /api/state`, 1.0 MB) | 0.08–0.25 s |
| the stream's patch of a frame | 1–6 KB, parsed and drawn within one long task of ≤75 ms |

So the old value stays on screen 0.1–0.5 s after the answer, more over the network; the page's own drawing is not the cause. The first frame of the stream is ~925 KB and parses in 8 ms.

What BTN-2068 changed on the server:

| Step | After |
| --- | --- |
| the POST's `catchUp(true)` | skipped by commands that write only the hub's own settings and by `session/answer`, which catches up itself (`catchUpOf`, `docs/machines/pool.md`) |
| the next state frame | built at once after the command's answer (`EventHub.broadcastNow`, through `settleNow`, which also marks it with `stateBuilt` for the page, BTN-2066), never waiting out the window; the window stays for frames of background changes |
| building the state | what several fields read (each project's shown tasks, the runs, the trackers' views) is built once per frame instead of two or three times |

The live before/after numbers on the hub wait for its check (entry 435 of `docs/unverified/page.md`). A build over 100 ms logs one line naming its five slowest parts and the untimed rest, at most once per 10 min (`state: a build took … ms: …`, `src/diagnostics/build-parts.ts`): that line, not a guess, picks what to cut or cache next.

## Checking it

`?lag=<ms>` of `dev:fake` (`fake-states/stats-cards-updates.md`) delivers a command's state that long after its answer, as the hub's next frame does. With `?lag=600` the notifications table under "What and where" showed the new value 650 ms after the press before BTN-2061, and a second press within 80 ms was lost; with `useOptimistic` it shows in ~40 ms and two quick presses end on the right value. A plain command button (the chain's start and stop) stays `aria-busy` from the press until the state changes, ~600 ms later (BTN-2066).
