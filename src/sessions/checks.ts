import { findingsOf, RUNNER_BY_ID, RUNNERS, type CheckKind, type Finding, type Runner } from './check-runners.js'
import { ANSI, localSites } from './local-sites.js'
import { printedCodes, runText, shellSteps, type Shown, type ShellStep } from './shell-steps.js'

/**
 * What a shell command of a session checks and how it ended (BTN-1304, BTN-2418): the project's check commands, the table
 * of runners (`check-runners.ts`) and the wrappers around them (`docs/web/session-panel/checks.md`). Pure, no `node:*`:
 * the transcript readers, the service and the page share it.
 */

export type { CheckKind } from './check-runners.js'

/** What a command checks: its kinds in order, and the runs its outcome is read from. */
export interface Check {
  kinds: CheckKind[]
  parts: CheckPart[]
}

/** One runner's run inside a command, or a wrapper's of a body nobody read. */
export interface CheckPart {
  kind: CheckKind
  /** Its run as the command has it, without redirects: `npm run typecheck`, not the script's body; absent — the whole command is the check. */
  text?: string
  /** The runner's id; absent — not known, only the exit code tells the outcome. */
  runner?: string
  /** Who tells its exit code: the command's own exit, or the printed code of this index (`CallEnd.codes`); absent — nobody. */
  exit?: 'command' | number
  /** A failure by that code is a check's: its own, or of another part with the same `exit`; absent — or of a command that is no check. */
  alone?: true
  /** How many times it runs; 0 — not known. */
  runs: number
  /** Its silence is a pass, for a runner that is silent when all is well: it surely ran, and its output is there to its end. */
  silent?: true
  /** The parts, by index, that must have passed for it to have run. */
  after?: number[]
}

/** How a shell call ended, as its tool line carries it (`FeedLine.ended`). */
export interface CallEnd {
  /** The agent called the call an error: Claude's `is_error`, a non-zero exit code. */
  failed: boolean
  /** The last lines of its output (`outputTail`), kept only for a command that may be a check (`mayBeCheck`). */
  tail?: string
  /** What its whole output says of the runners, by runner id, kept beside `tail`. */
  found?: Record<string, Finding>
  /** The exit codes the command printed itself (`printedCodes`); absent — it prints none. */
  codes?: (number | null)[]
  /** The sites on the session's computer its output names (`localSites`, BTN-2225); absent — none. */
  sites?: string[]
  /** The model stopped the command, or somebody killed it: it told nothing of what it checks (BTN-2417). */
  stopped?: true
  /** The exit code is not known: only the output tells the outcome. */
  unsure?: true
}

/** `stopped` — by the user or the model, before its end. */
export type CheckOutcome = 'passed' | 'failed' | 'stopped' | 'unknown' | 'running'

type Scripts = Readonly<Record<string, string>>

/** What a command is read against: the project's check commands and the package scripts of its working copy. */
export interface CheckContext {
  checks: readonly string[]
  scripts?: Scripts
  /** The scripts of the other folders its commands name (`scriptFolders`), by folder. */
  folders?: Readonly<Record<string, Scripts>>
}

/** A test runner's run of an e2e suite: the command names one. */
const E2E = /(^|[\s/\\:_-])e2e([\s/\\:_.-]|$)/

/** The launchers before a runner, taken off before the table is read. */
const LAUNCHER = /^(?:(?:npx|bunx)(?:\s+(?:-p|--package)\s+\S+|\s+-\S+)*|bun\s+x|pnpm\s+(?:exec|dlx)|yarn\s+(?:exec|dlx)|npm\s+(?:exec|x)(?:\s+-\S*)*|uv\s+run|poetry\s+run|pipenv\s+run|python3?\s+-m|py\s+-m|time(?:\s+-p)?|nice(?:\s+(?:-n\s*)?-?\d+)?|command|exec|env|nohup)\s+/
const BIN_FOLDER = /^\S*node_modules\/\.bin\//
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S)*\s+/
/** It ends a command without a word of it. */
const TIME_LIMIT = /^timeout(?:\s+(?:-[ks]\s+\S+|-\S+))*\s+[\d.]+[smhd]?\s+/

/** A package manager's own commands, never a script. */
const MANAGER_BUILTINS = new Set([
  'add', 'audit', 'bin', 'cache', 'ci', 'config', 'create', 'dedupe', 'dlx', 'exec', 'help', 'i', 'info', 'init', 'install', 'link',
  'list', 'ls', 'outdated', 'pack', 'publish', 'rebuild', 'remove', 'rm', 'uninstall', 'unlink', 'up', 'update', 'upgrade', 'version', 'why', 'x',
])
/** The managers' flags with a value of its own: a folder to run in, or anything else. */
const FOLDER_FLAGS = new Set(['--prefix', '-C', '--dir', '--cwd'])
const VALUE_FLAGS = new Set(['-w', '--workspace', '--filter', '-F', '--loglevel'])
/** Flags that take a script from another package, told by its name only. */
const PACKAGE_FLAGS = new Set(['-w', '--workspace', '--filter', '-F'])

