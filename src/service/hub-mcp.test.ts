import { createServer, type Server } from 'node:http'
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { routeOf } from '../packages/launch.js'
import type { Queryable } from '../storage/database.js'
import { memoryDatabase } from '../storage/memory.js'
import { ATTACH_REFUSED } from '../tracker/attach-refusal.js'
import { HubMcp, machineFolderOf } from './hub-mcp.js'

let db: Queryable
let upstream: Server | undefined
let origin: string | undefined
let seen: { url: string; body: string }[]
let reply: { status: number; body: string }
/** An answer by the request's body, over `reply`. */
let replyTo: ((body: string) => { status: number; body: string }) | undefined
/** How long the gateway holds a request before it answers. */
let replyAfterMs: number
let lines: string[]

const hub = (timeoutMs?: number) =>
  new HubMcp({ db, origin: () => origin, own: () => 'm-own', projects: () => ['p-1', 'p-2'], log: (line) => void lines.push(line), ...(timeoutMs !== undefined && { timeoutMs }) })
const pool = (project: string, machine: string) => db.query('insert into project_machines (project_id, machine_id) values ($1, $2)', [project, machine])
const turnOff = (project: string, machine: string) => db.query('update project_machines set enabled = false where project_id = $1 and machine_id = $2', [project, machine])

