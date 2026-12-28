# How to write a test here

Every rule below stands on a bug or a red run of this repository, its task in brackets. The numbers are from the two audits of December 2026: 59 product bugs of v0.5 (BTN-2288), and the red runs and leaks since the workers became shared (BTN-2289). A new rule needs a finding of its own; what a machine can check becomes a check, not a line here.

Which runs a merge waits for is in `CLAUDE.md`, "Tests"; the end-to-end scenarios and how to read a failed run in [chain/e2e.md](chain/e2e.md); what tests keep on disk in [storage/tests.md](storage/tests.md).

## Which check for what

43 of the 59 bugs sat in a file with a test file of its own. The test was there and looked at something else, so first ask which check can see the change at all.

| What changes | The check |
| --- | --- |
| Logic: the chain's order, a status, parsing | a unit test |
| The same rule for a task, a fix, a carry and a chat | one unit table over all of them |
| Wiring in `src/service.ts` | no unit test loads that file: move the logic into a module with a test, or add a case to a scenario of `src/e2e/` that starts on settings other than the defaults (BTN-2199, BTN-2298) |
| Several parts of the chain over time: a machine refuses, an answer comes late, the hub restarts | `src/e2e/` (BTN-2120, BTN-2187) |
| Layout | `npm run shot` at 390 px with the longest text ([web/screenshots.md](web/screenshots.md)); a unit test sees no sizes (BTN-2115, BTN-2269) |
| Motion | a frame-by-frame recording in a real browser (BTN-2101, BTN-2277) |
| A phone's gestures, selection and keyboard | a real phone (BTN-2117, BTN-2125) |
| What an agent's CLI or a model does with what we send | a live check. A unit test holds only what we sent (BTN-2154, BTN-2194) |

What could not be checked live goes into `docs/unverified/`, as `CLAUDE.md` says.

## What to check

- **The result, through the way a person or a caller takes.** Mount the component, press, look at the page. The functions around the search bar were tested, yet the down arrow could be cut off with every test green (BTN-2296).
- **With the parent, when a window, a queue or an event comes from outside the component.** A photo's `close` reached the chat it was opened from (BTN-2276); a line waited in a queue its page provides (BTN-2165). A notification is followed from the event to its closing (BTN-2156).
- **Every field of a request with a value that is not the default**, and every optional dependency given: a branch behind a missing one never runs. `serverFixture` (`test/server.fixture.ts`) gives them all (BTN-2297).
- **Only the fields the test is about.** `toEqual` on a whole server answer or settings object made 14 of the 20 tests that went red from a correct change: somebody added a field. Use `toMatchObject` or pick the fields; compare the whole only where the set of fields is the subject, as in `src/settings/golden.test.ts` (BTN-2289).
- **"Does not" and "everyone else gets 404" with the reason beside it.** Four bugs were held in place by a test that asserted the wrong behaviour (BTN-2050, BTN-2180, BTN-2189, BTN-2194), and a fifth by a 404 nobody had questioned (BTN-2201). Without a reason to write down, find out whether the behaviour is wanted before pinning it.

## The cases that get forgotten

Go through this list before calling a test complete:

- **The same thing twice**: the same tool call asked about again (BTN-2136).
- **The other order**: facts from two places come either way round, so test both. A new scenario that is red every other time is a bug, not a flaky test (BTN-2135).
- **Late, or already over**: an event that arrives after its question was answered (BTN-2060).
- **While something else is running**: an answer to a skipped task when the chain is on another one (BTN-2187).
- **An action that leaves no trace** where the code waits for one: Allow and Deny write nothing into the transcript (BTN-2131).
- **One source ahead of the other**: a model the account lists before the catalog has it (BTN-2227).
- **The other kinds**: a rule written for a task that a fix, a carry or a project chat needs too. Use one `it.each` over the kinds (BTN-2056, BTN-2201, BTN-2229, BTN-2270).
- **Text that is not Latin** (BTN-2036) and **data of a newer version** (BTN-2019).

## Stand-ins

A stand-in is right for what is slow, paid or random: a CLI, a tracker, the clock. It hides a bug when it is tidier than the real thing.

