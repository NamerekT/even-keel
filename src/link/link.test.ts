import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bench } from './link.fixture.js'
import type { FolderMarks, FolderOwner, MachineEnd } from './machine.js'
import {
  API_VERSION, ASSIGN_COMMAND, COMMAND_TRIES, FAILED_EVENT, HEARTBEAT_MS, INTERRUPTED_EVENT, INVITE_MS, LARGE_COMMAND_BYTES, REFUSED_EVENT, SNAPSHOT_TOO_LARGE_EVENT, TAKEN_EVENT, bearerOf, encodeToken, isRefusal, parseToken, type MachineAbout, type VersionRefusal,
} from './protocol.js'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const ABOUT: MachineAbout = {
  host: 'example-laptop', os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: { claude: '2.1.0', codex: null }, gitUser: true, root: '/home/example/projects',
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

describe('the hub ↔ machine link', () => {
  let running: MachineEnd[] = []
  let stopHub: (() => void) | undefined

  const started = async (options: Parameters<Awaited<ReturnType<typeof bench>>['machine']>[0] = {}) => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const machine = made.machine(options)
    running.push(machine)
    await machine.start()
    await tick()
    return { ...made, end: machine, id: made.token.machine }
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    for (const machine of running) machine.stop()
    running = []
    stopHub?.()
    vi.useRealTimers()
  })

  it('shakes hands, posts the snapshot first and is online', async () => {
    const { wire, end, snapshots, presence, hubStore, id } = await started()
    expect(wire.opens.map((open) => open.hello)).toEqual([{ api: API_VERSION, host: 'example-host', lastCommand: 0 }])
    expect(wire.posts[0]?.kind).toBe('snapshot')
    expect(snapshots).toEqual([{ sessions: [] }])
    expect(end.status()).toEqual({ state: 'online' })
    expect(presence).toEqual(['online'])
    expect(hubStore.machines.get(id)?.host).toBe('example-host')
  })

  it('carries a request to an MCP server of the hub and its answer', async () => {
    const { end, asked, id } = await started()
    const answer = await end.mcp({ path: '/tasks/example', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(answer).toEqual({ status: 200, headers: { 'content-type': 'application/json' }, body: '{"echo":"/tasks/example"}' })
    expect(asked).toEqual([{ machine: id, request: { path: '/tasks/example', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } }])
  })

  it('has no answer of the hub for an MCP request while the hub is away, and stays connected after a lost one', async () => {
    const { end, wire, asked } = await started()
    const request = { path: '/tasks', method: 'POST', headers: {}, body: '{}' }
    wire.loseAnswers = true
    expect(await end.mcp(request)).toBeUndefined()
    wire.loseAnswers = false
    expect(end.status().state).toBe('online')
    end.stop()
    expect(await end.mcp(request)).toBeUndefined()
    expect(asked).toHaveLength(1)
  })

  it('carries a hook’s request to the hub’s page and its answer; none while the hub is away (BTN-1260)', async () => {
    const { end, wire, hooked, id } = await started()
    const request = { method: 'POST', path: '/api/sessions/s-1/mail', body: '{"event":"PreToolUse"}' }
    expect(await end.hook(request)).toEqual({ status: 200, body: '{"echo":"/api/sessions/s-1/mail"}' })
    expect(hooked).toEqual([{ machine: id, request }])
    wire.down = true
    expect(await end.hook(request)).toBeUndefined()
    wire.down = false
    end.stop()
    expect(await end.hook(request)).toBeUndefined()
    expect(hooked).toHaveLength(1)
  })

  it('carries Tally rows to the hub; not taken while its stats are off or the hub is away (BTN-1280)', async () => {
    const { end, wire, tallied, tallyOn, id } = await started()
    const rows = { lines: [], messages: [], calls: [], results: [], sessions: [{ sessionId: 's-1' }] }
    expect(await end.tally(rows)).toBe(true)
    expect(tallied).toEqual([{ machine: id, rows }])
    tallyOn.on = false
    expect(await end.tally(rows)).toBe(false)
    tallyOn.on = true
    wire.down = true
    expect(await end.tally(rows)).toBe(false)
    wire.down = false
    end.stop()
    expect(await end.tally(rows)).toBe(false)
    expect(tallied).toHaveLength(1)
  })

  it('asks the hub for the tokens of a project’s remotes for one git call; none while the hub is away (BTN-1541)', async () => {
    const { end, wire, credentialed, id } = await started()
    const url = 'https://github.com/john/repo.git'
    expect(await end.credentials(PROJECT, [url])).toEqual([{ url, username: 'x-access-token', password: 'ghp_example', profile: { id: 'p1', name: 'John GitHub' } }])
    expect(credentialed).toEqual([{ machine: id, project: PROJECT, urls: [url] }])
    wire.down = true
    expect(await end.credentials(PROJECT, [url])).toEqual([])
    wire.down = false
    end.stop()
    expect(await end.credentials(PROJECT, [url])).toEqual([])
    expect(credentialed).toHaveLength(1)
  })

  it('numbers the commands per machine and runs them in order', async () => {
    const { hub, id, ran, hubStore } = await started()
    expect(await hub.send(id, { type: 'example.first' })).toBe(1)
    expect(await hub.send(id, { type: 'example.second' })).toBe(2)
    expect(await hub.send(id, { type: 'example.third' })).toBe(3)
    await tick()
    expect(ran.map((command) => [command.seq, command.type])).toEqual([[1, 'example.first'], [2, 'example.second'], [3, 'example.third']])
    // The machine named them as taken, so the hub keeps them no longer.
    expect(hubStore.commands.get(id)).toEqual([])
  })

  it('numbers the events of the machine and the hub takes each once', async () => {
    const { end, taken, machineStore } = await started()
    expect(await end.emit('example.started', { task: 'ABC-1' })).toBe(1)
    expect(await end.emit('example.idle')).toBe(2)
    await tick()
    expect(taken.map((event) => [event.seq, event.type])).toEqual([[1, 'example.started'], [2, 'example.idle']])
    expect(machineStore.outbox).toEqual([])
  })

  it('keeps a command for a machine that is away and sends it at the next connection', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    expect(await made.hub.send(made.token.machine, { type: 'example.first' })).toBe(1)
    const machine = made.machine()
    running.push(machine)
    await machine.start()
    await tick()
    expect(made.ran.map((command) => command.seq)).toEqual([1])
  })

  it('sends again a command lost on the way, and the machine runs it once', async () => {
    const { hub, id, ran, wire } = await started()
    wire.mute = true
    await hub.send(id, { type: 'example.lost' })
    await tick()
    expect(ran).toEqual([])
    wire.mute = false
    wire.cut()
    await tick(1_000)
    expect(wire.opens).toHaveLength(2)
    expect(ran.map((command) => command.seq)).toEqual([1])
    wire.replay({ kind: 'command', command: { seq: 1, type: 'example.lost' } })
    await tick()
    expect(ran).toHaveLength(1)
  })

  it('does not run a command again after a restart of the machine', async () => {
    const made = await started()
    await made.hub.send(made.id, { type: 'example.once' })
    await tick()
    made.end.stop()
    const again = made.machine()
    running.push(again)
    await again.start()
    await tick()
    expect(made.wire.opens.at(-1)?.hello.lastCommand).toBe(1)
    made.wire.replay({ kind: 'command', command: { seq: 1, type: 'example.once' } })
    await tick()
    expect(made.ran).toHaveLength(1)
  })

  it('numbers on from the machine after the hub\'s database went back to an older copy (BTN-2161)', async () => {
    const made = await started()
    for (const type of ['example.first', 'example.second', 'example.third']) await made.hub.send(made.id, { type })
    await tick()
    made.end.stop()
    made.hubStore.machines.get(made.id)!.lastCommand = 1
    const again = made.machine()
    running.push(again)
    await again.start()
    await tick()
    expect(await made.hub.send(made.id, { type: 'example.fourth' })).toBe(4)
    await tick()
    expect(made.ran.map((command) => command.type)).toEqual(['example.first', 'example.second', 'example.third', 'example.fourth'])
  })

  it('keeps the events while the hub is away and sends them in order after the snapshot', async () => {
    const { wire, end, taken } = await started()
    wire.down = true
    wire.cut()
    await tick()
    await end.emit('example.one')
    await end.emit('example.two')
    await end.emit('example.three')
    expect(end.status().state).toBe('offline')
    wire.down = false
    const before = wire.posts.length
    await tick(1_000)
    expect(wire.posts.slice(before).map((entry) => entry.kind)).toEqual(['snapshot', 'events'])
    expect(taken.map((event) => event.seq)).toEqual([1, 2, 3])
  })

  it('drops the events the hub has taken when the answer was lost', async () => {
    const { wire, end, taken, machineStore } = await started()
    wire.loseAnswers = true
    await end.emit('example.one')
    await tick()
    expect(taken.map((event) => event.seq)).toEqual([1])
    expect(machineStore.outbox).toHaveLength(1)
    wire.loseAnswers = false
    await tick(1_000)
    await end.emit('example.two')
    await tick()
    expect(taken.map((event) => event.seq)).toEqual([1, 2])
    expect(machineStore.outbox).toEqual([])
  })

  it('brings an event again when the hub could not take it', async () => {
    const { end, taken, refuseEvents, wire } = await started()
    refuseEvents.on = true
    await end.emit('example.one')
    await end.emit('example.two')
    await tick()
    expect(taken).toEqual([])
    refuseEvents.on = false
    await tick(HEARTBEAT_MS)
    expect(taken.map((event) => event.seq)).toEqual([1, 2])
    expect(wire.opens).toHaveLength(1)
  })

  it('sends events over the body limit in smaller posts and gives up only an event over it alone (BTN-1559)', async () => {
    const { wire, end, taken, machineStore, log } = await started()
    wire.down = true
    wire.cut()
    await tick()
    for (const name of ['one', 'two', 'three']) await end.emit(`example.${name}`, 'x'.repeat(600))
    await end.emit('example.huge', 'x'.repeat(5_000))
    await end.emit('example.after')
    wire.bodyLimit = 1_500
    wire.down = false
    await tick(1_000)
    expect(taken.map((event) => event.seq)).toEqual([1, 2, 3, 5])
    expect(machineStore.outbox).toEqual([])
    expect(end.status()).toEqual({ state: 'online' })
    expect(log.filter((line) => line.includes('is not sent'))).toEqual([
      expect.stringMatching(/^link: event 4 \(example\.huge\) is not sent: a post of 0\.0 MB to \/link\/events is over the hub's limit of 8\.0 MB; its largest parts: body \(3 parts\): events 5 KB/),
    ])
  })

  it('answers a command whose result is over the body limit with a refusal, so the hub\'s call does not wait (EKR-230)', async () => {
    const { wire, end, taken } = await started()
    wire.bodyLimit = 1_500
    await end.emit('command.done', { seq: 7, value: { type: 'video/mp4', data: 'x'.repeat(5_000) } })
    await tick(1_000)
    expect(taken.map((event) => [event.type, event.payload])).toEqual([
      ['command.done', { seq: 7, notice: { code: 'machine.answerTooLarge', params: { size: expect.stringMatching(/ MB$/), limit: '8.0 MB' } } }],
    ])
  })

  it('tells a snapshot over the body limit once and tries it again only every 30 s (BTN-1559)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const tasks = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`ABC-${index}`, 'x'.repeat(200)]))
    let large = true
    const end = made.machine({ snapshot: () => (large ? { facts: { tasks } } : { sessions: [] }) })
    running.push(end)
    made.wire.bodyLimit = 2_000
    await end.start()
    await tick()
    expect(end.status()).toEqual({ state: 'offline', notice: 'link.tooLarge' })
    const count = made.wire.opens.length
    await tick(29_999)
    expect(made.wire.opens).toHaveLength(count)
    await tick(1)
    expect(made.wire.opens).toHaveLength(count + 1)
    expect(end.status().notice).toBe('link.tooLarge')
    expect(made.log.filter((line) => line.startsWith("link: the machine's state is not sent"))).toEqual([
      expect.stringContaining('/link/snapshot is over the hub\'s limit of 8.0 MB; its largest parts: body (3 parts): snapshot 5 KB, connection 1 KB, lastCommand 1 KB; snapshot (1 parts): facts 5 KB; snapshot.facts (1 parts): tasks 5 KB; snapshot.facts.tasks (20 parts): ABC-0 1 KB'),
    ])
    large = false
    await tick(30_000)
    expect(end.status()).toEqual({ state: 'online' })
    expect(made.snapshots).toEqual([{ sessions: [] }])
  })

  it('tells the hub at every try that its snapshot is over the limit, with the events its outbox holds (BTN-1560)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const tasks = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`ABC-${index}`, 'x'.repeat(200)]))
    const end = made.machine({ snapshot: () => ({ facts: { tasks } }) })
    running.push(end)
    made.wire.bodyLimit = 2_000
    await made.machineStore.appendEvent('example.done', 0, { seq: 1 })
    await end.start()
    await tick()
    expect(made.snapshots).toEqual([])
    expect(made.taken.map((event) => event.type)).toEqual(['example.done', SNAPSHOT_TOO_LARGE_EVENT])
    expect(made.taken[1]!.payload).toEqual({ bytes: expect.any(Number), parts: expect.stringContaining('snapshot.facts.tasks (20 parts)') })
    expect((made.taken[1]!.payload as { bytes: number }).bytes).toBeGreaterThan(2_000)
    expect(made.machineStore.outbox).toEqual([])
    expect(end.status()).toEqual({ state: 'offline', notice: 'link.tooLarge' })
    await tick(30_000)
    expect(made.taken.map((event) => event.type)).toEqual(['example.done', SNAPSHOT_TOO_LARGE_EVENT, SNAPSHOT_TOO_LARGE_EVENT])
  })

  it('posts the snapshot first after every reconnect', async () => {
    const { wire, snapshots } = await started()
    for (const round of [2, 3]) {
      const before = wire.posts.length
      wire.cut()
      await tick(1_000)
      expect(wire.opens).toHaveLength(round)
      expect(wire.posts[before]?.kind).toBe('snapshot')
      expect(snapshots).toHaveLength(round)
    }
  })

  it('waits 1, 2, 4 … 30 s between the attempts and starts over after a handshake', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    made.wire.down = true
    const machine = made.machine()
    running.push(machine)
    const from = Date.now()
    await machine.start()
    await tick(125_000)
    expect(made.wire.opens.map((open) => (open.at - from) / 1_000)).toEqual([0, 1, 3, 7, 15, 31, 61, 91, 121])
    made.wire.down = false
    await tick(30_000)
    expect(machine.status()).toEqual({ state: 'online' })
    const count = made.wire.opens.length
    made.wire.cut()
    await tick(1_000)
    expect(made.wire.opens).toHaveLength(count + 1)
  })

  it('stays connected while the pulse goes both ways', async () => {
    const { wire, end, presence } = await started()
    await tick(HEARTBEAT_MS * 15)
    expect(wire.opens).toHaveLength(1)
    expect(presence).toEqual(['online'])
    expect(end.status()).toEqual({ state: 'online' })
    expect(wire.posts.filter((entry) => entry.kind === 'events').length).toBeGreaterThanOrEqual(14)
  })

  it('breaks the connection on the machine after two missed pulses of the hub', async () => {
    const { wire, end } = await started()
    await tick(HEARTBEAT_MS)
    wire.mute = true
    await tick(HEARTBEAT_MS * 2 - 1)
    expect(wire.opens).toHaveLength(1)
    await tick(1)
    expect(end.status().state).not.toBe('online')
    wire.mute = false
    await tick(1_000)
    expect(wire.opens).toHaveLength(2)
    // The stream had worked before: this is a break, not a proxy that keeps the stream.
    expect(end.status()).toEqual({ state: 'online' })
  })

  it('takes the hub for alive while the bytes of a frame come, and for gone two pulses after the last of them (EKR-240)', async () => {
    const { wire, end } = await started()
    await tick(HEARTBEAT_MS)
    wire.mute = true
    for (let passed = 0; passed < HEARTBEAT_MS * 5; passed += HEARTBEAT_MS) {
      await tick(HEARTBEAT_MS)
      wire.bytes()
    }
    expect(wire.opens).toHaveLength(1)
    expect(end.contact()).toBe(Date.now())
    await tick(HEARTBEAT_MS * 2)
    expect(end.status().state).not.toBe('online')
  })

  it('does not take bytes without a single frame for a stream that flows (EKR-240)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    made.wire.hold = true
    const machine = made.machine()
    running.push(machine)
    await machine.start()
    await tick(HEARTBEAT_MS)
    made.wire.bytes()
    await tick(HEARTBEAT_MS)
    expect(machine.status()).toEqual({ state: 'offline', notice: 'link.buffered' })
  })

  describe('a large command the machine cannot take (EKR-240)', () => {
    const large = { type: 'example.file', payload: { data: 'x'.repeat(LARGE_COMMAND_BYTES) } }

    it('is given up after three connections, and the commands behind it go on', async () => {
      const { hub, id, wire, ran, log, undelivered, hubStore } = await started()
      wire.choke = 1
      await hub.send(id, large)
      await hub.send(id, { type: 'example.after' })
      await tick((HEARTBEAT_MS * 2 + 1_000) * COMMAND_TRIES)
      expect(wire.opens).toHaveLength(1 + COMMAND_TRIES)
      expect(undelivered).toEqual([])
      expect(ran).toEqual([])
      await tick(HEARTBEAT_MS * 2 + 1_000)
      expect(undelivered).toEqual([{ machine: id, seq: 1, type: 'example.file', bytes: expect.any(Number) }])
      expect(undelivered[0]!.bytes).toBeGreaterThan(LARGE_COMMAND_BYTES)
      expect(ran.map((command) => command.type)).toEqual(['example.after'])
      expect(log.filter((line) => line.includes('command 1 (example.file)'))).toHaveLength(1)
      await tick(HEARTBEAT_MS)
      expect(hubStore.commands.get(id)).toEqual([])
      expect(wire.opens).toHaveLength(2 + COMMAND_TRIES)
    })

    it('is not given up when it came through at the last try, nor is a small one at any', async () => {
      const { hub, id, wire, ran, undelivered } = await started()
      wire.choke = 1
      await hub.send(id, large)
      await tick((HEARTBEAT_MS * 2 + 1_000) * (COMMAND_TRIES - 1))
      wire.choke = undefined
      await tick(HEARTBEAT_MS * 2 + 1_000)
      expect(ran.map((command) => command.seq)).toEqual([1])
      wire.choke = 2
      await hub.send(id, { type: 'example.small' })
      await tick((HEARTBEAT_MS * 2 + 1_000) * (COMMAND_TRIES + 3))
      expect(undelivered).toEqual([])
      wire.choke = undefined
      await tick(HEARTBEAT_MS * 2 + 1_000)
      expect(ran.map((command) => command.seq)).toEqual([1, 2])
    })

    it('waits as long as a proxy holds the stream: nothing gets through it, large or not', async () => {
      const { hub, id, wire, ran, undelivered } = await started()
      wire.hold = true
      wire.cut()
      await hub.send(id, large)
      await tick((HEARTBEAT_MS * 2 + 30_000) * (COMMAND_TRIES + 2))
      expect(wire.opens.filter((open) => open.hello.held).length).toBeGreaterThan(COMMAND_TRIES)
      expect(undelivered).toEqual([])
      wire.hold = false
      await tick(HEARTBEAT_MS * 2 + 30_000)
      expect(ran.map((command) => command.seq)).toEqual([1])
    })
  })

  it('breaks the connection on the hub after two missed pulses of the machine', async () => {
    const { wire, hub, id, presence, log } = await started()
    wire.hang = true
    await tick(HEARTBEAT_MS * 2 - 1)
    expect(hub.connected(id)).toBe(true)
    await tick(1)
    expect(presence).toEqual(['online', 'offline'])
    expect(log.some((line) => line.includes('missed 2 pulses'))).toBe(true)
  })

  it('tells a proxy that keeps the stream from a break', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    made.wire.hold = true
    const changes: string[] = []
    const machine = made.machine({ changed: () => void changes.push(machine.status().notice ?? '-') })
    running.push(machine)
    await machine.start()
    await tick(HEARTBEAT_MS * 2)
    expect(machine.status()).toEqual({ state: 'offline', notice: 'link.buffered' })
    expect(made.log.filter((line) => line.includes('a proxy'))).toHaveLength(1)
    // What the proxy lets go of afterwards belongs to a connection already given up.
    made.wire.release()
    made.wire.hold = true
    await tick(1_000 + HEARTBEAT_MS * 2)
    expect(made.wire.opens).toHaveLength(2)
    expect(machine.status().notice).toBe('link.buffered')
    expect(made.ran).toEqual([])
    made.wire.hold = false
    await tick(2_000)
    expect(made.wire.opens).toHaveLength(3)
    // The handshake alone may be the proxy's first flush: only a pulse in time clears the notice.
    expect(machine.status()).toEqual({ state: 'online', notice: 'link.buffered' })
    await tick(HEARTBEAT_MS)
    expect(machine.status()).toEqual({ state: 'online' })
    expect(changes).toContain('link.buffered')
  })

  it('tells the hub at its next handshake that a proxy holds its stream, and that it flows with the first pulse (BTN-1844)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const id = made.token.machine
    made.wire.hold = true
    const machine = made.machine()
    running.push(machine)
    await machine.start()
    await tick()
    expect(made.hub.connected(id)).toBe(true)
    await tick(HEARTBEAT_MS * 2 + 1_000)
    expect(made.wire.opens.map((open) => open.hello.held)).toEqual([undefined, true])
    expect(made.hub.held(id)).toBeDefined()
    // The stream is open, but nothing the hub sends reaches the machine: it is not online for the hub's work.
    expect(made.hub.connected(id)).toBe(false)
    expect(made.log.filter((line) => line.includes(`machine ${id} hears nothing`))).toHaveLength(1)
    // The proxy lets the handshake through: that alone does not clear the mark on either end.
    made.wire.release()
    await tick()
    expect(machine.status()).toEqual({ state: 'online', notice: 'link.buffered' })
    expect(made.hub.connected(id)).toBe(false)
    const online = made.presence.length
    await tick(HEARTBEAT_MS)
    expect(machine.status()).toEqual({ state: 'online' })
    expect(made.hub.held(id)).toBeUndefined()
    expect(made.hub.connected(id)).toBe(true)
    expect(made.presence.slice(online)).toEqual(['online'])
    expect(made.wire.opens).toHaveLength(2)
  })

  it('takes the mark off at a handshake that says nothing of a held stream: a machine started anew (BTN-1844)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const id = made.token.machine
    made.wire.hold = true
    const first = made.machine()
    running.push(first)
    await first.start()
    await tick(HEARTBEAT_MS * 2 + 1_000)
    expect(made.hub.held(id)).toBeDefined()
    first.stop()
    made.wire.hold = false
    const second = made.machine()
    running.push(second)
    await second.start()
    await tick()
    expect(made.hub.held(id)).toBeUndefined()
    expect(made.hub.connected(id)).toBe(true)
  })

  it('runs a command only for an agreed project and folder', async () => {
    const { hub, id, ran, taken, machineStore } = await started()
    await machineStore.agree(PROJECT, '/repos/example')
    await hub.send(id, { type: 'example.other-project', project: '22222222-2222-4222-8222-222222222222' })
    await hub.send(id, { type: 'example.other-folder', project: PROJECT, folder: '/repos/another' })
    await hub.send(id, { type: 'example.no-project', folder: '/repos/example' })
    await hub.send(id, { type: 'example.sibling', project: PROJECT, folder: '/repos/example-two' })
    await hub.send(id, { type: 'example.inside', project: PROJECT, folder: '/repos/example/.claude/worktrees/abc-1' })
    await hub.send(id, { type: 'example.project', project: PROJECT })
    await hub.send(id, { type: 'example.machine' })
    await tick()
    expect(ran.map((command) => command.type)).toEqual(['example.inside', 'example.project', 'example.machine'])
    expect(taken.map((event) => [event.type, event.payload])).toEqual([
      [REFUSED_EVENT, { seq: 1, type: 'example.other-project', reason: 'project' }],
      [REFUSED_EVENT, { seq: 2, type: 'example.other-folder', reason: 'folder' }],
      [REFUSED_EVENT, { seq: 3, type: 'example.no-project', reason: 'folder' }],
      [REFUSED_EVENT, { seq: 4, type: 'example.sibling', reason: 'folder' }],
    ])
    expect(await machineStore.unfinishedCommands()).toEqual([])
  })

  it('agrees by itself to a project the hub puts inside its folder of projects, and to nothing outside it', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    made.machineStore.rootFolders = ['/home/example/projects', '/mnt/example/projects']
    const end = made.machine()
    running.push(end)
    await end.start()
    await tick()
    const { hub, token: { machine: id }, ran, taken, machineStore } = made
    await hub.send(id, { type: 'example.before', project: PROJECT })
    await hub.send(id, { type: ASSIGN_COMMAND, project: PROJECT, folder: '/home/example/projects/example' })
    await hub.send(id, { type: ASSIGN_COMMAND, project: PROJECT, folder: '/home/example/elsewhere' })
    await hub.send(id, { type: ASSIGN_COMMAND, folder: '/home/example/projects/no-project' })
    await hub.send(id, { type: 'example.after', project: PROJECT })
    await hub.send(id, { type: 'example.worktree', project: PROJECT, folder: '/home/example/projects/example/.claude/worktrees/abc-1' })
    await hub.send(id, { type: 'example.outside', project: PROJECT, folder: '/home/example/elsewhere' })
    await hub.send(id, { type: ASSIGN_COMMAND, project: 'project-2', folder: '/mnt/example/projects/second' })
    await tick()
    expect(ran.map((command) => command.type)).toEqual(['example.after', 'example.worktree'])
    expect(await machineStore.consents()).toEqual([
      { project: PROJECT, folder: '/home/example/projects/example' },
      { project: 'project-2', folder: '/mnt/example/projects/second' },
    ])
    expect(taken.map((event) => event.payload)).toEqual([
      { seq: 1, type: 'example.before', reason: 'project' },
      { seq: 3, type: ASSIGN_COMMAND, reason: 'folder' },
      { seq: 4, type: ASSIGN_COMMAND, reason: 'folder' },
      { seq: 7, type: 'example.outside', reason: 'folder' },
    ])
  })

  /** Marks in memory by folder, as `GitFolderMarks` keeps them in each folder's `.git`. */
  const marksOf = (me: string, held: Map<string, FolderOwner>): FolderMarks => ({
    claim: async (folder, takeOver) => {
      const owner = held.get(folder)
      if (owner !== undefined && owner.machine !== me && owner.machine !== takeOver) return owner
      held.set(folder, { machine: me, name: 'Example laptop' })
      return undefined
    },
    release: async (folders) => {
      for (const folder of folders) if (held.get(folder)?.machine === me) held.delete(folder)
    },
  })

  it('marks the folder it is given; one another machine holds it refuses by that machine, until told to take it over', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    made.machineStore.rootFolders = ['/home/example/projects']
    const held = new Map<string, FolderOwner>([['/home/example/projects/taken', { machine: 'machine-other', name: 'Other desktop' }]])
    const end = made.machine({ marks: marksOf(made.token.machine, held) })
    running.push(end)
    await end.start()
    await tick()
    const { hub, token: { machine: id }, ran, taken, machineStore } = made
    await hub.send(id, { type: ASSIGN_COMMAND, project: PROJECT, folder: '/home/example/projects/example' })
    await hub.send(id, { type: ASSIGN_COMMAND, project: 'project-2', folder: '/home/example/projects/taken' })
    await hub.send(id, { type: 'example.step', project: 'project-2' })
    await hub.send(id, { type: ASSIGN_COMMAND, project: 'project-2', folder: '/home/example/projects/taken', payload: { takeOver: 'machine-elsewhere' } })
    await tick()
    expect(held.get('/home/example/projects/example')?.machine).toBe(id)
    expect(await machineStore.consents()).toEqual([{ project: PROJECT, folder: '/home/example/projects/example' }])
    expect(ran).toEqual([])
    expect(taken.map((event) => [event.type, event.payload])).toEqual([
      [TAKEN_EVENT, { project: 'project-2', folder: '/home/example/projects/taken', machine: 'machine-other', name: 'Other desktop' }],
      [REFUSED_EVENT, { seq: 3, type: 'example.step', reason: 'taken', machine: 'machine-other', name: 'Other desktop' }],
      [TAKEN_EVENT, { project: 'project-2', folder: '/home/example/projects/taken', machine: 'machine-other', name: 'Other desktop' }],
    ])

    await hub.send(id, { type: ASSIGN_COMMAND, project: 'project-2', folder: '/home/example/projects/taken', payload: { takeOver: 'machine-other' } })
    await hub.send(id, { type: 'example.step', project: 'project-2' })
    await tick()
    expect(held.get('/home/example/projects/taken')?.machine).toBe(id)
    expect(ran.map((command) => command.type)).toEqual(['example.step'])
  })

  it('at its start gives up a folder another machine took over, and keeps marking the rest', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const held = new Map<string, FolderOwner>([['/repos/taken', { machine: 'machine-other', name: 'Other desktop' }]])
    await made.machineStore.agree(PROJECT, '/repos/example')
    await made.machineStore.agree('project-2', '/repos/taken')
    const end = made.machine({ marks: marksOf(made.token.machine, held) })
    running.push(end)
    await end.settleMarks()
    expect(await made.machineStore.consents()).toEqual([{ project: PROJECT, folder: '/repos/example' }])
    expect(held.get('/repos/example')?.machine).toBe(made.token.machine)
  })

  it('takes its marks off its folders once the hub turns its token away', async () => {
    const held = new Map<string, FolderOwner>()
    const made = await bench()
    stopHub = () => made.hub.stop()
    await made.machineStore.agree(PROJECT, '/repos/example')
    const end = made.machine({ marks: marksOf(made.token.machine, held) })
    running.push(end)
    await end.settleMarks()
    await end.start()
    await tick()
    expect(held.size).toBe(1)
    await made.hub.revoke(made.token.machine)
    await tick(1_000)
    expect(end.status().notice).toBe('link.token')
    expect(held.size).toBe(0)
  })

  it('never takes an assignment without a folder of projects, even into a folder it agreed to', async () => {
    const { hub, id, taken, machineStore } = await started()
    await machineStore.agree(PROJECT, '/repos/example')
    await hub.send(id, { type: ASSIGN_COMMAND, project: PROJECT, folder: '/repos/example/inner' })
    await tick()
    expect(taken.map((event) => event.payload)).toEqual([{ seq: 1, type: ASSIGN_COMMAND, reason: 'project' }])
    expect(await machineStore.consents()).toEqual([{ project: PROJECT, folder: '/repos/example' }])
  })

  it('tells the hub what it is at the handshake and when it heard the hub last', async () => {
    const { end, hubStore, id } = await started({ about: async () => ABOUT })
    expect(hubStore.machines.get(id)?.about).toEqual({ ...ABOUT, api: API_VERSION })
    const heard = end.contact()
    expect(heard).toBe(Date.now())
    await tick(HEARTBEAT_MS)
    expect(end.contact()).toBeGreaterThan(heard!)
  })

  it('exchanges a connection string once and before it expires, and the string opens nothing else', async () => {
    const { hub, hubStore } = await bench()
    stopHub = () => hub.stop()
    const invite = await hub.invite('Example laptop', 'https://hub.example.com:4750', 'cd'.repeat(32))
    const string = parseToken(invite.line)!
    expect(invite.expiresAt).toBe(Date.now() + INVITE_MS)
    const hello = { api: API_VERSION, host: 'example-laptop', lastCommand: 0 }
    const sink = { send: () => {}, close: () => {} }
    expect(await hub.open(bearerOf(string), hello, sink)).toEqual({ refused: 'token' })
    expect(await hub.join(bearerOf({ ...string, secret: 'wrong' }), { api: API_VERSION, about: ABOUT })).toEqual({ refused: 'token' })
    expect(await hub.join(bearerOf(string), { api: API_VERSION + 1, about: ABOUT })).toEqual({ refused: 'version', api: API_VERSION, evenKeel: '0.4.0', commit: 'c0ffee0000000000000000000000000000000000' })
    const joined = await hub.join(bearerOf(string), { api: API_VERSION, about: ABOUT })
    if (isRefusal(joined)) throw new Error('refused')
    expect(joined.secret).not.toBe(string.secret)
    expect(await hub.join(bearerOf(string), { api: API_VERSION, about: ABOUT })).toEqual({ refused: 'used' })
    expect(await hub.open(bearerOf(string), hello, sink)).toEqual({ refused: 'token' })
    expect(isRefusal(await hub.open(bearerOf({ ...string, secret: joined.secret }), hello, sink))).toBe(false)
    expect(hubStore.machines.get(string.machine)).toMatchObject({ about: ABOUT, joinedAt: Date.now() })

    const late = parseToken((await hub.invite('Late laptop', 'https://hub.example.com:4750', '')).line)!
    await tick(INVITE_MS + 1)
    expect(await hub.join(bearerOf(late), { api: API_VERSION, about: ABOUT })).toEqual({ refused: 'expired' })
  })

  it('revokes the strings never joined with when it issues a new one, and keeps the joined machines', async () => {
    const { hub, hubStore, token } = await bench()
    stopHub = () => hub.stop()
    const first = parseToken((await hub.invite('First', 'https://hub.example.com:4750', '')).line)!
    const joined = parseToken((await hub.invite('Joined', 'https://hub.example.com:4750', '')).line)!
    expect(isRefusal(await hub.join(bearerOf(joined), { api: API_VERSION, about: ABOUT }))).toBe(false)
    const last = parseToken((await hub.invite('Last', 'https://hub.example.com:4750', '')).line)!
    expect(await hub.join(bearerOf(first), { api: API_VERSION, about: ABOUT })).toEqual({ refused: 'token' })
    expect(hubStore.machines.get(joined.machine)?.revokedAt).toBeNull()
    expect(hubStore.machines.get(token.machine)?.revokedAt).toBeNull()
    expect(isRefusal(await hub.join(bearerOf(last), { api: API_VERSION, about: ABOUT }))).toBe(false)
  })

  it('reports a command that failed and goes on with the next one', async () => {
    const ran: number[] = []
    const { hub, id, taken } = await started({
      command: (command) => {
        if (command.seq === 1) throw new Error('no such session')
        ran.push(command.seq)
      },
    })
    await hub.send(id, { type: 'example.stop' })
    await hub.send(id, { type: 'example.start' })
    await tick()
    expect(ran).toEqual([2])
    expect(taken.map((event) => [event.type, event.payload])).toEqual([[FAILED_EVENT, { seq: 1, type: 'example.stop', error: 'no such session' }]])
  })

  it('reports a command the machine stopped in the middle of instead of running it again', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    await made.hub.send(made.token.machine, { type: 'example.start' })
    await made.machineStore.commandReceived(1)
    const machine = made.machine()
    running.push(machine)
    await machine.start()
    await tick()
    expect(made.ran).toEqual([])
    expect(made.taken.map((event) => [event.type, event.payload])).toEqual([[INTERRUPTED_EVENT, { seq: 1 }]])
    expect(await made.machineStore.unfinishedCommands()).toEqual([])
  })

  describe('drained ahead of an update (BTN-1925)', () => {
    const slow = () => {
      const ran: string[] = []
      const gates = new Map<string, () => void>()
      const command = async ({ type }: { type: string }) => {
        ran.push(type)
        if (type.startsWith('example.long') || type === 'update.follow') await new Promise<void>((resolve) => gates.set(type, resolve))
      }
      return { ran, open: (type: string) => gates.get(type)?.(), command }
    }

    it('finishes the commands under way, takes no new one, and its restart reports none cut: the hub sends the rest again', async () => {
      const { ran, open, command } = slow()
      const made = await started({ concurrent: true, command })
      await made.hub.send(made.id, { type: 'example.long' })
      await tick()
      let drained: boolean | undefined
      void made.end.drain(60_000).then((all) => (drained = all))
      await made.hub.send(made.id, { type: 'example.next' })
      await tick()
      expect(ran).toEqual(['example.long'])
      expect(drained).toBeUndefined()
      open('example.long')
      await tick()
      expect(drained).toBe(true)
      made.end.stop()
      const again = made.machine({ concurrent: true, command })
      running.push(again)
      await again.start()
      await tick()
      expect(made.taken.filter((event) => event.type === INTERRUPTED_EVENT)).toEqual([])
      expect(ran).toEqual(['example.long', 'example.next'])
    })

    it('does not wait for the update\'s own command, and gives up on the rest after its time', async () => {
      const { ran, command } = slow()
      const made = await started({ concurrent: true, command })
      await made.hub.send(made.id, { type: 'update.follow' })
      await tick()
      expect(await made.end.drain(60_000, (each) => each.type === 'update.follow')).toBe(true)
      made.end.undrain()
      await tick(1_000)
      await made.hub.send(made.id, { type: 'example.long' })
      await tick()
      let drained: boolean | undefined
      void made.end.drain(60_000, (each) => each.type === 'update.follow').then((all) => (drained = all))
      await tick(59_000)
      expect(drained).toBeUndefined()
      await tick(1_000)
      expect(drained).toBe(false)
      expect(ran).toEqual(['update.follow', 'example.long'])
    })

    it('takes commands again once undrained, the ones it let pass meanwhile among them', async () => {
      const made = await started()
      await made.end.drain(60_000)
      await made.hub.send(made.id, { type: 'example.skipped' })
      await tick()
      expect(made.ran).toEqual([])
      made.end.undrain()
      await tick(1_000)
      expect(made.ran.map((command) => command.type)).toEqual(['example.skipped'])
      await made.hub.send(made.id, { type: 'example.after' })
      await tick()
      expect(made.ran.map((command) => command.type)).toEqual(['example.skipped', 'example.after'])
    })
  })

  it('turns a revoked machine away and says so', async () => {
    const { hub, id, end, wire, presence } = await started()
    await hub.revoke(id)
    await tick()
    expect(presence).toEqual(['online', 'offline'])
    await tick(1_000)
    expect(end.status()).toEqual({ state: 'offline', notice: 'link.token' })
    const count = wire.opens.length
    await tick(29_999)
    expect(wire.opens).toHaveLength(count)
    await tick(1)
    expect(wire.opens).toHaveLength(count + 1)
    await expect(hub.events(wire.authorization, { connection: 'any', events: [], lastCommand: 0 })).resolves.toEqual({ refused: 'token' })
  })

  it('turns away a wrong secret and a missing header', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const sink = { send: () => {}, close: () => {} }
    const hello = { api: API_VERSION, host: 'example-host', lastCommand: 0 }
    await expect(made.hub.open(`Bearer ${made.token.machine}.wrong`, hello, sink)).resolves.toEqual({ refused: 'token' })
    await expect(made.hub.open(undefined, hello, sink)).resolves.toEqual({ refused: 'token' })
    await expect(made.hub.open('Bearer unknown.secret', hello, sink)).resolves.toEqual({ refused: 'token' })
  })

  it('refuses another API version in the handshake', async () => {
    const refusals: VersionRefusal[] = []
    const { end, wire, presence, log, hubStore, id } = await started({
      api: API_VERSION + 1,
      about: async () => ({ ...ABOUT, evenKeel: '0.5.0' }),
      versionRefused: (refusal) => void refusals.push(refusal),
    })
    expect(end.status()).toEqual({ state: 'offline', notice: 'link.version' })
    expect(presence).toEqual([])
    expect(wire.posts).toEqual([])
    // The hub keeps what the machine told, so its page names both versions (BTN-994).
    expect(hubStore.machines.get(id)?.about?.evenKeel).toBe('0.5.0')
    // With the API it spoke: the page tells a machine of another protocol from one only off the link (BTN-1609).
    expect(hubStore.machines.get(id)?.about?.api).toBe(API_VERSION + 1)
    // The commit the hub runs on goes with its version, for a machine from a checkout to move to (BTN-1275).
    expect(refusals).toEqual([{ refused: 'version', api: API_VERSION, evenKeel: '0.4.0', commit: 'c0ffee0000000000000000000000000000000000' }])
    expect(log).toContain(`link: the hub speaks API ${API_VERSION} (Even Keel 0.4.0, commit c0ffee0000000000000000000000000000000000), this machine ${API_VERSION + 1}: this machine needs the hub's version`)
  })

  it('gives the stream to the newest connection of a machine and refuses the posts of the older one', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const authorization = made.wire.authorization
    const hello = { api: API_VERSION, host: 'example-host', lastCommand: 0 }
    const closed: string[] = []
    const first = await made.hub.open(authorization, hello, { send: () => {}, close: () => void closed.push('first') })
    const second = await made.hub.open(authorization, hello, { send: () => {}, close: () => void closed.push('second') })
    if ('refused' in first || 'refused' in second) throw new Error('refused')
    // The newer stream takes the older one's place in its turn, and a post is queued behind it.
    await expect(made.hub.events(authorization, { connection: first.connection, events: [], lastCommand: 0 })).resolves.toEqual({ refused: 'connection' })
    expect(closed).toEqual(['first'])
    await expect(made.hub.events(authorization, { connection: second.connection, events: [], lastCommand: 0 })).resolves.toEqual({ lastEvent: 0 })
    // The older stream's end must not take the newer one down.
    first.closed()
    expect(made.hub.connected(made.token.machine)).toBe(true)
  })

  it('carries the connection token as one line', () => {
    const token = { hub: 'https://hub.example.com:4750', fingerprint: 'cd'.repeat(32), machine: 'machine-1', secret: 'secret-1' }
    const line = encodeToken(token)
    expect(line).toMatch(/^ekm1\.[A-Za-z0-9_-]+$/)
    expect(parseToken(` ${line}\n`)).toEqual(token)
    expect(parseToken('ekm1.not-a-token')).toBeUndefined()
    expect(parseToken(encodeToken({ ...token, hub: 'http://hub.example.com' }))).toBeUndefined()
    expect(parseToken(encodeToken({ ...token, fingerprint: 'short' }))).toBeUndefined()
  })
})