beforeEach(async () => {
  db = await memoryDatabase()
  seen = []
  lines = []
  replyTo = undefined
  replyAfterMs = 0
  reply = { status: 200, body: '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"Commented."}]}}' }
  upstream = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      seen.push({ url: req.url ?? '', body })
      const answer = replyTo?.(body) ?? reply
      const send = () => res.writeHead(answer.status, { 'content-type': 'application/json', 'mcp-session-id': 'm-1' }).end(answer.body)
      if (replyAfterMs === 0) send()
      else setTimeout(send, replyAfterMs)
    })
  })
  await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(upstream.address() as { port: number }).port}`
})

afterEach(async () => {
  await new Promise((resolve) => upstream!.close(resolve))
})

const write = (path: string) => ({ path, message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'task_comment', arguments: { key: 'ABC-1', text: 'done' } } } })

describe('the hub’s side of a machine’s MCP servers (BTN-990)', () => {
  it('admits a machine only to the servers of the projects in its pool, and to /tasks alone: its calls are checked one by one', async () => {
    await pool('p-1', 'm-a')
    await pool('p-2', 'm-b')
    await pool('p-1', 'm-b')
    const relay = hub()
    expect(await relay.admits('m-a', '/tasks/p-1?task=ABC-1')).toBe(true)
    expect(await relay.admits('m-a', routeOf('p-1', 'huly', 'i1', 'huly'))).toBe(true)
    expect(await relay.admits('m-a', routeOf('p-2', 'huly', 'i1', 'huly'))).toBe(false)
    expect(await relay.admits('m-a', '/tasks')).toBe(true)
    expect(await relay.admits('m-z', '/tasks')).toBe(true)
    expect(await relay.admits('m-a', '/other')).toBe(false)
  })

  it("gives a call's project in the machine's pool, logging a refusal once until it is admitted there again (BTN-1573)", async () => {
    await pool('p-1', 'm-a')
    await turnOff('p-1', 'm-a')
    const relay = hub()
    const refusals = () => lines.filter((line) => line.includes('outside its pool'))
    expect(await relay.inPool('m-a', 'p-1')).toBe(true)
    expect(await relay.inPool('m-a', 'p-2')).toBe(false)
    expect(await relay.inPool('m-a', 'p-2')).toBe(false)
    expect((await relay.relay('m-a', { path: '/tasks/p-2', method: 'POST', headers: {}, body: '{}' })).status).toBe(403)
    expect(refusals()).toEqual(['link: machine m-a called the tasks server on project p-2, outside its pool: refused'])
    await pool('p-2', 'm-a')
    expect(await relay.inPool('m-a', 'p-2')).toBe(true)
    await db.query('delete from project_machines where project_id = $1 and machine_id = $2', ['p-2', 'm-a'])
    expect(await relay.inPool('m-a', 'p-2')).toBe(false)
    expect(refusals()).toHaveLength(2)
    expect(await relay.inPool('m-own', 'p-2')).toBe(true)
    expect(await relay.inPool('m-own', 'p-3')).toBe(false)
  })

  it('asks the hub’s gateway for an admitted machine and gives its answer back whole; refuses another one', async () => {
    await pool('p-1', 'm-a')
    const relay = hub()
    const answer = await relay.relay('m-a', { path: '/tasks/p-1?task=ABC-1', method: 'POST', headers: { 'content-type': 'application/json', cookie: 'x' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' })
    expect(answer).toEqual({ status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 'm-1' }, body: reply.body })
    expect(seen).toEqual([{ url: '/tasks/p-1?task=ABC-1', body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' }])
    expect((await relay.relay('m-z', { path: '/tasks/p-1', method: 'POST', headers: {}, body: '{}' })).status).toBe(403)
    expect(seen).toHaveLength(1)
    origin = undefined
    expect((await relay.relay('m-a', { path: '/tasks/p-1', method: 'POST', headers: {}, body: '{}' })).status).toBe(503)
  })

  it("waits for a slow answer past the limits of the process's fetch, which a secret request outlasts (BTN-2397)", async () => {
    await pool('p-1', 'm-a')
    const usual = getGlobalDispatcher()
    const short = new Agent({ headersTimeout: 50, bodyTimeout: 50 })
    setGlobalDispatcher(short)
    // undici looks at its timers about once a second.
    replyAfterMs = 2_500
    try {
      const answer = await hub().relay('m-a', { path: '/tasks/p-1', method: 'POST', headers: {}, body: '{}' })
      expect(answer).toMatchObject({ status: 200, body: reply.body })
    } finally {
      setGlobalDispatcher(usual)
      await short.close()
    }
  })

  it('answers 502 once its own limit is over, and when the gateway cuts the connection', async () => {
    await pool('p-1', 'm-a')
    const ask = (relay: HubMcp) => relay.relay('m-a', { path: '/tasks/p-1', method: 'POST', headers: {}, body: '{}' })
    replyAfterMs = 400
    expect((await ask(hub(50))).status).toBe(502)
    upstream!.closeAllConnections()
    replyAfterMs = 0
    upstream!.prependListener('request', (req) => req.socket.destroy())
    expect((await ask(hub())).status).toBe(502)
    expect(lines.filter((line) => line.includes('did not answer /tasks/p-1'))).toHaveLength(2)
  })

  it('logs a refusal once for a machine and a project until it is admitted there again (BTN-1325)', async () => {
    const relay = hub()
    const ask = (path: string) => relay.relay('m-a', { path, method: 'POST', headers: {}, body: '{}' })
    const refusals = () => lines.filter((line) => line.includes('outside its pool'))
    expect((await ask('/tasks/p-1')).status).toBe(403)
    expect((await ask(routeOf('p-1', 'agent-bridge', 'i1', 'memory'))).status).toBe(403)
    expect((await ask('/tasks/p-1')).status).toBe(403)
    expect(refusals()).toEqual(['link: machine m-a asked /tasks/p-1, a server of a project outside its pool: refused'])
    expect((await ask('/tasks/p-2')).status).toBe(403)
    expect(refusals()).toHaveLength(2)

    await pool('p-1', 'm-a')
    expect((await ask('/tasks/p-1')).status).toBe(200)
    await db.query('delete from project_machines where project_id = $1 and machine_id = $2', ['p-1', 'm-a'])
    expect((await ask('/tasks/p-1')).status).toBe(403)
    expect(refusals()).toHaveLength(3)
  })

  it('admits a machine turned off in the pool: it is briefed the project, installs its packages and finishes its task there (BTN-1517)', async () => {
    await pool('p-1', 'm-a')
    await pool('p-2', 'm-a')
    await turnOff('p-1', 'm-a')
    const relay = hub()
    expect(await relay.admits('m-a', routeOf('p-1', 'agent-bridge', 'i1', 'memory'))).toBe(true)
    expect(await relay.admits('m-a', '/tasks/p-1?task=ABC-1')).toBe(true)
    expect(await relay.admits('m-a', '/tasks')).toBe(true)
    expect((await relay.relay('m-a', { path: '/tasks/p-1', method: 'POST', headers: {}, body: '{}' })).status).toBe(200)
    expect(lines.filter((line) => line.includes('outside its pool'))).toEqual([])
  })

  it('admits the hub’s own machine to every project: it is briefed every one, in its pool or not (BTN-1517)', async () => {
    await pool('p-1', 'm-own')
    await turnOff('p-1', 'm-own')
    const relay = hub()
    expect(await relay.admits('m-own', routeOf('p-1', 'agent-bridge', 'i1', 'memory'))).toBe(true)
    expect(await relay.admits('m-own', routeOf('p-2', 'agent-bridge', 'i1', 'memory'))).toBe(true)
    expect(await relay.admits('m-own', '/tasks')).toBe(true)
    expect(await relay.admits('m-own', routeOf('p-3', 'agent-bridge', 'i1', 'memory'))).toBe(false)
    expect(await relay.admits('m-own', '/other')).toBe(false)
  })

  it('makes a kept write once it is back; throws while its gateway cannot, drops one the tasks server refused', async () => {
    await pool('p-1', 'm-a')
    const relay = hub()
    await relay.write('m-a', write('/tasks/p-1?task=ABC-1'))
    expect(JSON.parse(seen[0]!.body)).toMatchObject({ params: { name: 'task_comment' } })
    expect(lines.at(-1)).toMatch(/delivered a task_comment/)
    reply = { status: 200, body: '{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[{"type":"text","text":"no such task"}]}}' }
    await relay.write('m-a', write('/tasks/p-1'))
    expect(lines.at(-1)).toMatch(/dropped: no such task/)
    await relay.write('m-z', write('/tasks/p-1'))
    expect(lines.at(-1)).toMatch(/dropped: answered 403/)
    origin = undefined
    await expect(relay.write('m-a', write('/tasks/p-1'))).rejects.toThrow(/503/)
  })

  it('sends a kept write again without its files when they were refused, but not one that is only files (BTN-2205)', async () => {
    await pool('p-1', 'm-a')
    const relay = hub()
    const kept = (name: string, args: Record<string, unknown>) => ({ path: '/tasks/p-1', message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })
    const sent = () => seen.map((each) => (JSON.parse(each.body) as { params: { arguments: unknown } }).params.arguments)
    replyTo = (body) => (body.includes('"attach"')
      ? { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: `too big. ${ATTACH_REFUSED}` }] } }) }
      : reply)
    await relay.write('m-a', kept('task_comment', { key: 'ABC-1', text: 'done', attach: ['shot.png'] }))
    expect(sent()).toEqual([{ key: 'ABC-1', text: 'done', attach: ['shot.png'] }, { key: 'ABC-1', text: 'done' }])
    expect(lines.at(-1)).toMatch(/delivered a task_comment/)
    seen = []
    await relay.write('m-a', kept('tasks_create', { tasks: [{ title: 'A', attach: ['shot.png'] }, { title: 'B' }] }))
    expect(sent()[1]).toEqual({ tasks: [{ title: 'A' }, { title: 'B' }] })
    seen = []
    await relay.write('m-a', kept('task_update', { key: 'ABC-1', attach: ['shot.png'] }))
    expect(seen).toHaveLength(1)
    expect(lines.at(-1)).toMatch(/dropped: too big/)
  })
})

describe('the working folder of a call on the machine', () => {
  const ctx = {
    sessions: [{ task: 'ABC-1', lamp: 'busy', cwd: 'D:/work/abc-1' }, { task: 'ABC-2', lamp: 'finished', cwd: 'D:/work/abc-2' }],
    configStore: { current: { projects: { 'p-1': 'D:/repos/one', 'p-2': 'D:/repos/two' } } },
    readers: () => ({ projects: { 'p-1': {}, 'p-2': {} }, keys: { 'p-1': 'ABC', 'p-2': 'XYZ' }, trackers: {}, trackerProjects: {}, owners: {} }),
  } as unknown as Parameters<typeof machineFolderOf>[0]

  it('is the live session’s worktree, else the repository of the project the call names, else of the address', () => {
    expect(machineFolderOf(ctx, { project: 'p-1', task: 'ABC-1' }, 'ABC-1')).toBe('D:/work/abc-1')
    expect(machineFolderOf(ctx, { project: 'p-1', task: 'ABC-2' }, null)).toBe('D:/repos/one')
    expect(machineFolderOf(ctx, { project: null, task: null }, 'XYZ-4')).toBe('D:/repos/two')
    expect(machineFolderOf(ctx, { project: null, task: null }, 'xyz')).toBe('D:/repos/two')
    expect(machineFolderOf(ctx, { project: null, task: null }, 'NOPE-1')).toBeNull()
  })
})