/** A script, a make target or a just recipe by its name; the first that fits wins. */
const NAMED: readonly [RegExp, CheckKind][] = [
  [/e2e/, 'e2e'],
  [/^(typecheck|type-check|types|tsc)\b|^check[:-]types\b/, 'types'],
  [/^tests?\b/, 'test'],
  [/^lint\b/, 'lint'],
  [/^build\b/, 'build'],
  [/^(check|verify|validate|ci)\b/, 'check'],
]
/** Kinds a script's name tells better than its body: `typecheck` may run a `tsc` that is a build by its flags. */
const TOLD_BY_NAME: ReadonlySet<CheckKind | undefined> = new Set<CheckKind>(['types', 'lint'])

/** How deep a script that runs other scripts is followed. */
const SCRIPT_DEPTH = 3

const TAIL_LINES = 40
const TAIL_CHARS = 4000

/** One command without what stands before the program; `limited` — under a time limit, `env` — with variables of its own. */
export function bare(text: string): { text: string; limited: boolean; env: boolean } {
  let rest = text.trim()
  let limited = false
  let env = false
  for (;;) {
    if (ENV_ASSIGNMENT.test(rest)) env = true
    if (TIME_LIMIT.test(rest)) limited = true
    const next = rest.replace(ENV_ASSIGNMENT, '').replace(TIME_LIMIT, '').replace(LAUNCHER, '').replace(BIN_FOLDER, '')
    if (next === rest) return { text: rest, limited, env }
    rest = next
  }
}

/** `folder` — where its `package.json` is, absent — here, `null` — in a package nobody looks for. */
interface Wrapper { name: string; script: boolean; folder?: string | null }

