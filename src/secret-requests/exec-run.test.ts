import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { RUN_KEY_ENV, SECRET_USE_PATH } from './exec.js'
import { ekSecret, FAILED } from './exec-run.js'

const asked: { key: unknown; name: unknown }[] = []
let server: Server
let url: string

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      const parsed = JSON.parse(body) as { key: unknown; name: unknown }
      asked.push(parsed)
      const known = request.url === SECRET_USE_PATH && parsed.key === 'k1' && parsed.name === 'api-key'
      response.writeHead(known ? 200 : 404, { 'content-type': 'application/json' })
      response.end(JSON.stringify(known ? { value: 's3cr3t-value' } : { error: 'it was not given to this session' }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

async function exec(argv: string[], env: NodeJS.ProcessEnv = { [RUN_KEY_ENV]: 'k1', EVEN_KEEL_URL: url }) {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const out: Buffer[] = []
  const err: Buffer[] = []
  stdout.on('data', (chunk: Buffer) => out.push(chunk))
  stderr.on('data', (chunk: Buffer) => err.push(chunk))
  const code = await ekSecret(argv, { env: { ...process.env, ...env }, stdout, stderr })
  return { code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() }
}

const node = (script: string) => ['exec', '--', process.execPath, '-e', script]

describe('ek-secret exec (BTN-2077)', () => {
  it("runs the command with the value in its argument and masks it in both streams; the exit code is the command's", async () => {
    const run = await exec([...node('console.log("got " + process.argv[1]); console.error(process.argv[1]); process.exit(3)'), '{{secret:api-key}}'])
    expect(run).toEqual({ code: 3, out: 'got [secret:api-key]\n', err: '[secret:api-key]\n' })
  })

  it('runs nothing for a name the service does not give', async () => {
    const run = await exec([...node('console.log("ran")'), '{{secret:other}}'])
    expect(run.code).toBe(FAILED)
    expect(run.out).toBe('')
    expect(run.err).toContain('the secret "other" is not given: it was not given to this session')
  })

  it('runs nothing outside a session Even Keel gave a launch key', async () => {
    const run = await exec([...node('console.log("ran")'), '{{secret:api-key}}'], { [RUN_KEY_ENV]: '' })
    expect(run).toMatchObject({ code: FAILED, out: '' })
    expect(run.err).toContain(RUN_KEY_ENV)
  })

  it('refuses a call without exec or a command', async () => {
    expect((await exec(['run', 'ls'])).code).toBe(FAILED)
    expect((await exec(['exec', '--'])).err).toContain('usage: ek-secret exec')
  })

  it('masks the value in the error of a command that did not start', async () => {
    const run = await exec(['exec', '--', '/no/such/{{secret:api-key}}'])
    expect(run.code).toBe(FAILED)
    expect(run.err).toContain('[secret:api-key]')
    expect(run.err).not.toContain('s3cr3t-value')
  })
})
