# Chain: a keep-warm ping (BTN-437, `src/sessions/keepwarm.ts`)

The touch that neither stops nor writes: a fork of the session reads its cache, and the session itself is only read. What the fork is, its flags, the page, the timing and the memory over a restart are in `docs/sessions/cache.md`, "Keep-warm"; here is whom it pings and what keeps it safe. The numbered exceptions named below are those of [`exceptions.md`](exceptions.md#the-list).

- **The setting.** "Keep the cache of a waiting session warm, hours" (`keepWarm`, Even Keel's own, 2 by default, 0 — off). A check every 5 s (`KEEP_WARM_TICK_MS`) reads only facts in memory.
- **Whom** (`warmTasks`), only on an agent with `Agent.warm` (Claude Code, Codex):
  - the current task's session of each unpaused, unhalted chain not waiting on a limit — unless the task is starting or being moved (`starting`), or its limit is not handled yet or plans a handoff. A temporary error scheduled for a resume stays eligible, and so does the new session of a handoff after a limit (`limit.acted: 'relay'`, BTN-1507);
  - the session a red main stopped mid-turn (`chain.interrupted`, per lane) while its chain waits for the fix, unless the task was skipped or released since (BTN-1616): the chain resumes it once the fix is judged. A red fix that gives it back (`giveBack`) makes it the paused chain's current task, no longer pinged. Its page view is finished, so the check finds it by its task and session (`viewOf`);
  - the live session of each task whose pull request is open in such a chain's project.
- **When not** (`warmStep`, from facts read anew each check: the transcript's cache window, mid-turn, an open call, a turn ended on a background job, a resume or handoff hold, a limit lamp): while a model request of the turn is in flight, while the session is resumed or handed over, on a limit, or when the cache is already cold.
  - A turn ended on a background command or agent is busy for the chain but has no request in flight, so it is pinged like a waiting one (BTN-1507).
  - A turn waiting on a tool call's result — a long build or test run — is pinged like a waiting one where its agent's fork reads such a session (`Agent.warmsOnTool`: Claude Code, `--bg` and SDK, EKR-142). Codex is not: its turns wait for their end.
  - A session stopped for the fix of main may have a transcript ending on an open call (`WarmFacts.stopped`): it is pinged only where its agent's fork reads such a session or its turn had ended, so a Codex one is left to cool.
  - A session waiting on an `AskUserQuestion` is pinged like any other (its fork sends the session's own prefix, BTN-705).
- **How early.** 5 minutes before an hour or a half-hour cache (Codex's) ends, 90 s before a five-minute one; as the update process is about to stop the service, at once for every cache that would go cold within 4 minutes (`KeepWarm.ahead`, BTN-1527).
- **Ceilings.**
  - `keepWarm` hours since the session's last answer;
  - the break-even (`BREAK_EVEN`): 20 pings of an hour cache, 12 of a half-hour or five-minute one, counted at a cache read of 0.1× the input price (cheaper on some models — why the ceiling stays is in the constant's comment);
  - a ping that read under 90% of its prompt from the cache turns pinging off for that session until a restart, and so do three failures in a row for a non-transient reason (`MAX_FAILURES`; an answered ping resets the count). A fork that ended on a tool call but printed its usage counts by that usage. An overload refusal skips that ping only.
- **For the chain** a ping that read the cache is the session's last warmth (exception 1): an answer, PR feedback or the end of a main fix an hour after the last answer still goes by `--resume` if pings kept the cache since.
- **What is seen of it.** No transcript; the page learns of the pings from the machine (`KeptWarm`, EKR-143), Tally from `warm_pings` (BTN-1413), and the service log has a `keepwarm:` line per ping. The series is in memory and taken again after a restart from the hub's `warm_pings` (`KeepWarm.restore`).
