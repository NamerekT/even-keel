/**
 * The runners a session's checks are told by (BTN-1304): a missing tool is one more row of `RUNNERS`
 * (`docs/web/session-panel/checks.md`). Pure, no `node:*`.
 */

/** `check` — a project's check command of no known runner, named by its command. */
export type CheckKind = 'test' | 'types' | 'lint' | 'build' | 'e2e' | 'check'

export interface Runner {
  id: string
  kind: CheckKind
  /** Matched against one command of a chain, with the env assignments and the launchers (`npx`, `uv run`) taken off. */
  command: RegExp
  /** A line of a failed run: it fails whatever else the output says. */
  failed?: RegExp
  /** A line that names a failure but may be of something else: it fails a run without its lines of a passed one, and leaves one with them unknown. */
  hint?: RegExp
  /** The lines of a passed run, each printed once a run. */
  passed?: readonly RegExp[]
  /**
   * The tool says nothing when all is well, so its silence passes; these lines tell that the silence may not be its own:
   * it was cut, or never ran.
   */
  silent?: RegExp
}

type Lines = Pick<Runner, 'failed' | 'hint' | 'passed' | 'silent'>

/** Put before an output whose beginning a reader left out: a silent runner's error may have been there. */
export const CUT_MARK = '[earlier characters truncated]\n'

/** The program or the folder was not there, or the agent cut the output. */
const NOT_RUN = /\bnpm (?:error|ERR!)|\bcommand not found\b|: not found$|\bNo such file or directory\b|\bCannot find module\b|\bis not recognized as\b|\bheap out of memory\b|^Killed$|<persisted-output>|\b[Oo]utput too large\b|\bcharacters truncated\b/m
const either = (...patterns: RegExp[]): RegExp => new RegExp(patterns.map((pattern) => pattern.source).join('|'), 'm')

/**
 * The second verdict is of this repository's own reporter (`scripts/vitest-last-run.ts`), the last line of its runs. A
 * summary behind other words may be of an old log: `grep -n` prints it as `36- Tests  1 failed`.
 */
