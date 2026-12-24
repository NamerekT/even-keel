import { bare, checkOf, kindOfRunner, runnerOf, wrapperOf } from './checks.js'
import { shellSteps } from './shell-steps.js'

/**
 * The full test runs of a shell command (BTN-2423), for the refusal of a second one beside a live first
 * (`docs/sessions/protection.md`, "One full test run at a time"). What is not surely a full run is none: a missed one
 * costs some minutes, a wrong refusal stops the session's work. Pure, no `node:*`.
 */

export interface FullRun {
  /** Two runs of one folder with the same id run the same tests. */
  id: string
  /** The runner as its process names itself (`programOf`). */
  program: string
  /** A step before it may change the shell's folder or variables. */
  moved: boolean
  /** It may not run at all, or a step before it may wait for another run or stop it. */
  doubt: boolean
}

export interface FullRuns {
  runs: FullRun[]
  /** The command does something else too, worth running on its own. */
  others: boolean
}

type Scripts = Readonly<Record<string, string>>

/** The runs of everything in the folder. Gradle and Maven are not here: their tests run in a `java` no one can tell. */
const WHOLE = new Set([
  'vitest', 'vitest run', 'jest', 'mocha', 'bun test', 'node --test', 'dotnet test', 'cargo test', 'cargo nextest run', 'go test ./...', 'pytest', 'tox',
])
const TEST_SCRIPT = 'test'
const SCRIPT_DEPTH = 3

const REDIRECT = /\s*(?:\d|[&*])?>{1,2}\s*(?:&\s*[\d-]+|[^\s&]\S*)|\s*<\s*\S+/g
const QUIET = new Set(['-s', '--silent'])
/** What changes the folder or the variables of the steps after it. */
const MOVES = /^(?:cd|chdir|pushd|popd|sl|(?:set|push|pop)-location|source|\.|eval|export|set|unset|\$env:\S*|[A-Za-z_]\w*=\S*)(?=[\s=]|$)/i
/** It only prints. `tail` that follows a file waits, a substitution runs what is not read here. */
const PRINTS = /^(?:echo|printf|write-output|write-host|date|true|:|pwd|ls|cat|grep|sed|cut|wc|sort|head|uptime|nproc|mkdir|tail(?!.*\s(?:-\w*f|--follow|--pid|--retry)))(?=\s|$)/is
const GIT = /^git\s/

const plainText = (text: string): string => text.replace(REDIRECT, '').trim().replace(/\s+/g, ' ')
const unquoted = (text: string): string => text.replace(/["']/g, '')

/** The script a step runs with nothing added to it, in the package of its own folder. */
function scriptOf(text: string): string | undefined {
  const wrapper = wrapperOf(text)
  if (wrapper === null || !wrapper.script || wrapper.folder !== undefined) return undefined
  const words = text.split(' ').slice(1).filter((word) => !QUIET.has(word))
  return words.length === (words[0] === 'run' || words[0] === 'run-script' ? 2 : 1) ? wrapper.name : undefined
}

function runsOf(stepText: string, scripts: Scripts, depth: number, given: boolean): FullRun[] {
  const plain = plainText(stepText)
  const { text, env } = bare(plain)
  const runner = runnerOf(text)
  if (runner !== undefined) {
    if (runner.kind !== 'test' || kindOfRunner(runner, text) !== 'test' || (!given && (env || !WHOLE.has(text)))) return []
    return [{ id: env ? plain : text, program: unquoted(text), moved: false, doubt: false }]
  }
  const name = env ? undefined : scriptOf(text)
  if (name === undefined || depth >= SCRIPT_DEPTH || !Object.hasOwn(scripts, name)) return []
  // The project's own test script is its full run whatever arguments it is written with.
  return walk(scripts[name]!, scripts, depth + 1, given || name === TEST_SCRIPT).runs
}

function walk(command: string, scripts: Scripts, depth: number, given: boolean): FullRuns {
  const runs: FullRun[] = []
  let moved = false
  let doubt = false
  let others = false
  for (const step of shellSteps(command).steps) {
    const found = runsOf(step.text, scripts, depth, given)
    // Zero rounds — a `while` or an `until`: it may be the wait for the other run.
    for (const run of found) runs.push({ ...run, moved: moved || run.moved, doubt: doubt || run.doubt || step.ran === 'maybe' || step.runs === 0 })
    if (found.length > 0) continue
    const { text } = bare(step.text)
    const hidden = /\$\(|`/.test(text)
    if (MOVES.test(text)) moved = true
    else if (hidden || !PRINTS.test(text) || step.runs === 0) {
      others = true
      const known = GIT.test(text) || checkOf(step.text, { checks: [], scripts }) !== null
      if (hidden || !known || step.runs === 0) doubt = true
    }
  }
  return { runs, others }
}

/** `scripts` — of the `package.json` in the folder the command runs in. */
export function fullRuns(command: string, scripts: Scripts): FullRuns {
  return walk(command, scripts, 0, false)
}

const LEADING_CD = /^\s*cd\s+(?:"([^"$`]+)"|'([^']+)'|([^\s;&|<>()$`*?~"'\\]+|[A-Za-z]:[^\s;&|<>()$`*?~"']+))\s*(?:&&|;|\r?\n)/

/** The `cd` a command begins with and the command after it; no folder — it begins with none that can be read. */
export function afterCd(command: string): { folder?: string; rest: string } {
  const found = LEADING_CD.exec(command)
  return found === null ? { rest: command } : { folder: found[1] ?? found[2] ?? found[3]!, rest: command.slice(found[0].length) }
}

const INTERPRETER = /^(?:node|bun|python[\d.]*|py)$/i
const nameOf = (path: string): string => path.split(/[\\/]/).at(-1)!.replace(/\.(?:exe|cmd|[cm]?js|py)$/i, '')

/**
 * The program of a process and its arguments, as a command names it: `node …/node_modules/vitest/vitest.mjs run` is
 * `vitest run`. A shell keeps its own name: the text it was given says what it will run, not what runs.
 */
export function programOf(processLine: string): string {
  const [first = '', ...rest] = (processLine.match(/"[^"]*"|\S+/g) ?? []).map(unquoted)
  const name = nameOf(first)
  if (!INTERPRETER.test(name) || rest.length === 0) return [name, ...rest].join(' ')
  if (rest[0] === '-m') return rest.slice(1).join(' ')
  return rest[0]!.startsWith('-') || (name === 'bun' && rest[0] === 'test') ? [name, ...rest].join(' ') : [nameOf(rest[0]!), ...rest.slice(1)].join(' ')
}
