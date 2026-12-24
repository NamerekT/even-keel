import { ANSI, localSites } from './local-sites.js'

/**
 * What a shell command of a session checks (BTN-1304): the project's check commands, the table of runners below and
 * the wrappers around them (`docs/web/session-panel/checks.md`). Pure, no `node:*`: the transcript readers, the
 * service and the page share it. A runner the table lacks is one more row of `RUNNERS`.
 */

/** `check` — a project's check command of no known runner, named by its command. */
export type CheckKind = 'test' | 'types' | 'lint' | 'build' | 'e2e' | 'check'

/** What a command checks: its kinds in order, and the ids of the runners whose summary lines tell its outcome. */
export interface Check {
  kinds: CheckKind[]
  runners: string[]
}

/** How a shell call ended, as its tool line carries it (`FeedLine.ended`). */
export interface CallEnd {
  /** The agent called the call an error: Claude's `is_error`, a non-zero exit code. */
  failed: boolean
  /** The last lines of its output (`outputTail`), kept only for a command that may be a check (`mayBeCheck`). */
  tail?: string
  /** The sites on the session's computer its output names (`localSites`, BTN-2225); absent — none. */
  sites?: string[]
  /** The model stopped the command, or somebody killed it: it told nothing of what it checks (BTN-2417). */
  stopped?: true
  /** The exit code is not known: only the output tells the outcome. */
  unsure?: true
}

/** `stopped` — by the user or the model, before its end. */
export type CheckOutcome = 'passed' | 'failed' | 'stopped' | 'unknown' | 'running'

/** What a command is read against: the project's check commands and the package scripts of its working copy. */
export interface CheckContext {
  checks: readonly string[]
  scripts?: Readonly<Record<string, string>>
}

interface Runner {
  id: string
  kind: CheckKind
  /** Matched against one command of a chain, with the env assignments and the launchers (`npx`, `uv run`) taken off. */
  command: RegExp
  /** A summary line of a failed run, and of a passed one, in the output's end. */
  failed?: RegExp
  passed?: RegExp
}

const VITEST: Pick<Runner, 'failed' | 'passed'> = { failed: /\bTests?(?: Files)?\s+\d+ failed\b|\bFAIL\s/, passed: /\bTests\s+\d+ passed\b/ }
const JEST: Pick<Runner, 'failed' | 'passed'> = { failed: /\bTests:\s+\d+ failed\b/, passed: /\bTests:\s+\d+ passed\b/ }
const DOTNET_TEST: Pick<Runner, 'failed' | 'passed'> = { failed: /\bFailed!/, passed: /\bPassed!/ }
const DOTNET_BUILD: Pick<Runner, 'failed' | 'passed'> = { failed: /\bBuild FAILED\b|\berror [A-Z]+\d+:/, passed: /\bBuild succeeded\b/ }
const CARGO_TEST: Pick<Runner, 'failed' | 'passed'> = { failed: /\btest result: FAILED\b|\berror(\[E\d+\])?:/, passed: /\btest result: ok\b/ }
const CARGO_BUILD: Pick<Runner, 'failed' | 'passed'> = { failed: /\berror(\[E\d+\])?:|\bcould not compile\b/, passed: /^\s*Finished\b/m }
const GO_TEST: Pick<Runner, 'failed' | 'passed'> = { failed: /^(--- )?FAIL\b/m, passed: /^(ok\s|PASS$)/m }
const PYTEST: Pick<Runner, 'failed' | 'passed'> = { failed: /\b\d+ (failed|errors?)\b/, passed: /\b\d+ passed\b/ }
const FOUND_ERRORS: Pick<Runner, 'failed' | 'passed'> = { failed: /\bFound [1-9]\d* errors?\b/ }
const GRADLE: Pick<Runner, 'failed' | 'passed'> = { failed: /\bBUILD FAILED\b/, passed: /\bBUILD SUCCESSFUL\b/ }
const MAVEN: Pick<Runner, 'failed' | 'passed'> = { failed: /\bBUILD FAILURE\b/, passed: /\bBUILD SUCCESS\b/ }