const VITEST: Lines = {
  failed: /^\s*(?:Test Files|Tests)\s+\d+ failed\b|^\s*Errors\s+\d+ errors?\b|^\s*vitest: FAILED — /m,
  hint: /^\s*FAIL\s+\S|\b(?:Test Files|Tests)\s+\d+ failed\b|\bvitest: FAILED — /m,
  passed: [/^\s*Tests\s+(?:\d+ expected fail \| )?\d+ passed\b/m, /^\s*vitest: passed — \d+ passed\b/m],
}
const JEST: Lines = { failed: /\bTest(?:s| Suites):\s+\d+ failed\b/, passed: [/\bTests:\s+(?:\d+ \w+, )*\d+ passed\b/] }
const DOTNET_TEST: Lines = { failed: /\bFailed!/, passed: [/\bPassed!/] }
const DOTNET_BUILD: Lines = { failed: /\bBuild FAILED\b|\berror [A-Z]+\d+:/, passed: [/\bBuild succeeded\b/] }
const CARGO_TEST: Lines = { failed: /\btest result: FAILED\b|\berror(\[E\d+\])?:/, passed: [/\btest result: ok\b/] }
const CARGO_BUILD: Lines = { failed: /\berror(\[E\d+\])?:|\bcould not compile\b/, passed: [/^\s*Finished\b/m] }
const GO_TEST: Lines = { failed: /^(--- )?FAIL\b/m, passed: [/^(ok\s|PASS$)/m] }
const PYTEST: Lines = { failed: /\b\d+ (failed|errors?)\b/, passed: [/\b\d+ passed\b/] }
const FOUND_ERRORS: Lines = { failed: /\bFound [1-9]\d* errors?\b/ }
const GRADLE: Lines = { failed: /\bBUILD FAILED\b/, passed: [/\bBUILD SUCCESSFUL\b/] }
const MAVEN: Lines = { failed: /\bBUILD FAILURE\b/, passed: [/\bBUILD SUCCESS\b/] }
/** An error's own line may be cut off, its explanation below it left: indented, in the compiler's words. */
const TSC: Lines = {
  failed: /\berror TS\d+:/,
  silent: either(
    NOT_RUN,
    /\bThis is not the tsc command\b/,
    /^\S+\.[cm]?tsx?\(\d+,\d+\)/,
    /^\s{2,}(?:Types?|Property|Object|Argument|The|Overload|Index|Each|Target|Source|Construct|Call|Signature|No|This|Did|Conversion|Consider|'[^'\n]+'|"[^"\n]+")\s.*[.:'?]$/,
  ),
}
const ESLINT: Lines = {
  failed: /\b\d+ problems? \([1-9]\d* errors?|^\s+\d+:\d+\s+error\s/m,
  silent: either(NOT_RUN, /\bOops! Something went wrong\b/, /\bESLint (?:found too many warnings|couldn't find)\b/),
}

/** One row a runner; a test runner's run is `e2e` when the command names an e2e suite (`E2E`). */
export const RUNNERS: readonly Runner[] = [
  // Node
  { id: 'vitest', kind: 'test', command: /^vitest\b/, ...VITEST },
  { id: 'jest', kind: 'test', command: /^jest\b/, ...JEST },
  { id: 'mocha', kind: 'test', command: /^mocha\b/, failed: /\b\d+ failing\b/, passed: [/\b\d+ passing\b/] },
  { id: 'bun-test', kind: 'test', command: /^bun\s+test\b/, failed: /\b[1-9]\d* fail\b/, passed: [/\b0 fail\b/] },
  { id: 'node-test', kind: 'test', command: /^node\s+(.*\s)?--test\b/, failed: /^# fail [1-9]/m, passed: [/^# fail 0\b/m] },
  { id: 'playwright', kind: 'e2e', command: /^playwright\s+test\b/, failed: /\b\d+ failed\b/, passed: [/\b\d+ passed\b/] },
  { id: 'tsc-types', kind: 'types', command: /^(vue-)?tsc\b.*\s--noEmit\b/, ...TSC },
  { id: 'tsc', kind: 'build', command: /^tsc\b/, ...TSC },
  { id: 'eslint', kind: 'lint', command: /^eslint\b/, ...ESLINT },
  { id: 'biome', kind: 'lint', command: /^biome\s+(check|lint|ci)\b/, ...FOUND_ERRORS },
  { id: 'prettier', kind: 'lint', command: /^prettier\b.*\s--check\b/, failed: /\bCode style issues\b/, passed: [/\bAll matched files use Prettier\b/] },
  { id: 'vite-build', kind: 'build', command: /^vite\s+build\b/, failed: /\berror during build\b/, passed: [/\bbuilt in\b/] },
  // .NET
  { id: 'dotnet-test', kind: 'test', command: /^dotnet\s+test\b/, ...DOTNET_TEST },
  { id: 'dotnet-build', kind: 'build', command: /^dotnet\s+build\b/, ...DOTNET_BUILD },
  { id: 'dotnet-format', kind: 'lint', command: /^dotnet\s+format\b/, failed: /\berror [A-Z]+\d+:/ },
  // Rust
  { id: 'cargo-test', kind: 'test', command: /^cargo\s+(test|nextest)\b/, ...CARGO_TEST },
  { id: 'cargo-clippy', kind: 'lint', command: /^cargo\s+clippy\b/, ...CARGO_BUILD },
  { id: 'cargo-fmt', kind: 'lint', command: /^cargo\s+fmt\b.*\s--check\b/ },
  { id: 'cargo-build', kind: 'build', command: /^cargo\s+build\b/, ...CARGO_BUILD },
  { id: 'cargo-check', kind: 'types', command: /^cargo\s+check\b/, ...CARGO_BUILD },
  // Go
  { id: 'go-test', kind: 'test', command: /^go\s+test\b/, ...GO_TEST },
  { id: 'go-vet', kind: 'lint', command: /^go\s+vet\b/ },
  { id: 'golangci-lint', kind: 'lint', command: /^golangci-lint\b/, failed: /^[1-9]\d* issues?\b/m, passed: [/^0 issues\b/m] },
  { id: 'go-build', kind: 'build', command: /^go\s+build\b/ },
  // Python
  { id: 'pytest', kind: 'test', command: /^(pytest|py\.test)\b/, ...PYTEST },
  { id: 'tox', kind: 'test', command: /^tox\b/, failed: /\bERROR:|\bFAIL\b/, passed: [/\bcongratulations\b/] },
  { id: 'ruff', kind: 'lint', command: /^ruff\s+(check\b|format\b.*\s--check\b)/, ...FOUND_ERRORS, passed: [/\bAll checks passed!/] },
  { id: 'mypy', kind: 'types', command: /^mypy\b/, ...FOUND_ERRORS, passed: [/\bSuccess: no issues found\b/] },
  { id: 'pyright', kind: 'types', command: /^pyright\b/, failed: /\b[1-9]\d* errors?\b/, passed: [/\b0 errors\b/] },
  // Java
  { id: 'gradle-test', kind: 'test', command: /^(\.\/)?gradlew?\b.*\s(test|check)\b/, ...GRADLE },
  { id: 'gradle-build', kind: 'build', command: /^(\.\/)?gradlew?\b.*\sbuild\b/, ...GRADLE },
  { id: 'maven-test', kind: 'test', command: /^(\.\/)?mvnw?\b.*\s(test|verify)\b/, ...MAVEN },
]

export const RUNNER_BY_ID: ReadonlyMap<string, Runner> = new Map(RUNNERS.map((runner) => [runner.id, runner]))

/** What an output says of one runner's runs (`Runner`'s lines). */
export interface Finding {
  failed?: true
  hint?: true
  /** How many passed runs it names. */
  passed?: number
  /** A silent runner's silence is no proof. */
  doubt?: true
}

/** What an output says, by runner id; a runner it says nothing of is left out. */
export function findingsOf(output: string, runners: Iterable<string>): Record<string, Finding> {
  const found: Record<string, Finding> = {}
  for (const id of new Set(runners)) {
    const runner = RUNNER_BY_ID.get(id)
    if (runner === undefined) continue
    const passed = Math.max(0, ...(runner.passed ?? []).map((pattern) => [...output.matchAll(new RegExp(pattern.source, `g${pattern.flags}`))].length))
    const finding: Finding = {
      ...(runner.failed?.test(output) === true && { failed: true }),
      ...(runner.hint?.test(output) === true && { hint: true }),
      ...(passed > 0 && { passed }),
      ...(runner.silent?.test(output) === true && { doubt: true }),
    }
    if (Object.keys(finding).length > 0) found[id] = finding
  }
  return found
}