- **Feed the raw record, not a ready intermediate form.** Give the transcript line as the CLI writes it, or a sample from `test/fixtures/cli/`, and let the real parser run. A hand-made feed line kept the line breaks the real one loses (BTN-2196); a hand-made error lacked the provider's nested answer (BTN-2118).
- **Give the empty and the late state too.** A signed-out account has no e-mail (BTN-2116); a saved draft is read after the first frame (BTN-2128).
- **An assumption about someone else's program is not proven by a stand-in that shares it.** Take a sample or check it live (BTN-2194).

## A test for a bug

Write it before the fix and see it fail for the reason in the bug report, not for a missing import or an empty stand-in. When a test of that place already exists, find out why it stayed green: it may assert the bug itself (BTN-2050, BTN-2180), and then it is corrected, not joined by a second one.

A chain bug found live also gets a scenario in `src/e2e/` when the scripted agent reproduces it ([chain/e2e.md](chain/e2e.md), "Which files to run").

## Sharing a worker

Most files share a worker with their neighbours ("The unit suite's speed" below), so what one leaves behind can fail another, in some other task. `test/shared-worker.ts` cleans up the known things; the rest is the file's own business.

- **Do not count on a module's shared object being empty.** Make an instance of your own, or check without the order (BTN-2245).
- **Put back what you set** with `Object.defineProperty` or a plain assignment, in the same file: Vitest undoes only `vi.stubGlobal`, `vi.stubEnv` and spies.

A test of the page (`@vitest-environment happy-dom`) has a worker of its own (BTN-2340), so what it leaves reaches only the later tests of the same file:

- **Put back what you set** on `navigator`, `window`, `document` or a prototype (BTN-2142, BTN-2281), and **unmount and close** in `afterEach` what the test mounted or opened: a dialog left open is the first one the next test finds (BTN-2289).
- **A frame loop or a timer that outlives its component is a bug of the product**, not of the test (BTN-2282), and with a worker a file no neighbour goes red from it any more. After a change to a hook with frames or timers run `npx vitest run --detectAsyncLeaks <file>`: it names what was left running.

**Red in the full run, green alone.** Look for a neighbour before blaming the load: run the suspects in one worker in a random order, and try a few seeds: some of them keep the order that passes.

```sh
npx vitest run --maxWorkers=1 --sequence.shuffle.files --sequence.seed=1 <file> <file>
```

