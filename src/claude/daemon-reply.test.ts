import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { controlSocketOf, daemonReply } from './daemon-reply.js'

const JOB = '0123abcd'

let dir: string
let server: Server | undefined

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ek-daemon-reply-'))
  await mkdir(join(dir, 'daemon'))
})

afterEach(async () => {
  await new Promise<void>((done) => (server === undefined ? done() : server.close(() => done())))
  server = undefined
  await rm(dir, { recursive: true, force: true })
})

// A socket in /tmp, as the CLI's own: macOS's temp folder under /var/folders passes the 104 bytes of a socket's path.
const socketPath = () => (process.platform === 'win32' ? `\\\\.\\pipe\\ek-test-${randomBytes(6).toString('hex')}` : `/tmp/ek-test-${randomBytes(6).toString('hex')}.sock`)

/** A daemon that answers each request line with what `answer` gives for it, and keeps the requests it got. */
async function daemon(answer: (request: Record<string, unknown>, index: number) => object | null): Promise<{ socket: string; got: Record<string, unknown>[] }> {
  const socket = socketPath()
  const got: Record<string, unknown>[] = []
  server = createServer((client) => {
    let buffer = ''
    client.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const end = buffer.indexOf('\n')
      if (end < 0) return
      const request = JSON.parse(buffer.slice(0, end)) as Record<string, unknown>
      got.push(request)
      const reply = answer(request, got.length - 1)
      if (reply === null) return
      client.end(`${JSON.stringify(reply)}\n`)
    })
  })
  await new Promise<void>((done) => server!.listen(socket, done))
  return { socket, got }
}

describe('daemonReply', () => {
  it('sends the reply with the folder control key and takes the daemon yes', async () => {
    await writeFile(join(dir, 'daemon', 'control.key'), 'secret-key\n')
    const { socket, got } = await daemon(() => ({ ok: true, op: 'reply' }))
    expect(await daemonReply(dir, JOB, 'rm -rf scratch\nplease', { socket })).toEqual({ ok: true })
    expect(got).toEqual([{ proto: 1, op: 'reply', short: JOB, text: 'rm -rf scratch\nplease', auth: 'secret-key' }])
  })

  it('tries again while the session is starting or not yet accepting replies', async () => {
    await writeFile(join(dir, 'daemon', 'control.key'), 'k')
    const { socket, got } = await daemon((_, index) => (index < 2 ? { ok: false, code: index === 0 ? 'ESTARTING' : 'ENOREPLY', error: 'later' } : { ok: true, op: 'reply' }))
    expect(await daemonReply(dir, JOB, 'hi', { socket, retryMs: 1 })).toEqual({ ok: true })
    expect(got).toHaveLength(3)
  })

  it('gives up after its retries', async () => {
    await writeFile(join(dir, 'daemon', 'control.key'), 'k')
    const { socket, got } = await daemon(() => ({ ok: false, code: 'ENOREPLY', error: "session isn't accepting replies right now" }))
    expect(await daemonReply(dir, JOB, 'hi', { socket, retryMs: 1, retries: 2 })).toEqual({ ok: false, code: 'ENOREPLY', error: "session isn't accepting replies right now" })
    expect(got).toHaveLength(3)
  })

  it('reads the key again once when the daemon refuses it, as the CLI does', async () => {
    const keyFile = join(dir, 'daemon', 'control.key')
    await writeFile(keyFile, 'old')
    const { socket, got } = await daemon((request) => {
      if (request.auth === 'new') return { ok: true, op: 'reply' }
      writeFileSync(keyFile, 'new')
      return { ok: false, code: 'EAUTH', error: 'key mismatch' }
    })
    expect(await daemonReply(dir, JOB, 'hi', { socket })).toEqual({ ok: true })
    expect(got.map((request) => request.auth)).toEqual(['old', 'new'])
  })

  it('refuses at once without the control key or with a job id the daemon does not key by', async () => {
    const { socket, got } = await daemon(() => ({ ok: true, op: 'reply' }))
    expect(await daemonReply(dir, JOB, 'hi', { socket })).toMatchObject({ ok: false, code: 'ENOKEY' })
    await writeFile(join(dir, 'daemon', 'control.key'), 'k')
    expect(await daemonReply(dir, 'not-a-job', 'hi', { socket })).toMatchObject({ ok: false, code: 'EJOB' })
    expect(got).toEqual([])
  })

  it('passes on a refusal it does not know, and an answer that is no reply', async () => {
    await writeFile(join(dir, 'daemon', 'control.key'), 'k')
    const { socket } = await daemon((_, index) => (index === 0 ? { ok: false, code: 'ENOJOB', error: 'session not found' } : { ok: true, op: 'ping' }))
    expect(await daemonReply(dir, JOB, 'hi', { socket })).toEqual({ ok: false, code: 'ENOJOB', error: 'session not found' })
    expect(await daemonReply(dir, JOB, 'hi', { socket })).toMatchObject({ ok: false, code: 'EANSWER' })
  })

  it('fails when no daemon listens or it never answers', async () => {
    await writeFile(join(dir, 'daemon', 'control.key'), 'k')
    expect(await daemonReply(dir, JOB, 'hi', { socket: socketPath() })).toMatchObject({ ok: false, code: 'ENOCONN' })
    const { socket } = await daemon(() => null)
    expect(await daemonReply(dir, JOB, 'hi', { socket, answerMs: 50 })).toMatchObject({ ok: false, code: 'ETIMEOUT' })
  })
})

describe('controlSocketOf', () => {
  it('names the Windows pipe by the folder pipe key, and none without a valid one', async () => {
    expect(await controlSocketOf(dir, { platform: 'win32' })).toBeUndefined()
    await writeFile(join(dir, 'daemon', 'pipe.key'), 'not hex')
    expect(await controlSocketOf(dir, { platform: 'win32' })).toBeUndefined()
    await writeFile(join(dir, 'daemon', 'pipe.key'), '0123456789abcdef\n')
    expect(await controlSocketOf(dir, { platform: 'win32' })).toBe('\\\\.\\pipe\\cc-daemon-0123456789abcdef-control')
  })

  it('names the unix socket by the uid and a hash of the folder path', async () => {
    const socket = await controlSocketOf('/home/john/.claude', { platform: 'linux', uid: 1000, env: {} })
    expect(socket).toMatch(/^\/tmp\/cc-daemon-1000\/[a-f0-9]{8}\/control\.sock$/)
    expect(await controlSocketOf('/home/john/.claude', { platform: 'linux', uid: 1000, env: {} })).toBe(socket)
    expect(await controlSocketOf('/home/john/.claude-other', { platform: 'linux', uid: 1000, env: {} })).not.toBe(socket)
    expect(await controlSocketOf('/home/john/.claude', { platform: 'linux', uid: 1000, env: { TERMUX_VERSION: '1', PREFIX: '/data/usr' } })).toMatch(/^\/data\/usr\/tmp\/cc-daemon-1000\//)
  })
})
