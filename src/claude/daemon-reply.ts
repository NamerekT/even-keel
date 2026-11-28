import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join, posix, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

/** The control protocol's version the daemon of CLI 2.1.332 speaks (`proto` of every request). */
const PROTO = 1
/** A job's id as the daemon keys it: the first 8 hex characters of the session's id. */
const JOB = /^[a-f0-9]{8}$/
const PIPE_KEY = /^[a-f0-9]{16}$/
/** The CLI's own client waits as long for an answer. */
const ANSWER_MS = 5000
/** Codes after which the daemon may take the same reply a moment later: the CLI's client retries them too. */
const LATER = new Set(['ESTARTING', 'ENOREPLY', 'ERESPAWNING'])
const RETRIES = 5
const RETRY_MS = 200

export type DaemonReply = { ok: true } | { ok: false; code: string; error: string }

export interface DaemonReplyOptions {
  /** The control socket to use instead of the folder's (tests). */
  socket?: string
  platform?: NodeJS.Platform
  uid?: number
  env?: NodeJS.ProcessEnv
  answerMs?: number
  retries?: number
  retryMs?: number
}

/**
 * The control socket of the daemon of the account folder `dir`, as CLI 2.1.332 names it: on Windows the pipe
 * `\\.\pipe\cc-daemon-<daemon/pipe.key>-control`, elsewhere `/tmp/cc-daemon-<uid>/<sha256 of the folder's path, 8 hex>/control.sock`
 * (`$PREFIX/tmp` under Termux). `undefined` — no daemon ever ran there (no `pipe.key` on Windows).
 */
export async function controlSocketOf(dir: string, options: Pick<DaemonReplyOptions, 'platform' | 'uid' | 'env'> = {}): Promise<string | undefined> {
  const platform = options.platform ?? process.platform
  if (platform === 'win32') {
    const key = (await readFile(join(dir, 'daemon', 'pipe.key'), 'utf8').catch(() => '')).trim()
    return PIPE_KEY.test(key) ? `\\\\.\\pipe\\cc-daemon-${key}-control` : undefined
  }
  const env = options.env ?? process.env
  const uid = options.uid ?? process.getuid?.() ?? 0
  const base = env.TERMUX_VERSION && env.PREFIX ? posix.join(env.PREFIX, 'tmp') : '/tmp'
  const folder = createHash('sha256').update(resolve(dir)).digest('hex').slice(0, 8)
  return posix.join(base, `cc-daemon-${uid}`, folder, 'control.sock')
}

async function controlKeyOf(dir: string): Promise<string | undefined> {
  const key = (await readFile(join(dir, 'daemon', 'control.key'), 'utf8').catch(() => '')).trim()
  return key === '' || key.length > 4096 ? undefined : key
}

/** One request on the control socket: a JSON line out, the first JSON line back. */
function request(socket: string, body: object, answerMs: number): Promise<Record<string, unknown>> {
  return new Promise((done) => {
    let settled = false
    let buffer = ''
    const client = connect(socket)
    const finish = (answer: Record<string, unknown>) => {
      if (settled) return
      settled = true
      client.destroy()
      done(answer)
    }
    client.setTimeout(answerMs, () => finish({ ok: false, code: 'ETIMEOUT', error: 'the daemon did not answer in time' }))
    client.on('error', (error) => finish({ ok: false, code: 'ENOCONN', error: error.message }))
    client.once('connect', () => client.write(`${JSON.stringify(body)}\n`))
    client.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const end = buffer.indexOf('\n')
      if (end < 0) return
      try {
        const answer = JSON.parse(buffer.slice(0, end)) as unknown
        finish(typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : { ok: false, code: 'EANSWER', error: 'not an object' })
      } catch {
        finish({ ok: false, code: 'EANSWER', error: 'the daemon answered with no JSON' })
      }
    })
    client.once('close', () => finish({ ok: false, code: 'ENOCONN', error: 'the daemon closed the connection without an answer' }))
  })
}

/**
 * Types `text` into the live `--bg` session of job `job` through the daemon of the account folder `dir` (BTN-1824,
 * `docs/sessions/chat.md`, "The daemon's typed reply"): the request `claude agents` answers a session from its peek
 * with. The daemon pastes the text into the session's terminal and presses Enter, so the session gets its user's own
 * prompt. An internal protocol of the CLI: any refusal, an unknown answer included, is `ok: false` and the caller goes
 * another way. Never creates the daemon's keys.
 */
export async function daemonReply(dir: string, job: string, text: string, options: DaemonReplyOptions = {}): Promise<DaemonReply> {
  if (!JOB.test(job)) return { ok: false, code: 'EJOB', error: `not a daemon job id: ${job}` }
  let key = await controlKeyOf(dir)
  if (key === undefined) return { ok: false, code: 'ENOKEY', error: 'the folder has no daemon control key' }
  const socket = options.socket ?? (await controlSocketOf(dir, options))
  if (socket === undefined) return { ok: false, code: 'ENOCONN', error: 'the folder has no daemon pipe key' }
  const send = (auth: string) => request(socket, { proto: PROTO, op: 'reply', short: job, text, auth }, options.answerMs ?? ANSWER_MS)
  let answer = await send(key)
  for (let tries = 0; answer.ok !== true && LATER.has(String(answer.code)) && tries < (options.retries ?? RETRIES); tries++) {
    await delay(options.retryMs ?? RETRY_MS)
    answer = await send(key)
  }
  if (answer.ok !== true && answer.code === 'EAUTH') {
    const fresh = await controlKeyOf(dir)
    if (fresh !== undefined && fresh !== key) {
      key = fresh
      answer = await send(key)
    }
  }
  if (answer.ok === true && answer.op === 'reply') return { ok: true }
  return { ok: false, code: typeof answer.code === 'string' ? answer.code : 'EANSWER', error: typeof answer.error === 'string' ? answer.error : JSON.stringify(answer) }
}