**Red in the night of `macos.yml`** ([`ci/workflows.md`](ci/workflows.md#macos), BTN-2341). It runs the suite in a random order, another one each night, so a leak shows there before it fails somebody's task. The end of the failed step names the seed and this command:

```sh
npx vitest run --maxWorkers=1 --sequence.shuffle.files --sequence.seed=<N>
```

- **The seed repeats the order anywhere**: on any system, with any number of workers, and for any part of the files, since a file's place comes from the seed and its path alone (`SeededFiles`, `scripts/vitest-file-order.ts`). Vitest's own shuffle gave the same seed another order on each run.
- **One worker**, because with several the split of the files between them depends on time. In one worker the red file meets every shared file that ran before it at night.
- **To find the pair**, add the red file and a part of the folders to the command (`src/machine src/diagnostics/memory-stats.test.ts`): the order of what is left stays. Keep the half that is still red until two files remain. The whole suite in one worker is the slow way. A test that stays green in every part was not failed by a neighbour: look for a timeout.

## Time, processes, git and the database

- **Wait for the fact, not for a pause.** `vi.waitFor` on the state, or the end of the process by its pid; a fixed 400 ms was enough on a quiet machine only (BTN-1592).
- **A test that starts a process or a browser sets its own limit**, `{ timeout: 30_000 }` on the `describe`. The default 5 s does not hold under load: a hook that takes 0.5 s took over 5 (BTN-2343). In `src/e2e/` it is `scaled(…)`. For a real browser `scripts/vitest-scope.test.ts` fails on a `describe.skipIf(engine === undefined)` line without `timeout:`. That limit does not reach the hooks: they get 60 s from `test/slow-runner.ts`, since a Chromium may take tens of seconds to close on a busy machine (BTN-2646).
- **A press on a frame of another site just loaded goes nowhere until the frame is drawn**: the browser cannot yet tell whose it is, and no longer wait brings it back. `await page.screenshot()` before the press (BTN-2641).
- **A dead pid in a test is `2147483647`, never 1, 0 or -1**: on Unix pid 1 is always alive, and `kill(-1)` ends every process of the user; a test with `pid: 1` once took the whole machine down (BTN-2358). A test of the refusal replaces `process.kill` and sends no real signal (`src/agent/refused-pids.test.ts`).
- **CPU time is `process.threadCpuUsage()`**: the process's own also counts the threads beside the test, such as the garbage collector's. `scripts/vitest-scope.test.ts` fails on `process.cpuUsage()` (BTN-1856).
- **A server a test opens closes with every socket it handed out**, late ones too, or `afterEach` waits for them (BTN-1902).
- **A database** is `memoryDatabase()` (`src/storage/memory.ts`), a copy of one migrated once per run.
- **A git repository** built the same way every time is `copyRepository` (`src/git/template.fixture.ts`): on Windows each git process is costly (BTN-1483). `quietGit()` (`src/memory/git/quiet-git.fixture.ts`) switches off auto maintenance, a third of the processes of a test that commits and pushes a lot (BTN-1836). On Windows the run's `PATH` leads to the real `git.exe`, not the wrapper that starts it (`test/git-path.ts`, BTN-2546): a test starts `git` by name.
- **Ready setups**: `setup()` of `src/chain/dispatcher.fixture.ts` for the chain, `setup()` of `src/chats/chats.fixture.ts` for project chats, `serverFixture` for the HTTP server, `testEngine` and `site` of `src/browser/engine.fixture.ts` for a real browser.

## The tests of a change

`npm run test:changed` (`scripts/test-changed.ts`) runs the unit tests a branch can break, before a merge into `dev`; CI runs the whole suite after the push, and a merge into `release/*` still waits for the whole `npm test`. It is on trial since 2026-12-24.

- **What it compares**: the working tree, uncommitted and new files included, against the point where the branch left the main checkout's branch; in the main checkout itself, against its upstream. `npm run test:changed -- --base <ref>` names another base, any other option goes to vitest.
- **What it runs**: `vitest related` on the changed files, so every test whose imports reach one of them, and every test that names a changed file or its folder by a relative path in its text (`readsChanged`, `scripts/changed-tests.ts`): the design rules, the documents' links and sizes, a plugin's `.mcp.json`. A test that finds its files another way is not seen: write the path relative to the test, `new URL('../docs/', import.meta.url)`.
- **When it runs everything**: a change of `package.json`, `vitest.config.ts` or the global setup, or too many files for one command line. `src/notice/en.ts` reaches about two thirds of the suite.
- **The setup files count for every test**, so `test/pglite.ts` and `test/shared-worker.ts` load product code by a path vitest does not see: with a plain import of `web/src/i18n`, one new phrase ran all 1,672 files instead of 231. A test in `scripts/changed-tests.test.ts` keeps it so.
- The end-to-end folders stay out, as in `npm test`, but the last line names the `src/e2e/` files of the area as a ready `npm run test:e2e` command, or says that none matches; run it yourself. `scripts/changed-e2e.ts` takes a scenario that is changed or imports a changed fixture, one that has an address or a name the diff changes or removes (unless more than three have it), and those of the changed folder (`AREAS`). `src/e2e-cli/` and `src/e2e-trackers/` are not named.

**One whole run is enough for a merge.** It takes up to 20 minutes, so what goes around it matters:

- **Merge the main checkout's branch first, look, then start the run.** The merge is a command of its own: in `git merge … | tail -3 && npm run test:changed` the exit code is `tail`'s, so a conflict goes unseen. `test:changed` then runs nothing: over files with unresolved conflicts it names them and exits with an error. A merge whose conflicts are resolved and not committed yet runs.
- **A red run**: fix, then run only the files that were red. When they are green, the run counts as passed. `test:changed` prints the ready `npx vitest run <files>` before the e2e line, from this run's `.temp/vitest-last.json`; with more than 20 red files, only their number.
- **The whole run again** only when the fix changed product code that other tests reach, or when a newer merge brought changes to the files the branch changed too. New commits elsewhere are no reason: CI runs the whole suite after the push.

In BTN-2560 (2026-12-27) four such runs and one of whole folders took 94 of the task's 174 minutes: one went over conflict markers, one repeated 15,000 tests for a lost space and an old expectation.

A replay over the 276 full runs of 224 tasks of 2026-12-13…24: the median task needs about 250 of 1,671 test files. Of the 68 failures of a test file whose name the output kept, 51 were in the task's set. The 17 others look like timeouts under load and flaky tests; one of them, `src/browser/secret-step.test.ts` in BTN-2355, was Windows with no socket to give (`ERR_NO_BUFFER_SPACE`), which `Tab.open` tries again since BTN-2451.

## Large runs wait for each other (BTN-2428)

One large vitest run at a time goes on a machine, whoever started it: a chain session, a person, another checkout, a shard. Each takes half the cores, so two fill the processor and tests time out.

**Start a large run in the background and wait for its notice.** In the foreground the wait eats the command's own timeout. The output says at once whose run is ahead (its folder and start), then a line a minute, then how long the wait was. The run starts by itself: do not start a second one. The exit code and the verdict do not change; `.temp/vitest-last.json` keeps the wait as `queuedMs`, apart from `durationMs`.

- **What is large**: 40 test files or more (`LARGE_RUN_FILES`, `test/run-queue.ts`), counted by vitest after the filters and `related`, before the workers start. The unit suite, most `test:changed` runs and the whole `src/e2e/` (51 files) are above it, the files of one area below. A smaller run neither waits nor holds anybody. A shard counts as the whole run it is a part of, so two shards started together on one machine go one after the other: there is no gain in splitting a run there.
- **Out of the queue**: CI (`CI` is set) and watch mode.
- **The wait is 10 minutes at most**, then the run starts beside the other one and says so: a hung run must not stop a chain, and the merge check has 20 minutes for a command and 30 for everything.
- **A hung run** (BTN-2456) holds nobody: one that began over 30 minutes ago (`HUNG_MS`), its wait in the line not counted, is passed by though its process lives, and the output names it with its pid. It goes by age alone, since such a run may still move. The one seen was left by a chain session stopped mid-run on Windows (BTN-2457): the session's console went with it, every process started after that dies at once with `0xC0000142`, and vitest waited out its full minute for each worker that never started, file after file, for over three hours at no processor time.
- **How it works.** `test/temp-setup.ts` waits in the first global setup, before the templates and the workers. The place in the line is in the run's own `run.json` ([its folder](storage/tests.md#the-runs-temp-folder-btn-1316)), Lamport's bakery: a run announces itself, then takes a number above every one it sees, and waits for those with a smaller number or none yet; equal numbers go by the folder's name. There is no lock, so a killed run leaves nothing to break: a mark whose process is dead does not count.
- **A checkout from before the queue** writes a mark without a count of files. It does not wait itself, and a large run here waits for it, whatever its size.

## The unit suite's speed (BTN-1856)

**CI runs the tests on a real Chromium apart (BTN-2583).** They were 20 of 1,791 files and 43% of the summed test time (772 s of 1,796, run of 2026-12-26), and ran twice, in `test` and in `test (Postgres)`. Now they run once a push, in a job of their own, and not on Postgres: none of them imports the database. `npm test` here still runs everything; `npm run test:browser` is that part alone ([ci/workflows.md](ci/workflows.md#this-repositorys-workflows)).

**Every run is on processes (`pool: 'forks'`), never on threads (BTN-2425).** On Windows a child process inherits every inheritable handle its parent has open at that moment, and threads share one parent. Two workers that start a child at the same time leak the pipes of one into the other, and the output of a `git` that is long over closes only when the other worker's server or browser exits: the test waits, times out and passes alone. Measured with four threads calling `git --version` beside two starting 8-second children: 15 of 487 calls ended 8 s after their process did; with a process each, 0 of 816. `scripts/vitest-scope.test.ts` fails on a thread. The same holds for any `worker_threads` code that starts a process: Tally's collector awaits its `git` by the exit, not by the pipes ([how](tally/collector.md), BTN-2426).

The unit suite ran on threads on Windows from BTN-1856 to BTN-2425, for a cheaper start of a file's worker: ~130 ms against ~190 ms, 274 s against 299 s for the suite. That was measured before the workers became shared (below), when each of ~1,160 files still started one. With shared workers nothing is left of it: a quarter of the suite run on both at once, three workers each, took 461 s on processes and 464 s on threads on a busy machine (2026-12-24).

`maxWorkers` stays at half the cores: three quarters took the unit suite from ~270 s to ~240 s on a quiet machine, but timeouts grow with the workers, and smaller runs of other sessions go on beside the suite. Where the time goes: the memory git tests, real git at ~70 processes a test, are a third of the suite (BTN-1870); the docs round trip of `descriptionDoc.test.ts` reuses the two writes `previewCheck` made instead of repeating them.

**Shared workers (BTN-1871).** The suite is two vitest projects. `isolated` keeps a worker a file for every file that mocks a module (`vi.mock`, `vi.doMock`, `vi.unmock`, `vi.doUnmock`), every test of the page (`@vitest-environment happy-dom`) and every end-to-end scenario; `shared` runs the rest, about 1,610 of 1,870 files, with `isolate: false`. Without isolation vitest resets the mocks between files but not the module cache: a mock reaches only the modules not loaded yet, and the modules loaded under it keep it for the next file, so which files fail changes from run to run (13 in one, 18 others in the next). The list is taken when the config loads, by scanning the files (`needsIsolation`, `isolatedFiles` in `scripts/vitest-scope.ts`), so a new test with a module mock or a page is isolated by itself.

**The tests of the page have been isolated since BTN-2340.** They shared a worker from BTN-1871 on, and five of the six known leaks between files were theirs (BTN-2289): the clipboard, the popover methods, the elements' prototypes, a dialog left in the document, a frame loop. The cleanup learned each of them one by one, after it had failed somebody else's task. What it had for the page alone is gone.

**A shared worker is replaced after 40 files (BTN-2340)**: `recycledForks` (`scripts/vitest-recycled-forks.ts`), the `forks` pool of the `shared` project. Vitest starts a new shared worker only when the next file has another environment, so once the page's tests had left the queue three workers ran the whole project in GitHub Actions, the same files there took about 1.2 times longer and `npm test` grew by 70–80 s. Measured there on 2026-12-28, six runs of each size, as the run's time over that of the files that were always isolated (before → no limit → 40): `test` 9.24 → 10.30 → 9.16, `test (Postgres)` 8.01 → 8.63 → 8.06. 10 files were worse than 40 in both jobs, 150 in `test`. Why a long-lived worker gets slower is not established. Vitest's own limit is by memory and for the vm pools only. With `--maxWorkers=1` Vitest hands the one worker all the files at once, so the hunt for a leak above sees no limit.

What a file of `shared` stubbed or switched and left behind goes back after it in `test/shared-worker.ts`: real timers, globals, environment variables, and the page's language, project labels and account names (five web tests used to leave Russian on for their neighbours; the ones without a page still share). Module state of other kinds is still the file's own business: a test that sets one in its body puts it back in `afterAll`. The setup files themselves run before every file only while Vite knows them by the URL a worker asks for. `vitest related` and `--changed` enter them by their absolute path first, and until BTN-2389 a shared worker of `npm run test:changed` then ran them for its first file alone: no cleanup and no database template for the rest, so Russian texts, a read-only `showPopover` and databases built step by step came up in files that pass alone. `setupFilesByUrl` (`scripts/vitest-setup-files.ts`) enters the right URL first; a new setup file of `shared` goes through the same list in `vitest.config.ts`. The global setups stay in the root config only: a project's own would run them again, and the projects inherit what the root provides.

On the 4-core Linux machine under the load of the service (load average 4.3-6.5), 2026-11-29: the split suite 465 s, median of five runs (450-498 s), against 761 s with every file isolated (`--isolate`), median of four (719-765 s). Four of the five split runs passed whole; the fifth lost one test of `src/link/carrier.test.ts` to a race of its own proxy, fixed in BTN-1902.
