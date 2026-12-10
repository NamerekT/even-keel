import { spawn } from 'node:child_process'
import { RUN_KEY_ENV, SECRET_USE_PATH, Scrubber, secretNames, substitute } from './exec.js'

const USAGE = 'usage: ek-secret exec -- <command> [arguments with {{secret:<name>}}]'
const DEFAULT_URL = 'http://127.0.0.1:4747'
/** The wrapper's own failure: the command did not run. */
export const FAILED = 2

export interface ExecIo {
  env: NodeJS.ProcessEnv
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream
}

class Refused extends Error {}

/**
 * `ek-secret exec -- <command>` (BTN-2077, `docs/sessions/secrets.md`): asks the service for the value of each
 * `{{secret:<name>}}` with the session's launch key, runs the command with the values in its arguments and gives back
 * its output with every value masked; its exit code is the command's. A name the service does not give runs nothing.
 */
export async function ekSecret(argv: readonly string[], io: ExecIo): Promise<number> {
  const [verb, ...rest] = argv
  const command = rest[0] === '--' ? rest.slice(1) : rest
  if (verb !== 'exec' || command.length === 0) return refuse(io, USAGE)
  const key = io.env[RUN_KEY_ENV]?.trim() ?? ''
  if (key === '') return refuse(io, `${RUN_KEY_ENV} is not set: only a session Even Keel started with the secrets package can use a secret`)
  const values = new Map<string, string>()
  try {
    for (const name of secretNames(command)) values.set(name, await valueOf(io.env.EVEN_KEEL_URL?.trim() || DEFAULT_URL, key, name))
  } catch (error) {
    return refuse(io, error instanceof Error ? error.message : String(error))
  }
  const [bin, ...args] = substitute(command, values)
  return run(bin!, args, values, io)
}

function refuse(io: ExecIo, line: string): number {
  io.stderr.write(`ek-secret: ${line}\n`)
  return FAILED
}

async function valueOf(base: string, key: string, name: string): Promise<string> {
  let response: Response
  try {
    response = await fetch(`${base.replace(/\/+$/, '')}${SECRET_USE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, name }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    throw new Refused(`Even Keel did not answer at ${base}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const body = (await response.json().catch(() => ({}))) as { value?: unknown; error?: unknown }
  if (response.ok && typeof body.value === 'string') return body.value
  const reason = typeof body.error === 'string' ? body.error : `HTTP ${response.status}`
  throw new Refused(`the secret "${name}" is not given: ${reason}`)
}

function run(bin: string, args: string[], values: ReadonlyMap<string, string>, io: ExecIo): Promise<number> {
  return new Promise((resolve) => {
    const out = new Scrubber(values)
    const err = new Scrubber(values)
    let settled = false
    const child = spawn(bin, args, { stdio: ['inherit', 'pipe', 'pipe'], env: io.env, windowsHide: true })
    child.stdout.on('data', (chunk: Buffer) => io.stdout.write(out.push(chunk)))
    child.stderr.on('data', (chunk: Buffer) => io.stderr.write(err.push(chunk)))
    child.on('error', (error) => {
      if (settled) return
      settled = true
      const masked = new Scrubber(values)
      resolve(refuse(io, Buffer.concat([masked.push(Buffer.from(`the command did not start: ${error.message}`)), masked.end()]).toString()))
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      io.stdout.write(out.end())
      io.stderr.write(err.end())
      resolve(code ?? 1)
    })
  })
}
