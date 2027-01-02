# Workflows, polling and the page

## This repository's workflows

`.forgejo/workflows/test.yml` and `.github/workflows/test.yml` both run two checks (BTN-699): `test` — the install, `npm run typecheck` and the unit tests — and `e2e`, `npm run test:e2e`, the end-to-end scenarios of `src/e2e/` (`docs/chain/e2e.md`). On GitHub `e2e` is three shards by file (`--shard=N/3`, `fail-fast: false`), each on its own runner beside `test`, and the unit tests are in two parts (BTN-2583): `test (browser)`, `npm run test:browser`, is the files that run on a real Chromium, and `test` is all the others, `npm test -- --mode no-browser`, without installing it. A file is in the browser part when it imports `testEngine` or `launchEngine` of `src/browser/engine.fixture.ts` (`needsBrowser`, `scripts/vitest-scope.ts`), so a new browser test gets there by itself; one that reaches the engine another way fails in `test` for want of Chromium. `test (Postgres)` runs the same files as `test` with the state database in a Postgres 15 service (BTN-2161, [`../storage/tests.md`](../storage/tests.md#the-tests-on-a-postgres-btn-2161)). `npm test`, `npm run test:changed` and the macOS night take both parts. On Forgejo it is one job: the instance's one runner takes one job at a time, so shards would only queue ([`verified/ci.md`](../verified/ci.md)).

Pushes and pull requests are checked on GitHub only: a run there takes ~3.5 min, the same check on Forgejo 8–10 min plus the queue behind other repositories. Even Keel's own project has `ci.kinds: ["github"]`, so the verdict on `dev` and the fix of a red one come from GitHub. The Forgejo workflow keeps the two jobs, one after another, but runs only by `workflow_dispatch`; the file stays because without `.forgejo/workflows` Forgejo would run `.github/workflows` on push. The maintainer's service is rebuilt by `commands.afterGreen` after GitHub's green (`docs/service.md`); a `git sync` of `dev` by hand rebuilds it the same way ([`layer.md`](layer.md), "A push by hand"), and the Forgejo panel stays without a "waiting for a run" line.

The nightly workflows below are read as "The nights" and "The release gate" say.

- **"Real CLIs"** — `.github/workflows/cli-e2e.yml` (BTN-572, BTN-784, BTN-818), every night at 02:30 UTC and by hand, on `ubuntu-latest`. It runs the chain's scenarios on the checked CLIs with a scripted model (`docs/chain/e2e-cli.md`), one job per CLI — `opencode`, `claude`, `claude-sdk` (the same CLI on sessions of kind `sdk`), `codex`, each its own `src/e2e-cli/<cli>.test.ts`, a red one not stopping the others. Each job keeps the checked copies its file fetches in the Actions cache, the whole `.temp/e2e-cli/` (`claude-sdk` needs the CLI's `claude/` and the SDK's `claude-sdk/`), keyed by the job and the file that holds its checked version (`src/opencode/adapter.ts`, `src/claude/adapter.ts`, `src/codex/version.ts`).
- **"Latest CLIs"** — `.github/workflows/cli-latest.yml` (BTN-888), at 03:30 UTC and by hand. The same scenarios on the latest Claude Code, Codex and OpenCode (`docs/chain/e2e-cli.md`). Equal latest and checked versions skip successfully; discovery errors fail. It leaves out SDK sessions, which always use the checked version, and does not join the release gate: a red night is a prompt to check a CLI version.
- **"Tracker contract"** — `.github/workflows/trackers-e2e.yml` (BTN-470), at 03:00 UTC and by hand. The tracker adapters' contract on live trackers ([`docs/trackers/link.md`](../trackers/link.md#contract-tests-on-live-trackers-btn-470-srce2e-trackers)), its stands from the secret `TRACKER_STANDS`, joining the tailnet first when the Tailscale secrets are set. The night skips the Huly stand, up only on demand; its run by hand with `on_demand` is "Huly contract" (`scripts/huly-contract.sh`, BTN-1489).
- **"macOS"** — at 02:10 UTC, and on pushes ("macOS" below).

### The nights

GitHub fires a schedule only from the default branch, `main`, and starts it only once the workflow is there: a new nightly workflow runs from the first release that has it. So a night checks out `dev`, and its run is listed under `main`, which no project's watch reads: a red night files no fix, stops no session and holds no release. It is an early warning about the next version; GitHub mails its failure to whoever last changed the schedule. A run by hand checks the branch it is started on and counts in that branch's verdict like any run of its head: a red one on `dev` is a red `dev` and files the fix.

**The night runs `main`'s steps on `dev`'s code.** A preparation step added to a nightly workflow on `dev` — like its flags and `timeout-minutes` — does nothing at night until a release brings the file to `main`. So what `dev`'s tests newly need, its code brings itself: `test/browser-engine.ts` installs Chromium on a GitHub runner that lacks it (BTN-2685).

### The release gate

`npm run release-checks` (`scripts/release-checks.ts`, EKR-252) lets a release out only when "Real CLIs", "Tracker contract", "macOS" and "Huly contract" are green **on the released commit itself**, from whichever branch it comes. `publish.yml` runs it on the tag's commit before `npm publish`; by hand it takes a commit, `HEAD` by default. Before it the last runs on `dev` decided: a test of the next version's code held a patch that did not have it, and a green `dev` said nothing about a release branch.

- **`npm run release-checks -- --start`**, a step of a release (`docs/releases.md`), starts on the checked-out branch what its head lacks, and runs again the jobs of a run that was cut off. The branch has to be on GitHub at the same commit. "Huly contract" goes last, through `scripts/huly-contract.sh`, and is waited for; the others go on by themselves.
- **What counts.** The run started last (a re-run counts by its new start), by hand or of a push. A night does not: it is listed under the commit of `main` and checks `dev`. Neither does a green push that skipped its tests, of Markdown alone or of a commit already green: the script looks for a `Run npm ci` step that ran, so a last commit of Markdown needs a "macOS" by hand, which `--start` gives.
- **Cut off is not red.** A run that is not green yet has no failed job got no Mac or was cancelled; `--start` runs the rest of it. A red one is not started again by the script: it takes a fix on the branch, or a re-run by hand when the code is not to blame.
- A check with no run on the commit holds the release.

### Action dependencies

Third-party actions (`tailscale/github-action`, `mxschmitt/action-tmate`) and every action in `publish.yml`, which can publish through npm OIDC, are pinned to full commit SHAs with the release version in a comment. Resolve a pin from the action's own repository; keep it pinned when updating. Other `actions/*` references still use major-version tags.

`.github/dependabot.yml` checks `github-actions` weekly and proposes version updates, including SHA pins, as pull requests against `dev`; npm version updates are outside this configuration. Review and merge these through the release workflow, without automatic merging. GitHub reads the configuration from its default branch (`main`), so it starts working only after the release that brings the file there. `target-branch` applies to version updates; security updates still use the default branch ([Dependabot options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#target-branch)). The first update PRs came against `dev` as described ([verified](../verified/ci.md)).

### macOS

`.github/workflows/macos.yml` (BTN-730) runs on pushes to `main` and `release/**`, every night at 02:10 UTC and by hand, on `macos-latest`, a cheap layer before a live run on a Mac (BTN-312). A run by hand may take `macos-15-intel` instead (the input `runner`: `gh workflow run macos.yml --ref dev -f runner=macos-15-intel`) when GitHub's arm64 runners are short and no job is taken; its green counts for the release gate like any run by hand:

- `test` — install, typecheck, the unit tests without the browser (`npm test -- --mode no-browser`);
- `test (browser)` — the unit tests on a real Chromium, `npm run test:browser`, split off as in `test.yml`; on `macos-15-intel` with `--maxWorkers=1`, where several engines at once failed twice as many tests (28 of 469 against 14);
- `e2e` — three shards as in `test.yml`;
- `service` — `service/install.sh` as the runner's user with `EVEN_KEEL_PORT=4799` in the checkout's `.env`, the agent `local.even-keel` in `launchctl list`, `GET /api/state` polled for up to 120 s, then `service/uninstall.sh` and the agent and its plist gone; on a failure the job prints `launchctl print` and the log's tail.

Each job skips its work on a push of Markdown only and on a commit already green, as below.

- **`dev` gets a night, not a push check.** GitHub's Mac runners are scarce in the day: between 14 and 21 UTC a quarter of the runs had a job no runner took (`ci.notTaken`) and the p90 wait for a runner reached 10–12 min, while overnight almost none did ([`verified/ci.md`](../verified/ci.md)). A Mac run on every push held each verdict of `dev` and filed fixes for flaky jobs. A break for the Mac now shows the next morning, with the night's commits to search instead of one push.
- **The night's unit tests go in a random file order** (BTN-2341), to find what one test file leaves for another: on a schedule both unit test jobs get `--sequence.shuffle.files` and the run's number as the seed, so a re-run of a red night keeps its order. The end of the failed step names the seed and the command that repeats it; how to find the two files is in [`tests.md`](../tests.md#sharing-a-worker). Pushes and runs by hand keep the usual order. `already-green` and the check for Markdown skip only pushes, so every night runs the tests, on new code or not.
- **A red Mac makes `main` and `release/**` red.** On their pushes the GitHub adapter takes every workflow run of a commit (`githubActionsSource`, `verdictOf`), so a red run of this workflow files a fix and stops the session mid-turn, as a red `test.yml` does, and a run at work keeps the verdict pending, so `commands.afterGreen` comes as late. The ceiling (`timeout-minutes`) is 45 for `test (browser)`, 40 for `test`, 30 for `e2e`, 20 for `service`: an Intel runner may be one and a half times slower than the one before, on it `test` took 25 minutes and the browser's tests one file at a time about 35 (2026-12-28).
- **A slow minute is not a red run; a real failure is** (BTN-1578). The Mac runner is slow at random, and a timed-out test used to stop a session and file an empty fix. The `e2e` step and the unit test steps of both jobs set `E2E_SLOW_RUNNER: 2` (`test/slow-runner.ts`; the unit tests since an Intel runner timed out a different one on each of three attempts):
  - `vitest.config.ts` doubles the default `testTimeout` and `hookTimeout`, and every own timeout of `src/e2e/` goes through `scaled(…)` (a test holds it);
  - `retry: { count: 1, condition: TIMED_OUT }` runs once more only a test whose last error is vitest's `Test timed out in …` or `Hook timed out in …` — its own timeout or a `beforeEach`/`afterEach` past its own. An assertion, an exception or a harness wait that ran out of the service's time (`e2e: … did not happen`) is not retried: such a test is red on the first attempt with its error in the log. A `beforeAll` past its timeout fails its suite and is not retried; `src/e2e/` has none;
  - a test that passed only on the retry stays in view: a `RETRIED file > test: Test timed out in …` line at the end of the step's log, a count in the verdict line and `retried` in `.temp/vitest-last.json` (`docs/chain/e2e.md`, "Reading a failed run").

  Linux, Windows and a developer's machine do not set the variable: no retry, the timeouts as written.
- **Manual runs** (`workflow_dispatch`, with a `debug` input that opens a `mxschmitt/action-tmate` shell at the end of `service`, open only to whoever started the run) check the branch they are started on.

### A push of Markdown only

A push that changes only `*.md` outside `plugins/` skips the install, the typecheck and the tests, on any branch a workflow runs on for a push (`test.yml`: `main`, `dev`, `release/**`; `macos.yml`: `main`, `release/**`). `scripts/ci-code-changed.sh`, the first step of each job, diffs the commit before the push (`github.event.before`, fetched at depth 1) with the pushed one, and the later steps run on `code == 'true'`. The run itself still happens and comes out green in seconds. A `paths-ignore` filter would not do: Even Keel waits for a run of every commit it pushes, and a push the CI never takes holds the next launch for `STUCK_MS` and then goes to the project's own check. A pull request, a manual run, a new branch or a `before` the runner cannot fetch run everything.

The cost: the skip trusts the commit before the push. If that one is red and its verdict is never read — the chain stopped waiting for it after `waitMinutes`, then pushed Markdown over it — the push of Markdown comes out green, and the break shows up at the next push with code.

### A commit already green

A push of a commit the same workflow already passed runs no tests (EKR-90): `main` gets no commits of its own, so a release's push of `release/v<x.y>` or `dev` to `main` is a commit that passed on its branch, and so is one branch fast-forwarded to another's commit. Mac runners are scarce ("macOS" above), and `macos.yml` alone is six jobs.

`test.yml` and `macos.yml` start with `already-green` on `ubuntu-latest`: `scripts/ci-already-green.sh` asks `actions/workflows/<file>/runs?head_sha=<sha>&status=success` with the job's token (`permissions: actions: read`) and sets `green` if a run other than this one is there. The other jobs have `needs: already-green` and run only when `green` is not `true`; skipped, they leave the run `success`, which the verdict takes as green (`verdictOf`).

- Only a push is skipped: a pull request, a manual run, an API error run everything.
- A run of the commit from a pull request does not count — it checked the merge with the base, not the commit — nor does one still going or red.
- Two pushes of the same commit at once both run in full: neither has a green run yet.
- Each workflow asks only for its own runs, so a red `macos.yml` beside a green `test.yml` makes the next push of that commit run `macos.yml` again.

Not yet seen on a real push: [`unverified/ci.md`](../unverified/ci.md#a-commit-already-green-pushed-again-ekr-90).

## Polling

Terms: a *push* is a move of the watched branch's ref; the *late watch* (`ci[<project>].late` of the chain state) keeps watching a push the chain already left unchecked, so a verdict that comes later still counts.

### When the API is asked

`src/service.ts` ticks every watch every 5 s (`CI_TICK_MS`). A tick reads the remote-tracking ref `refs/remotes/<remote>/<branch>` locally — `git push` and `git fetch` (including Even Keel's own `git sync`) move it — and asks the API only when:

- it has never asked (startup);
- the ref moved since the last tick — a push; then for `PUSH_WINDOW_MS` (10 min) until a run of that commit, or one created after the push, shows up;
- a run is unfinished — every `POLL_MS` (15 s);
- the last call failed — every `ERROR_RETRY_MS` (60 s);
- the chain asked for a fresh look (`CiWatch.want`, EKR-88: a fix session found nothing to fix and may have rerun the red commit's runs) — every `POLL_MS` for `WANT_MS` (2 min) after the last ask; the chain asks again on each step while it waits. It also asks once it starts awaiting its own push (`MainCheck.pushed`): a machine elsewhere pushed it, and the own checkout left off main fetches nothing, so the ref never moves and the commit, unpolled, would pass `STUCK_MS` later for one no runner took.

The ref is read from the files without spawning git (`remoteHead`, `src/git/remote-head.ts`, BTN-1478): the loose ref, then `packed-refs` (parsed again only when its inode, mtime or size changes), in the common folder of a linked worktree. A spawn holds the event loop for tens of milliseconds on Windows, and every watch reads its ref every tick. Git answers when the files cannot be trusted: no `.git` of its own, a reftable store, a symbolic or unparsed ref, an unreadable file.

A finished run's jobs are not fetched again. GitLab goes through the same `SharedSources`, `POLL_MS` and hidden-CI rules as the other forges.

### What a push brought

What each push of the history brought is read from the project's checkout (`readBrought`, BTN-1586): `git log --format=%P%x09%s <previous push's commit>..<push's commit>`, at most `TASK_COMMITS` commits, the previous push being the next older one of another commit, a run by hand skipped.

- The tasks of the current push are the ids in all those subjects (`CurrentRun.tasks`, what the chain and the fix task name); the subjects of the commits that are no merges go to `CiView.brought` by the push's commit.
- A range is read once and kept while its push is in the history; one git cannot read — the commits not fetched yet — is asked again at the next poll.
- The oldest push of the history has no previous one: its tasks come from its own commit (`-1`) and it has no `brought`.

### Stuck, and a busy runner

`STUCK_MS` (2 min) is when a queued run or a push without a run is called stuck. A CI the project's `ci.kinds` do not name (BTN-707; `CiWatchDeps.counted`) is polled for a push all the same, so a run started by hand shows up, but the push is never shown as waiting for a run or stuck: its workflow may run only by `workflow_dispatch`, as this repository's Forgejo one does.

GitHub Actions and GitLab.com runs start within a second; a self-hosted forge with one shared runner can keep a run queued for minutes while it builds another repository ([`verified/ci.md`](../verified/ci.md)). Two things cover it (BTN-719):

- **A busy runner.** A queued run is not stuck while the runner is busy (`runnerBusy` in `src/ci/verdict.ts`): a run of the same repository at work, or one of any repository the service watches whose CI is of the same kind on the same host (`verdictOf`'s `neighbours`, every watch of every project, counted or not).
- **The late watch.** A push the chain left unchecked because a CI said `ci.notTaken` stays watched: a run taken later decides it — green as any green, red files the fix as any red `main` — until the chain's next push of the project, or `LATE_MS` (an hour) past the push or the latest rerun of its runs; while a rerun for want of a runner is still to come, as long as `RUNNER_WINDOW_MS` (24 h) from the push. The watch is in the chain state, so a restart keeps it. While it waits the chain asks for a fresh look on each step (`CiWatch.want`), so a rerun of a finished run is seen. The same watch holds a push left unchecked because the CI did not answer (EKR-136) — a request timed out while its run was under way, as GitHub's API does a few times a day: once it answers again, its verdict decides as above, and the panel says the CI did not answer instead of no runner took it (`MainCiView.late.unanswered`). A failed call is still retried every `ERROR_RETRY_MS`; the fresh look does not hurry it.

### A run no runner took

A run no runner took can also come back finished, as a failure. GitHub cancels a job no hosted runner took for about 15 minutes ("The job was not acquired by Runner of type hosted even after multiple attempts": the job's `conclusion` is `cancelled`, its `runner_name` empty, no steps) and then closes the whole run as `failure`; when `macos-latest` runners ran short, this stopped a session and filed an empty fix twice (BTN-761).

- The adapter marks such a job `CiJob.notTaken`. GitLab drops a job no runner took within an hour as failed with `failure_reason: stuck_or_timeout_failure` and no `started_at`, and fails the pipeline — inside the hour of `LATE_MS` — so its adapter marks such a job too. Forgejo has no such outcome within the hour: its job waits for a runner until `ABANDONED_JOB_TIMEOUT` (a day by default) and is then cancelled; its adapter sets no mark.
- `CiWatch` reads the jobs of every failed run of its history once (the current run's jobs are reused; a run that ends anew — a rerun keeps the run's id — is read again; jobs it cannot read leave the run failed and are asked again at the next poll) and marks the run `CiRun.notTaken` when every job that did not pass or was skipped is such a job (`failedUntaken` in `model.ts`).
- `viewVerdict` does not count a marked run as red, and does not take a commit whose runs are over for green while one of them is marked: the commit says `ci.notTaken` and goes to the late watch, and a rerun of the same run gives the real verdict. A run where any job really failed stays red. A marked run is also left out of the median.
- PR mode's poll reads its own runs (`reviewDeps.check` in `src/review/wiring.ts`) and drops such a run of the pull request's head too (BTN-778): after `readFailure` read the jobs of a failed run the session was not told of, a run `failedUntaken` holds for gives no `ci` feedback, and its `failedKey` is kept for that pull request so the next polls neither read its jobs again nor pass it on; a rerun that ends anew is read again, and the keys go when the run leaves the polled list or the pull request is merged or closed. Jobs that cannot be read leave the run as a failure with its link alone. `outcomeOf` skips a run marked `CiRun.notTaken` as well.

**The reruns** (BTN-2683, `RunnerRetries` in `src/chain/runnerretry.ts`, stepped after the watches on each CI tick). A marked run is rerun with `CiWatch.rerun`, so green jobs stay green. Where: `ci.rerunFailed` on with the guard, a CI the project's `ci.kinds` count, one that can rerun through its API (GitHub, GitLab). Which runs: of the watched branch's last commit only, started by a push or by hand (`schedule` and `pull` are left), ended less than `RUNNER_WINDOW_MS` ago when first seen.

- **Times.** `RUNNER_PAUSE_MS` (15 min) after the run ended, at most `RUNNER_ATTEMPTS` (10) times. A rerun waits for a history read made after its due time, so a run rerun by hand or by `release-checks --start` is seen under way and counted, not started twice.
- **Held** while the chain still waits for the verdict on that commit, so the wait grows by nothing; a commit whose own rerun of a real failure is awaited is not held. A real failure keeps its one rerun (below in [`main-ci.md`](../chain/main-ci.md)): these reruns do not spend it.
- **Records.** `ci[<project>].retries`, by `<CI url>#<run id>`: one per run however many projects watch the repository, the last 20 per project. A newer commit ends one (`superseded`).
- **Failures.** A refusal (`ci.rerunDenied`, or `ci.rerunUnsupported`) ends it with one warning event `eventLog.ciRunnerRerunFailed`; another error counts as an attempt and is tried again after the pause.
- **The page** gets `CiView.retries` by run id; the card says which attempt is to come and when, or why none is (`runnerText` in `web/src/ci.ts`).

### A queued run with jobs at work

Two GitHub traps:

- GitHub sets `run_started_at` when the run is created, before a runner takes it, so a queued GitHub run has no start.
- GitHub keeps a whole run `queued` while any one of its jobs waits for a runner, though the others run or are done (BTN-1576: a macOS run with four jobs over and one at work, only `test` waiting, and the chain called the push unchecked).

So the run's own status is not trusted alone: `CiWatch` reads the jobs of every run of the current push, and `runOfJobs` (`model.ts`) makes a queued run with a job at work or over (not skipped, not given up for want of a runner) `running`, its start the first job's; the history takes the same run. The verdict then waits for it however long, and `ci.notTaken` and the panel's "no runner takes it" stay for a run none of whose jobs got a runner. The adapter gives a job GitHub calls `queued` its `created_at` as `CiJob.waitingSince` (`waiting` and `pending` wait for an approval or a concurrency group, not a runner), and the panel names each job of a run at work that has waited `STUCK_MS` or longer — "test waits for a runner for 8m" (`waitingJobs`), a quiet hint, not the stuck warning. Forgejo and GitLab are expected to sum a run's status from its jobs with one at work first, so the same mixed run should be `running` there already (read from their sources, not checked live); `runOfJobs` covers them all the same, and their adapters set no `waitingSince`.

## Forgejo traps

Checked on Forgejo 16.0.3 (`+gitea-1.22.0`) and code.forgejo.org (17.0-dev):

- With `REQUIRE_SIGNIN` the API is closed without a token.
- The profile's check is `GET /api/v1/user`: a token without the `read:user` scope gets 403 there (`CredentialsRefused`), even when it reads the runs.
- `limit` without `page` is ignored and the whole history comes back — hundreds of MB of `event_payload`. Always send `page=1`.
- Runs and jobs exist, steps do not: the panel lists Forgejo's jobs and links the run page for the steps. A job's times come from `/actions/tasks` (`run_started_at`, `updated_at`) by its `task_id`.
- An unset time is the zero time of Go or of Unix (`0001-01-01`, `1970-01-01`): read as none, and a run's start falls back to `created`.
- The web path of a job's log, `/<owner>/<repo>/actions/runs/<index>/jobs/<n>/logs`, does not take a token (404), and the run number in the page's URL is not the run's id: the log is read through the API ([`layer.md`](layer.md), "The contract"). The whole run's zip at `/actions/runs/<id>/logs` is not used.

## The page

`state.ci` maps a project key to its `CiView[]`. The fake: `?ci=…` in `docs/web/fake-states.md`.

### The badge

The badge (`web/src/pages/CiChip.tsx`, `ci.css`) is the first tab over the side column of the project page, or follows the chain buttons in the project head where there is no column. Its dot is the worst level of the project's counted CIs (`web/src/ci.ts`, `countedViews`; all of them when none is counted), and a running run adds its clock. It opens the side panel at `#ci` (`CiPanel`), a card like the backlog's and the settings', with a framed block per CI (BTN-323).

### The block of a CI

The block's head is its lamp, kind, remote and a quiet ↗ to all runs; the API's health and when it was checked are the lamp's tip. In view are an error, a stuck or push note and the current or last push (BTN-613). The notes come and go through `FoldSlot`, and a new push glides to its height (`Push` in `web/src/pages/CiRuns.tsx`, `useHeightGlide` by the commit), so the blocks under it do not jump (BTN-2236).

- **A push, not a run** (BTN-828). One push of GitHub starts several workflows with numbers of their own (Tests and macOS on one commit), and the verdict waits for all of them. `CiView.current` is `CurrentRun {commit, title, manual, tasks, runs}`: every run of the newest push (`pushKey` — the commit, a manual run on its own), each with its jobs. The push's state is `pushStatus` (a red run decides, then one at work, then the queue) and its time is that of `leadRun`, the run that ends last.
- **The head of the push.** A status chip only while it is queued or running, then what the push brought (`pushLabel` over `CiView.brought`, BTN-1586): the task keys of its commits, each a link to the task, else the first commit's subject and "+N", "sync" for a push of merges alone, the top commit's title when `brought` has no key for it (a manual run's title is its workflow). The whole line links the run, its tip is the list of commits — so that a push topped by a merge of another machine's work does not read "Merge remote-tracking branch 'origin/dev' into dev".
- **The strip under it.** The commit, the run's number and workflow when the push has one, the events (push, pull request, by hand, on schedule) and who pushed it, split by short dividers; the time apart at its right — "usually 3:10" while queued, a meter "elapsed / usual" while running (amber past the usual), once over the length after a clock ("took 3:12" its tip) and "26 min ago" as two cells (BTN-1378); then the tasks of the push as chain keys when the line above does not name them already, a fix of `main` as a purple tag.
- **Who pushed** (BTN-707): "pushed by the chain" after a task or "pushed by hand" ([`layer.md`](layer.md), "A push by hand") — `MainCiView.pushes`, the latest 50 pushes the service saw, in memory only. A fix of `main`, whose purple tag already says it, has no such segment.
- **Several workflows.** A push of one workflow keeps that run's jobs under it; one of several has a row per workflow — dot, name, number as a link to the run, its own meter — with the workflow's jobs folded under the row, open when it is red. The usual length is per workflow, one median of Tests and macOS would mislead both, and within a workflow per set of jobs that ran (below).
- **The usual length of a run** (BTN-1869) is `CiRun.usual`, set by `CiWatch` on each run still going: the median of the finished runs of its workflow in the history that ran the same jobs, a skipped job not counted (`usualLength`). One workflow can hold two kinds of runs — a gate job that finds the tree already checked and skips the tests ends in seconds, a run of the tests takes minutes — and a median of both would put a full run's meter long past its end. A job of the run at work or done must have run in the past runs compared, a skipped one must not; a queued one, or one not listed yet, may go either way. Of the job sets left — or of all, when none is left — the one with the most jobs wins: a long wait that ends early reads better than an overflowing meter. The same `usual` picks the push's `leadRun`. The jobs of a finished run that went to the end are read once a run (by `failedKey`, beside those of failed runs for `notTaken`), and only while a run of the same workflow is going; a finished run carries no `usual`, its line shows only its length.
- **Runs that are not red.** A run with `notTaken` (failed only for want of a runner, BTN-761) is a grey dot and "no runner took it, waiting for a rerun", as the verdict reads it. A queued run whose runner is held — by a run of its own repository or, on a self-hosted forge, of a neighbour of the same kind on the same host (`busyRunner` of `verdict.ts`, set by `ciViews` of `wiring.ts` into `CiView.busy`) — says "runner busy: <repository> #<number>" instead of a bare "queued".
- **Not counted.** A CI outside the project's `ci.kinds` (`CiView.counted` false) is marked "not counted", its lamp grey and still, and stands after the counted ones.
- **A mirror.** A later CI whose current run has the first one's commit and the same finished status — the same push seen by a second forge — is one line: lamp, kind, remote, "same commit" and the length after a clock (`MirrorTime`); it opens into its whole block.

### Jobs and history

The jobs (each job's steps folded under it, open when the job failed or is the only one; a job without steps from the API has a ↗ to the run page) and the history are folds with their statuses as dots in the label; a red run opens its jobs.

The service keeps the last `HISTORY` (20) runs, and the history groups them by push (`pushesOf`). A row is the push's dot, commit, what it brought as the head says it, a dot per workflow when there are several (its name the dot's tip), length and when. The state, events, who pushed it and run numbers are the row's tip — "Status: green", "Event: push", "Pushed: by the chain", "Runs: Tests #41, macOS #186" a line each, then "Commits:" and what it brought (`pushTip`). A manual run is a row of its own. The history shows one portion of pushes under the list foot ([`design/lists.md`](../design/lists.md)); opened on a fix (`#ci/<fix>`), it opens on its own, as far as the marked push.

### What the chain waits for

What the chain waits for on `main` is said in the card it concerns (BTN-829, `web/src/ciHold.ts`). `chainHoldOf` takes the chain's `ciWait` — the CI's verdict, the project's own check (`local`) — or, without one, the late watch (`MainCiView.late`, BTN-719, with the time it ends). `holdPlace` puts the line under the commit strip of the counted CI whose push is at that commit, else beside the "pushed, waiting for a run" hint, else apart at the top of the first card, naming the commit. A card that carries the line never folds into a mirror. A wait for the commands after green has no line of its own (their row says it), and the fix of another project's red `main` is left to the chain's own line.