/** The script, target or recipe one command runs; `null` — it runs none. */
export function wrapperOf(text: string): Wrapper | null {
  const make = /^(?:make|just)\s+(?:-\S+\s+)*([^\s-=][^\s=]*)(\s|$)/.exec(text)
  if (make !== null) return { name: make[1]!, script: false }
  const [manager, ...args] = text.split(/\s+/)
  if (manager !== 'npm' && manager !== 'pnpm' && manager !== 'yarn' && manager !== 'bun') return null
  const words: string[] = []
  let folder: string | null | undefined
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (arg === '--' || /^\d?[<>]/.test(arg)) break
    if (!arg.startsWith('-')) {
      words.push(arg)
      continue
    }
    const [flag, given] = arg.split(/=(.*)/s) as [string, string | undefined]
    const value = given ?? (FOLDER_FLAGS.has(flag) || VALUE_FLAGS.has(flag) ? args[++index] : undefined)
    if (PACKAGE_FLAGS.has(flag)) folder = null
    else if (FOLDER_FLAGS.has(flag) && folder !== null) folder = folderOf(value ?? '')
  }
  const runs = words[0] === 'run' || (manager === 'npm' && words[0] === 'run-script')
  const name = (runs ? words[1] : manager === 'npm' ? (words[0] === 'test' || words[0] === 't' ? 'test' : undefined) : words[0])?.replace(/^["']|["']$/g, '')
  if (name === undefined || name === '' || (!runs && manager !== 'npm' && (MANAGER_BUILTINS.has(name) || (manager === 'bun' && name === 'test')))) return null
  return { name, script: true, ...(folder !== undefined && { folder }) }
}

/** A folder as its scripts are kept by (`CheckContext.folders`); `null` — told only when the command runs. */
function folderOf(value: string): string | null {
  const folder = value.replace(/^["']|["']$/g, '').replace(/(?<=.)\/+$/, '')
  return folder === '' || /[$`*?]/.test(folder) ? null : folder
}

export function runnerOf(text: string): Runner | undefined {
  return RUNNERS.find((runner) => runner.command.test(text))
}

export function kindOfRunner(runner: Runner, text: string): CheckKind {
  return runner.kind === 'test' && E2E.test(text) ? 'e2e' : runner.kind
}

/** What stands around the commands of a text: nothing for the call's own, the script's step for a script's body. */
interface Place extends Pick<CheckPart, 'text' | 'exit' | 'alone' | 'after'> {
  shown: Shown
  sure: boolean
  runs: number
  /** The kind the script's name tells, for each run of its body. */
  kind?: CheckKind
}

const worst = (a: Shown, b: Shown): Shown => (a === 'hidden' || b === 'hidden' ? 'hidden' : a === 'cut' ? a : b)

function collect(command: string, scripts: Scripts | undefined, context: CheckContext, place: Place, depth: number, parts: CheckPart[]): void {
  /** The parts of each step, for the steps its chain runs only after it. */
  const own = new Map<ShellStep, number[]>()
  const { steps } = shellSteps(command)
  for (const step of steps) {
    const { text, limited } = bare(step.text)
    const here = placeOf(step, steps, own, place, limited, depth)
    const from = parts.length
    const runner = runnerOf(text)
    if (runner !== undefined) parts.push(partOf(place.kind ?? kindOfRunner(runner, text), runner, here))
    else {
      const wrapper = wrapperOf(text)
      if (wrapper === null) continue
      const named = NAMED.find(([pattern]) => pattern.test(wrapper.name))?.[1]
      const kind = place.kind ?? (TOLD_BY_NAME.has(named) ? named : undefined)
      const known = wrapper.folder === undefined ? scripts : wrapper.folder === null || depth > 0 && scripts !== context.scripts ? undefined : context.folders?.[wrapper.folder]
      const body = wrapper.script && known !== undefined && Object.hasOwn(known, wrapper.name) ? known[wrapper.name] : undefined
      if (body !== undefined && depth < SCRIPT_DEPTH) collect(body, known, context, { ...here, ...(kind !== undefined && { kind }) }, depth + 1, parts)
      if (parts.length === from && named !== undefined) parts.push(partOf(place.kind ?? named, undefined, here))
    }
    own.set(step, Array.from({ length: parts.length - from }, (_, index) => from + index))
  }
  // A chain with a command that is no check may have failed on it.
  const others = new Set(steps.filter((step) => step.stops && (own.get(step) ?? []).length === 0).map(({ chain }) => chain))
  for (const [{ chain }, indexes] of own) if (others.has(chain)) for (const index of indexes) delete parts[index]!.alone
}

/** A step's place, inside the place of its text. */
function placeOf(step: ShellStep, steps: readonly ShellStep[], own: ReadonlyMap<ShellStep, number[]>, place: Place, limited: boolean, depth: number): Place {
  // A code a script prints is lost: the call's reader does not know the script.
  const told = step.exit !== undefined && (depth === 0 ? step.exit.by : step.exit.by === 'command' ? place.exit : undefined)
  const exit = told === false ? undefined : told
  const before = steps.slice(0, steps.indexOf(step)).filter((each) => each.chain === step.chain && each.stops)
  // Silence passes only a command that did not fail, so a chain the command's own exit tells ran to its end.
  const chained = step.ran === 'chain' && exit !== 'command'
  const after = [...(place.after ?? []), ...(chained ? before.flatMap((each) => own.get(each) ?? []) : [])]
  return {
    text: place.text ?? runText(step.text),
    ...(exit !== undefined && { exit }),
    ...(exit !== undefined && step.exit!.alone && (depth === 0 || place.alone === true) && { alone: true }),
    ...(after.length > 0 && { after }),
    shown: worst(place.shown, step.shown),
    sure: place.sure && !limited && step.ran !== 'maybe' && (!chained || before.every((each) => (own.get(each) ?? []).length > 0)),
    runs: place.runs * step.runs,
  }
}

function partOf(kind: CheckKind, runner: Runner | undefined, { text, exit, alone, after, shown, sure, runs }: Place): CheckPart {
  const silent = runner?.silent !== undefined && sure && shown !== 'hidden'
  return {
    kind,
    ...(text !== undefined && { text }),
    ...(runner !== undefined && { runner: runner.id }),
    ...(exit !== undefined && { exit }),
    ...(alone === true && { alone }),
    runs,
    ...(silent && { silent, ...(after !== undefined && { after }) }),
  }
}

/**
 * What a command checks, `null` — nothing: better to miss a check than to call `npm run storage` one. A project's check
 * command is a check of its runners, or a plain `check` of none.
 */
export function checkOf(command: string, context: CheckContext): Check | null {
  const parts: CheckPart[] = []
  collect(command, context.scripts, context, { shown: 'whole', sure: true, runs: 1 }, 0, parts)
  if (parts.length > 0) return { kinds: [...new Set(parts.map(({ kind }) => kind))], parts }
  const own = command.trim()
  return own !== '' && context.checks.some((check) => check.trim() === own) ? { kinds: ['check'], parts: [{ kind: 'check', exit: 'command', alone: true, runs: 1 }] } : null
}

/** The folders whose `package.json` a command's scripts are in, as `CheckContext.folders` names them. */
export function scriptFolders(command: string): string[] {
  return shellSteps(command).steps.flatMap((step) => wrapperOf(bare(step.text).text)?.folder ?? [])
}

/** The runners a command may be of once the project's scripts are known: any behind a wrapper, whatever its name. */
function mayRun(steps: readonly ShellStep[]): string[] {
  const texts = steps.map((step) => bare(step.text).text)
  if (texts.some((text) => runnerOf(text) === undefined && wrapperOf(text) !== null)) return [...RUNNER_BY_ID.keys()]
  return texts.flatMap((text) => runnerOf(text)?.id ?? [])
}

/** The command may be a check once the project's scripts are known: a runner of the table, or a wrapper of any name. */
export function mayBeCheck(command: string): boolean {
  return mayRun(shellSteps(command).steps).length > 0
}

/**
 * The outcome of one kind a command checks, from its own parts: by an exit code where one tells of the part, otherwise by
 * its runner's lines in the output, or by the silence of a runner that is silent when all is well. No proof — unknown,
 * never passed: `npm test 2>&1 | tail -30` exits with `tail`'s code.
 */
export function checkOutcome({ parts }: Check, kind: CheckKind, ended: CallEnd | undefined): CheckOutcome {
  if (ended === undefined) return 'running'
  if (ended.stopped === true) return 'stopped'
  const found = ended.found ?? foundInTail(parts, ended.tail)
  const outcomes: CheckOutcome[] = []
  for (const part of parts) outcomes.push(partOutcome(part, parts, ended, found, outcomes))
  const own = outcomes.filter((_, index) => parts[index]!.kind === kind)
  if (own.includes('failed')) return 'failed'
  return own.length > 0 && own.every((outcome) => outcome === 'passed') ? 'passed' : 'unknown'
}

function partOutcome(part: CheckPart, parts: readonly CheckPart[], ended: CallEnd, found: Record<string, Finding>, before: readonly CheckOutcome[]): CheckOutcome {
  const code = part.exit === undefined ? null : part.exit !== 'command' ? (ended.codes?.[part.exit] ?? null) : ended.unsure === true ? null : ended.failed ? 1 : 0
  if (code === 0) return 'passed'
  if (code !== null && part.alone === true && parts.every((other) => other.exit !== part.exit || other.kind === part.kind)) return 'failed'
  if (part.runner === undefined) return 'unknown'
  const finding = found[part.runner]
  if (finding?.failed === true) return 'failed'
  // Runs of one runner cannot be told apart by their lines: all of them must have passed.
  const runs = parts.filter(({ runner }) => runner === part.runner).map((each) => each.runs)
  if (!runs.includes(0) && (finding?.passed ?? 0) >= runs.reduce((sum, each) => sum + each, 0)) return finding?.hint === true ? 'unknown' : 'passed'
  if (finding?.hint === true) return 'failed'
  const quiet = part.silent === true && code === null && !ended.failed && ended.unsure !== true && finding?.doubt !== true && (ended.found ?? ended.tail) !== undefined
  return quiet && (part.after ?? []).every((index) => before[index] === 'passed') ? 'passed' : 'unknown'
}

/** What the shown tail says, for an end without `found`: a machine of an older version sends one. A full tail may be cut. */
function foundInTail(parts: readonly CheckPart[], tail = ''): Record<string, Finding> {
  const runners = parts.flatMap(({ runner }) => runner ?? [])
  const found = findingsOf(tail, runners)
  if (tail.length < TAIL_CHARS && tail.split('\n').length < TAIL_LINES) return found
  return Object.fromEntries(runners.map((id) => [id, { ...found[id], doubt: true }]))
}

/** The end of a call's output that a check's block shows: its last lines, without colour codes. */
export function outputTail(output: string): string {
  const lines = output.replace(ANSI, '').trimEnd().split('\n')
  const tail = lines.slice(-TAIL_LINES).join('\n')
  return tail.length > TAIL_CHARS ? tail.slice(-TAIL_CHARS) : tail
}

/**
 * A tool line's end for its feed: the sites its output names and, only where the command may be a check, the output's tail
 * and what the whole of it says of the check.
 */
export function callEnd(command: string | undefined, failed: boolean, output: string): CallEnd {
  const sites = localSites(output)
  const end: CallEnd = { failed, ...(sites.length > 0 && { sites }) }
  if (command === undefined) return end
  const shell = shellSteps(command)
  const runners = mayRun(shell.steps)
  if (runners.length === 0) return end
  const plain = output.replace(ANSI, '')
  return { ...end, tail: outputTail(output), found: findingsOf(plain, runners), ...(shell.codes.length > 0 && { codes: printedCodes(shell, plain) }) }
}
