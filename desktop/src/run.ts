import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { stripAnsi } from '../../src/ansi.js'

export interface Ran {
  /** `null` — it did not start, or was killed. */
  code: number | null
  /** What it printed, errors included. */
  output: string
}

/** With what it answered alone, without its warnings. */
export interface Told extends Ran {
  stdout: string
}

export interface RunOptions {
  /** The Node.js the command's own children get. */
  node?: string | undefined
  /** Ends the command; its `code` is then `null`. */
  stop?: AbortSignal | undefined
  cwd?: string | undefined
  /** Handed to it on its standard input: the place for a secret, which a command line would show to every program. */
  input?: string | undefined
  env?: NodeJS.ProcessEnv | undefined
}

/** The environment of a command: the chosen Node.js first, since the packages' own scripts look for `node` on `PATH`. */
function childEnv(node: string | undefined, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base }
  delete env.ELECTRON_RUN_AS_NODE
  if (node === undefined) return env
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'Path'
  env[key] = `${dirname(node)};${env[key] ?? ''}`
  return env
}

/** Kept of a command's output: enough for its end, whatever it printed before. */
const OUTPUT = 100_000

/** Runs a command with no window; `heard` gets all it has printed so far. */
export function run([program, ...args]: string[], heard: (output: string) => void, { node, stop, cwd, input, env = process.env }: RunOptions = {}): Promise<Told> {
  return new Promise((resolve) => {
    let output = ''
    let stdout = ''
    const child = spawn(program!, args, { env: childEnv(node, env), cwd, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], signal: stop })
    for (const stream of [child.stdout!, child.stderr!]) {
      stream.setEncoding('utf8').on('data', (text: string) => {
        if (stream === child.stdout) stdout += text
        output = (output + text).slice(-OUTPUT)
        heard(output)
      })
    }
    // A command may end without reading it.
    child.stdin?.on('error', () => {}).end(input)
    child.on('error', (error) => resolve({ code: null, output: `${output}${error.message}`, stdout }))
    child.on('close', (code) => resolve({ code, output, stdout }))
  })
}

const LINES = 200

/** A command's output as a person reads it: a line drawn over by `\r` in its last state, no colours, no blank lines. */
export function tidyOutput(text: string): string {
  const lines = stripAnsi(text)
    .split(/\r?\n/)
    .map((line) => line.split('\r').findLast((part) => part.trim() !== '') ?? '')
  return lines.filter((line) => line.trim() !== '').slice(-LINES).join('\n')
}