/** One row a runner; a test runner's run is `e2e` when the command names an e2e suite (`E2E`). */
const RUNNERS: readonly Runner[] = [
  // Node
  { id: 'vitest', kind: 'test', command: /^vitest\b/, ...VITEST },
  { id: 'jest', kind: 'test', command: /^jest\b/, ...JEST },
  { id: 'mocha', kind: 'test', command: /^mocha\b/, failed: /\b\d+ failing\b/, passed: /\b\d+ passing\b/ },
  { id: 'bun-test', kind: 'test', command: /^bun\s+test\b/, failed: /\b[1-9]\d* fail\b/, passed: /\b0 fail\b/ },
  { id: 'node-test', kind: 'test', command: /^node\s+(.*\s)?--test\b/, failed: /^# fail [1-9]/m, passed: /^# fail 0\b/m },
  { id: 'playwright', kind: 'e2e', command: /^playwright\s+test\b/, failed: /\b\d+ failed\b/, passed: /\b\d+ passed\b/ },
  { id: 'tsc-types', kind: 'types', command: /^(vue-)?tsc\b.*\s--noEmit\b/, failed: /\berror TS\d+:/ },
  { id: 'tsc', kind: 'build', command: /^tsc\b/, failed: /\berror TS\d+:/ },
  { id: 'eslint', kind: 'lint', command: /^eslint\b/, failed: /\b\d+ problems? \([1-9]\d* errors?/ },
  { id: 'biome', kind: 'lint', command: /^biome\s+(check|lint|ci)\b/, ...FOUND_ERRORS },
  { id: 'prettier', kind: 'lint', command: /^prettier\b.*\s--check\b/, failed: /\bCode style issues\b/, passed: /\bAll matched files use Prettier\b/ },
  { id: 'vite-build', kind: 'build', command: /^vite\s+build\b/, failed: /\berror during build\b/, passed: /\bbuilt in\b/ },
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
  { id: 'golangci-lint', kind: 'lint', command: /^golangci-lint\b/, failed: /^[1-9]\d* issues?\b/m, passed: /^0 issues\b/m },
  { id: 'go-build', kind: 'build', command: /^go\s+build\b/ },
  // Python
  { id: 'pytest', kind: 'test', command: /^(pytest|py\.test)\b/, ...PYTEST },
  { id: 'tox', kind: 'test', command: /^tox\b/, failed: /\bERROR:|\bFAIL\b/, passed: /\bcongratulations\b/ },
  { id: 'ruff', kind: 'lint', command: /^ruff\s+(check\b|format\b.*\s--check\b)/, ...FOUND_ERRORS, passed: /\bAll checks passed!/ },
  { id: 'mypy', kind: 'types', command: /^mypy\b/, ...FOUND_ERRORS, passed: /\bSuccess: no issues found\b/ },
  { id: 'pyright', kind: 'types', command: /^pyright\b/, failed: /\b[1-9]\d* errors?\b/, passed: /\b0 errors\b/ },
  // Java
  { id: 'gradle-test', kind: 'test', command: /^(\.\/)?gradlew?\b.*\s(test|check)\b/, ...GRADLE },
  { id: 'gradle-build', kind: 'build', command: /^(\.\/)?gradlew?\b.*\sbuild\b/, ...GRADLE },
  { id: 'maven-test', kind: 'test', command: /^(\.\/)?mvnw?\b.*\s(test|verify)\b/, ...MAVEN },
]

const RUNNER_BY_ID = new Map(RUNNERS.map((runner) => [runner.id, runner]))

/** A test runner's run of an e2e suite: the command names one. */
const E2E = /(^|[\s/\\:_-])e2e([\s/\\:_.-]|$)/

/** The launchers before a runner, taken off before the table is read. */
const LAUNCHER = /^(?:npx(?:\s+-y)?|bunx|bun\s+x|pnpm\s+(?:exec|dlx)|yarn\s+(?:exec|dlx)|uv\s+run|poetry\s+run|pipenv\s+run|python3?\s+-m|py\s+-m|(?:\.\/)?node_modules\/\.bin\/)\s+/
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/

/** A package manager's own commands, never a script. */
const MANAGER_BUILTINS = new Set([
  'add', 'audit', 'bin', 'cache', 'ci', 'config', 'create', 'dedupe', 'dlx', 'exec', 'help', 'i', 'info', 'init', 'install', 'link',
  'list', 'ls', 'outdated', 'pack', 'publish', 'rebuild', 'remove', 'rm', 'uninstall', 'unlink', 'up', 'update', 'upgrade', 'version', 'why', 'x',
])

/** A script, a make target or a just recipe by its name; the first that fits wins. */
const NAMED: readonly [RegExp, CheckKind][] = [
  [/e2e/, 'e2e'],
  [/^(typecheck|type-check|types|tsc)\b|^check[:-]types\b/, 'types'],
  [/^tests?\b/, 'test'],
  [/^lint\b/, 'lint'],
  [/^build\b/, 'build'],
  [/^(check|verify|validate|ci)\b/, 'check'],
]

/** How deep a script that runs other scripts is followed. */
const SCRIPT_DEPTH = 3

const TAIL_LINES = 40
const TAIL_CHARS = 4000

/** The commands of a chain of them: `a && b; c | d` is four. A quoted separator splits too, harmless for a lookup. */
function segmentsOf(command: string): string[] {
  return command
    .split(/\s*(?:&&|\|\||;|\||\n)\s*/)
    .map((segment) => bare(segment))
    .filter((segment) => segment !== '')
}

function bare(segment: string): string {
  let rest = segment.trim()
  for (;;) {
    const next = rest.replace(ENV_ASSIGNMENT, '').replace(LAUNCHER, '')
    if (next === rest) return rest
    rest = next
  }
}

/** The script, target or recipe one command runs; `null` — it runs none. */
function wrapperName(segment: string): { name: string; script: boolean } | null {
  const npm = /^npm\s+(?:run(?:-script)?\s+(\S+)|(test|t)\b)/.exec(segment)
  if (npm !== null) return { name: npm[1] ?? 'test', script: true }
  const other = /^(?:pnpm|yarn|bun)\s+(?:run\s+)?([^\s-][^\s]*)/.exec(segment)
  if (other !== null && !MANAGER_BUILTINS.has(other[1]!) && !(segment.startsWith('bun') && other[1] === 'test')) return { name: other[1]!, script: true }
  const make = /^(?:make|just)\s+(?:-\S+\s+)*([^\s-=][^\s=]*)(\s|$)/.exec(segment)
  return make === null ? null : { name: make[1]!, script: false }
}

function runnerOf(segment: string): Runner | undefined {
  return RUNNERS.find((runner) => runner.command.test(segment))
}

function kindOfRunner(runner: Runner, segment: string): CheckKind {
  return runner.kind === 'test' && E2E.test(segment) ? 'e2e' : runner.kind
}

function collect(command: string, context: CheckContext, depth: number, into: Check): void {
  for (const segment of segmentsOf(command)) {
    const runner = runnerOf(segment)
    if (runner !== undefined) {
      add(into, kindOfRunner(runner, segment), runner.id)
      continue
    }
    const wrapper = wrapperName(segment)
    if (wrapper === null) continue
    const body = wrapper.script ? context.scripts?.[wrapper.name] : undefined
    if (body !== undefined && depth < SCRIPT_DEPTH) {
      const inner: Check = { kinds: [], runners: [] }
      collect(body, context, depth + 1, inner)
      if (inner.kinds.length > 0) {
        for (const [index, kind] of inner.kinds.entries()) add(into, kind, inner.runners[index])
        continue
      }
    }
    const named = NAMED.find(([pattern]) => pattern.test(wrapper.name))?.[1]
    if (named !== undefined) add(into, named)
  }
}

function add(into: Check, kind: CheckKind, runner?: string): void {
  if (!into.kinds.includes(kind)) into.kinds.push(kind)
  if (runner !== undefined && !into.runners.includes(runner)) into.runners.push(runner)
}

/**
 * What a command checks, `null` — nothing: better to miss a check than to call `npm run storage` one. A project's check
 * command is a check of its runners, or a plain `check` of none.
 */
export function checkOf(command: string, context: CheckContext): Check | null {
  const found: Check = { kinds: [], runners: [] }
  collect(command, context, 0, found)
  if (found.kinds.length > 0) return found
  const own = command.trim()
  return own !== '' && context.checks.some((check) => check.trim() === own) ? { kinds: ['check'], runners: [] } : null
}

/** The command may be a check once the project's scripts are known: a runner of the table, or a wrapper of any name. */
export function mayBeCheck(command: string): boolean {
  return segmentsOf(command).some((segment) => runnerOf(segment) !== undefined || wrapperName(segment) !== null)
}

/** The exit of a chain is its check's own only when no pipe, `||` or `;` stands between them. */
function exitIsCheck(command: string): boolean {
  return !/\|\||;|\n|(^|[^|>&])\|(?!\|)/.test(command)
}

/**
 * The outcome of a check's run: by its exit where that is the check's own, otherwise by its runners' summary lines in
 * the output's end — `npm test 2>&1 | tail -30` exits with `tail`'s code; neither — unknown, never passed.
 */
export function checkOutcome(command: string, check: Check, ended: CallEnd | undefined): CheckOutcome {
  if (ended === undefined) return 'running'
  if (ended.stopped === true) return 'stopped'
  if (exitIsCheck(command) && ended.unsure !== true) return ended.failed ? 'failed' : 'passed'
  if (ended.failed) return 'failed'
  const runners = check.runners.flatMap((id) => RUNNER_BY_ID.get(id) ?? [])
  const tail = ended.tail ?? ''
  if (runners.some((runner) => runner.failed?.test(tail) === true)) return 'failed'
  if (runners.some((runner) => runner.passed?.test(tail) === true)) return 'passed'
  return 'unknown'
}

/** The end of a call's output that a check's block shows: its last lines, without colour codes. */
export function outputTail(output: string): string {
  const lines = output.replace(ANSI, '').trimEnd().split('\n')
  const tail = lines.slice(-TAIL_LINES).join('\n')
  return tail.length > TAIL_CHARS ? tail.slice(-TAIL_CHARS) : tail
}

/** A tool line's end for its feed: the tail only where the command may be a check, the sites its output names. */
export function callEnd(command: string | undefined, failed: boolean, output: string): CallEnd {
  const sites = localSites(output)
  return {
    failed,
    ...(command !== undefined && mayBeCheck(command) && { tail: outputTail(output) }),
    ...(sites.length > 0 && { sites }),
  }
}
