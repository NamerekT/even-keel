import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASIDE_EVENT, bench } from './link.fixture.js'
import { API_VERSION, ASSIGN_COMMAND, HEARTBEAT_MS, TAKEN_EVENT } from './protocol.js'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

describe("the hub's queue of a machine's work", () => {
  let stopHub: (() => void) | undefined
  let stopMachine: (() => void) | undefined

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    stopMachine?.()
    stopMachine = undefined
    stopHub?.()
    stopHub = undefined
    vi.useRealTimers()
  })

  it('takes an event that comes twice only once', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const authorization = made.wire.authorization
    const opened = await made.hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 0 }, { send: () => {}, close: () => {} })
    if ('refused' in opened) throw new Error('refused')
    const event = (seq: number) => ({ seq, type: 'example.event', at: seq })
    const post = (seqs: number[]) => made.hub.events(authorization, { connection: opened.connection, events: seqs.map(event), lastCommand: 0 })
    await expect(post([1, 2])).resolves.toEqual({ lastEvent: 2 })
    await expect(post([1, 2, 3])).resolves.toEqual({ lastEvent: 3 })
    await expect(post([2])).resolves.toEqual({ lastEvent: 3 })
    expect(made.taken.map((taken) => taken.seq)).toEqual([1, 2, 3])
  })

  it('sends a command its handler of an event gives the same machine, and the machine’s next work does not wait for it (BTN-1555)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const { hub, wire: { authorization }, token: { machine: id } } = made
    const frames: string[] = []
    const sink = (name: string) => ({ send: (frame: { kind: string; command?: { seq: number; type: string } }) => void (frame.command !== undefined && frames.push(`${name} ${frame.command.seq} ${frame.command.type}`)), close: () => {} })
    const first = await hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 0 }, sink('first'))
    if ('refused' in first) throw new Error('refused')
    made.onEvent.then = async (machine, event) => {
      if (event.type === TAKEN_EVENT) await hub.send(machine, { type: ASSIGN_COMMAND, project: PROJECT, folder: '/home/example/projects/taken', payload: { takeOver: 'machine-revoked' } })
    }
    const settled: string[] = []
    const posted = hub.events(authorization, { connection: first.connection, events: [{ seq: 1, type: TAKEN_EVENT, at: 1 }], lastCommand: 0 })
    void posted.then(() => settled.push('post'))
    const sent = hub.send(id, { type: 'example.after' })
    void sent.then(() => settled.push('send'))
    await tick()
    expect(settled.sort()).toEqual(['post', 'send'])
    await expect(posted).resolves.toEqual({ lastEvent: 1 })
    // The post takes its turn as it is called, so its handler's send goes before the plain one.
    expect(frames).toEqual([`first 1 ${ASSIGN_COMMAND}`, 'first 2 example.after'])

    const second = hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 1 }, sink('second'))
    await tick()
    await expect(second).resolves.toMatchObject({ connection: expect.any(String) })
    expect(frames.at(-1)).toBe('second 2 example.after')
  })

  it('answers a post while the handler of an event set aside runs, never runs it twice, and takes it once it ends (BTN-1912)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const { hub, wire: { authorization }, token: { machine: id } } = made
    const opened = await hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 0 }, { send: () => {}, close: () => {} })
    if ('refused' in opened) throw new Error('refused')
    let finish = (): void => {}
    let runs = 0
    made.onEvent.then = async (_machine, event) => {
      if (event.type !== ASIDE_EVENT) return
      runs += 1
      await new Promise<void>((resolve) => (finish = resolve))
    }
    const post = () => hub.events(authorization, { connection: opened.connection, events: [{ seq: 1, type: 'example.before', at: 1 }, { seq: 2, type: ASIDE_EVENT, at: 2 }, { seq: 3, type: 'example.after', at: 3 }], lastCommand: 0 })
    await expect(post()).resolves.toEqual({ lastEvent: 1 })
    // The machine's work does not wait for the handler: a command, its repeat and a new connection go through.
    await expect(hub.send(id, { type: 'example.command' })).resolves.toBe(1)
    await expect(post()).resolves.toEqual({ lastEvent: 1 })
    await expect(hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 1 }, { send: () => {}, close: () => {} })).resolves.toMatchObject({ connection: expect.any(String) })
    expect(runs).toBe(1)

    finish()
    await tick()
    expect(made.hubStore.machines.get(id)?.lastEvent).toBe(2)
    const again = await hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 1 }, { send: () => {}, close: () => {} })
    if ('refused' in again) throw new Error('refused')
    await expect(hub.events(authorization, { connection: again.connection, events: [{ seq: 2, type: ASIDE_EVENT, at: 2 }, { seq: 3, type: 'example.after', at: 3 }], lastCommand: 1 })).resolves.toEqual({ lastEvent: 3 })
    expect(runs).toBe(1)
    expect(made.taken.map((event) => event.seq)).toEqual([1, 2, 3])
  })

  it('answers a stream with the handshake and the pulse while the machine’s queue is busy, and resends the commands only in its turn (BTN-1913)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const { hub, wire: { authorization }, token: { machine: id } } = made
    const frames: Record<string, string[]> = { first: [], second: [] }
    const sink = (name: string) => ({
      send: (frame: { kind: string; command?: { seq: number } }) => void frames[name]!.push(frame.command === undefined ? frame.kind : `command ${frame.command.seq}`),
      close: () => {},
    })
    const first = await hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 0 }, sink('first'))
    if ('refused' in first) throw new Error('refused')
    await hub.send(id, { type: 'example.before' })
    let finish = (): void => {}
    made.onEvent.then = async (_machine, event) => {
      if (event.type === 'example.slow') await new Promise<void>((resolve) => (finish = resolve))
    }
    const posted = hub.events(authorization, { connection: first.connection, events: [{ seq: 1, type: 'example.slow', at: 1 }], lastCommand: 0 })
    await tick()

    const second = await hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 0 }, sink('second'))
    if ('refused' in second) throw new Error('refused')
    expect(frames.second).toEqual(['hello'])
    const sent = hub.send(id, { type: 'example.after' })
    await tick(HEARTBEAT_MS * 2)
    expect(frames.second).toEqual(['hello', 'ping', 'ping'])
    finish()
    await tick()
    await expect(posted).resolves.toEqual({ lastEvent: 1 })
    await expect(sent).resolves.toBe(2)
    expect(frames.second).toEqual(['hello', 'ping', 'ping', 'command 1', 'command 2'])
    expect(frames.first.filter((frame) => frame.startsWith('command'))).toEqual(['command 1'])
  })

  it('does not take a hub busy with the machine’s queue for a proxy holding the stream (BTN-1913)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const id = made.token.machine
    const machine = made.machine()
    stopMachine = () => machine.stop()
    await machine.start()
    await tick()
    let finish = (): void => {}
    made.onEvent.then = async (_machine, event) => {
      if (event.type === 'example.slow') await new Promise<void>((resolve) => (finish = resolve))
    }
    await machine.emit('example.slow')
    await tick()
    made.wire.cut()
    await tick(1_000 + HEARTBEAT_MS * 3)
    expect(made.wire.opens).toHaveLength(2)
    expect(machine.status().notice).toBeUndefined()
    expect(made.log.filter((line) => line.includes('a proxy'))).toEqual([])

    finish()
    await tick()
    expect(machine.status()).toEqual({ state: 'online' })
    expect(made.wire.opens.map((open) => open.hello.held)).toEqual([undefined, undefined])
    expect(made.hub.held(id)).toBeUndefined()
    expect(made.hub.connected(id)).toBe(true)
  })

  it('runs the handler of an event set aside again at its next post once it failed (BTN-1912)', async () => {
    const made = await bench()
    stopHub = () => made.hub.stop()
    const { hub, wire: { authorization } } = made
    const opened = await hub.open(authorization, { api: API_VERSION, host: 'example-host', lastCommand: 0 }, { send: () => {}, close: () => {} })
    if ('refused' in opened) throw new Error('refused')
    let runs = 0
    made.onEvent.then = async () => {
      runs += 1
      if (runs === 1) throw new Error("the hub's MCP gateway answered 502")
    }
    const post = () => hub.events(authorization, { connection: opened.connection, events: [{ seq: 1, type: ASIDE_EVENT, at: 1 }], lastCommand: 0 })
    await expect(post()).resolves.toEqual({ lastEvent: 0 })
    await tick()
    expect(made.log).toContain(`link: event 1 (${ASIDE_EVENT}) of machine ${made.token.machine} was not taken: the hub's MCP gateway answered 502`)
    await expect(post()).resolves.toEqual({ lastEvent: 0 })
    await tick()
    await expect(post()).resolves.toEqual({ lastEvent: 1 })
    expect(runs).toBe(2)
  })
})
