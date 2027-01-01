import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Turn, TurnContext } from '../agent/scripted.js'
import { BuiltinStore } from '../builtin/store.js'
import type { DispatcherDeps } from '../chain/model.js'
import { PART_BYTES } from '../machine/carried-file.js'
import { FILE_READ_MS, READ_MS } from '../machine/read-limits.js'
import { DONE_EVENT, HUB_MAIL_EVENT, type CommandDone } from '../machine/runner.js'
import { commitAndMerge, Gate } from './agent.fixture.js'
import { Elsewhere, type JoinOptions } from './elsewhere.fixture.js'
import { exampleInstalls, installExample, keyedServer, updateExample } from './keyed-server.fixture.js'
import { ACCOUNT, Harness, PROJECT_ID } from './service.fixture.js'
import { rowWatch } from './row-watch.fixture.js'
import { scaled } from '../../test/slow-runner.js'
import { holdsPins, holdsTask } from '../sessions/view-index.js'

const TASKS = 'tasks@even-keel'
/** Kept before the bench fakes the timers. */
const realTimeout = globalThis.setTimeout

interface PoolRow {
  id: string
  own: boolean
  enabled: boolean
}

describe('a machine elsewhere end to end', { timeout: scaled(180_000) }, () => {
  let run: Harness
  let elsewhere: Elsewhere

  beforeEach(() => {
    run = new Harness()
    elsewhere = new Elsewhere(run)
  })

  afterEach(async () => {
    await elsewhere.stop()
    await run.stop()
  })

  const statusOf = async (number: number) => (await new BuiltinStore(run.service.db).get({ project: PROJECT_ID, number }))?.status.name
  const installsOf = (file: string): string[] => {
    const read = JSON.parse(readFileSync(file, 'utf8')) as { packages: Record<string, { installs: { id: string }[] }> }
    return (read.packages[TASKS]?.installs ?? []).map((install) => install.id)
  }

  /**
   * The hub with the tasks package and one task, the machine joined, connected and, unless `keepOwn`, the project's only
   * machine; `hub` runs on the hub before the machine joins; `turns` — ABC-1's, by default one that merges.
   */
  async function connected(prepared?: () => void, keepOwn = false, hub?: () => Promise<void>, joining?: JoinOptions, turns: Turn[] = [commitAndMerge('ABC-1.txt')]): Promise<string> {
    run.forge = true
    run.project.tracker = 'builtin'
    run.agent.script('ABC-1', ...turns)
    await run.start(() => {
      elsewhere.prepare()
      prepared?.()
    })
    await run.post('packages/plugin', { plugin: 'tasks', marketplace: 'even-keel', project: PROJECT_ID })
    await run.until(() => run.service.packages.view().packages.some((each) => each.name === TASKS && each.installed) && run.service.packages.unready(PROJECT_ID).length === 0, 'the tasks package installed on the hub')
    const hubInstalls = installsOf(join(run.dir, 'data', 'state', 'packages.json'))
    expect(hubInstalls).toHaveLength(1)
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Work elsewhere' })
    await hub?.()

    const machine = await elsewhere.join(joining)
    // Only the built-in package was seeded there: the tracker's server is missing until the hub's catalog comes.
    expect(elsewhere.host.packages.view().packages.map((each) => each.name)).not.toContain(TASKS)
    await run.post('machines/connect', { project: PROJECT_ID, machine, clone: true })
    const pool = async () => (await run.answer<{ machines: PoolRow[] }>('machines/pool', { project: PROJECT_ID })).machines
    let rows: PoolRow[] = []
    await run.until(() => {
      void pool().then((each) => (rows = each))
      return rows.some((row) => row.id === machine && row.enabled)
    }, 'the machine connected', { step: 500 })
    const own = rows.find((row) => row.own)!
    if (!keepOwn) await run.post('machines/enable', { project: PROJECT_ID, machine: own.id, enabled: false })

    expect(existsSync(join(elsewhere.checkout, '.git'))).toBe(true)
    expect(installsOf(join(elsewhere.dir, 'state', 'packages.json'))).toEqual(hubInstalls)
    expect(existsSync(join(elsewhere.dir, 'state', 'packages', TASKS, hubInstalls[0]!))).toBe(true)
    expect(elsewhere.host.packages.trackerMissing(PROJECT_ID)).toBeUndefined()
    // The servers the hub runs answer the machine's gateway over the link once probed.
    await run.until(() => !elsewhere.host.packages.blocked(PROJECT_ID), `the packages of the machine ready: ${JSON.stringify(elsewhere.host.packages.check(PROJECT_ID).cells)}`)
    return machine
  }

  const reaches = async (wanted: string) => {
    let last: string | undefined
    await run.until(() => {
      void statusOf(1).then((status) => (last = status))
      return last === wanted
    }, `ABC-1 in ${wanted}`, { limitMs: 10 * 60_000 })
  }
  const done = () => reaches('Done')
  /** The chain moves a task on its start behind the launch: a cancel ahead of that move is refused as a change of another status (BTN-2360). */
  const cancel = async () => {
    await reaches('In Progress')
    await run.post('builtin/edit', { task: 'ABC-1', field: 'status', from: 'In Progress', to: 'Canceled' })
  }

  it("without a catalog of its own takes the tasks package under the hub's install and runs a task of the built-in tracker (BTN-1306)", async () => {
    await connected()
    await run.startChain(PROJECT_ID)
    await done()

    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map((call) => call.task)).toEqual(['ABC-1'])
    expect(launches[0]!.cwd.startsWith(elsewhere.checkout + sep) || launches[0]!.cwd.startsWith(`${elsewhere.checkout}/`)).toBe(true)
    expect(run.gitIn(elsewhere.checkout, 'log', '--format=%s', 'main').split('\n')).toContain('[ABC-1] Work')
  })

  it('never shows the row of a task merged on the machine elsewhere waiting between its turn end and its close (BTN-1834)', async () => {
    await connected()
    // The machine's facts reach the hub's page later than its landing goes through: a quick task would close before
    // the page ever showed its session. The landing waits for the page to show the ended turn, so the span is seen.
    const { machine } = (run.service.dispatcher as unknown as { deps: DispatcherDeps }).deps
    const land = machine.land!.bind(machine)
    const shown = new Gate()
    vi.spyOn(machine, 'land').mockImplementation(async (...args) => {
      await shown.passed
      return land(...args)
    })
    await run.startChain(PROJECT_ID)
    const watch = rowWatch(run, 'ABC-1')
    await run.until(() => (watch.look(), watch.session()?.lamp === 'waiting'), 'the page shows the ended turn of ABC-1', { step: 250 })
    shown.open()
    let last: string | undefined
    await run.until(() => {
      watch.look()
      void statusOf(1).then((status) => (last = status))
      return last === 'Done'
    }, 'ABC-1 done', { step: 250, limitMs: 10 * 60_000 })

    expect(watch.seen.length).toBeGreaterThan(0)
    expect(watch.seen).not.toContain('waiting')
  })

  it('launches on the model the task was given right before the chain started, not on the brief the machine held (BTN-1514)', async () => {
    await connected()
    await run.post('task/run', { task: 'ABC-1', provider: 'claude', model: 'haiku' })
    await run.startChain(PROJECT_ID)
    await done()

    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map(({ task, provider, model }) => ({ task, provider, model }))).toEqual([{ task: 'ABC-1', provider: 'claude', model: 'haiku' }])
  })

  it("gives a task pinned to the machine elsewhere to that machine while the hub's own machine is free (BTN-1623)", async () => {
    const machine = await connected(undefined, true)
    await run.post('task/run', { task: 'ABC-1', machines: [machine] })
    await run.startChain(PROJECT_ID)
    await done()

    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map((call) => call.task)).toEqual(['ABC-1'])
    expect(launches[0]!.cwd.startsWith(elsewhere.checkout + sep) || launches[0]!.cwd.startsWith(`${elsewhere.checkout}/`)).toBe(true)
  })

  it("starts a page chat on the machine elsewhere with the project's packages: its tasks server answers through the gateway without a task (BTN-1694)", async () => {
    const machine = await connected()
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    let listed = ''
    run.agent.script(card.id, async (turn) => {
      listed = await turn.tool('tasks', 'tasks_list', { status: ['all'] })
      return { say: 'One task.' }
    })
    await run.answer('chats/send', { id: card.id, text: 'What is open?' })
    await run.until(() => listed !== '', 'the chat called the tasks server')

    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map((call) => call.task)).toEqual([card.id])
    expect(launches[0]!.cwd === elsewhere.checkout || launches[0]!.cwd.startsWith(elsewhere.checkout + sep)).toBe(true)
    await run.until(() => run.service.machineLink.network.holderOf(launches[0]!.sessionId) === elsewhere.machine, 'the machine holds the chat session')
    expect(listed).toContain('Work elsewhere')
  })

  it("gives a chat session elsewhere its project's rules switches through the hub, where it got a 404 before (BTN-2201)", async () => {
    run.project.ruleFiles = { 'project:api.md': { on: false } }
    const machine = await connected()
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    const known = new Gate()
    let gates: Awaited<ReturnType<TurnContext['gates']>> | undefined
    run.agent.script(card.id, async (turn) => {
      // A real agent's first tool call comes seconds after the launch; the script's would beat the hub's record of it.
      await turn.park(known)
      gates = await turn.gates()
      return { say: 'Asked.' }
    })
    await run.answer('chats/send', { id: card.id, text: 'Which rules do you have?' })
    const launch = () => run.agent.calls.find((call) => call.kind === 'launch' && call.task === card.id)
    await run.until(() => launch() !== undefined && run.service.machineLink.network.holderOf(launch()!.sessionId) === elsewhere.machine, 'the machine holds the chat session')
    known.open()
    await run.until(() => gates !== undefined, 'the chat turn asked for its rules')
    expect(gates).toEqual({ standards: [], rules: [{ place: 'project', file: 'api.md', on: false, strict: false, shots: false, except: [] }], ownAddress: true, refuse: expect.arrayContaining(['forcePush', 'deleteParent']) })
  })

  it("reads an archived chat's transcript on its machine elsewhere once no mirror holds its session any more (BTN-1794)", async () => {
    const machine = await connected()
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    run.agent.script(card.id, async () => ({ say: 'Hello there.' }))
    await run.answer('chats/send', { id: card.id, text: 'Hi' })
    await run.until(() => run.agent.calls.some((call) => call.kind === 'launch' && call.task === card.id), 'the chat launched')
    const sessionId = run.agent.calls.find((call) => call.kind === 'launch' && call.task === card.id)!.sessionId
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine, 'the machine holds the chat session')
    await run.answer('chats/hide', { id: card.id })

    // As after the machine's restart: the archived chat's binding is not handed back, and its session is no one's.
    vi.spyOn(elsewhere.context.chatSessions, 'chatOf').mockReturnValue(undefined)
    const holderOf = run.service.machineLink.network.holderOf.bind(run.service.machineLink.network)
    vi.spyOn(run.service.machineLink.network, 'holderOf').mockImplementation((id) => (id === sessionId ? undefined : holderOf(id)))
    const homes: string[] = []
    const record = run.agent.record.bind(run.agent)
    run.agent.record = async (home, id) => {
      if (id === sessionId) homes.push(home.dir)
      return record(home, id)
    }
    const { host, port } = run.service.listen
    const found = await fetch(`http://${host}:${port}/api/sessions/${sessionId}`)
    expect(found.status).toBe(200)
    expect(await found.json()).toMatchObject({ sessionId })
    expect(homes.length).toBeGreaterThan(0)
    expect(homes.every((dir) => dir.startsWith(elsewhere.dir))).toBe(true)

    elsewhere.offLink()
    await run.until(() => !run.service.machineLink.network.connected(machine), 'the machine off the link')
    const offline = await fetch(`http://${host}:${port}/api/sessions/${sessionId}`)
    expect(JSON.stringify(await offline.json())).toContain('machines.transcriptOffline')
  })

  it('gives a chat elsewhere a package its project has off when the chat turns it on for itself (BTN-1741)', async () => {
    const TALLY = 'tally@even-keel'
    const machine = await connected(undefined, false, async () => {
      await run.post('packages/plugin', { plugin: 'tally', marketplace: 'even-keel' })
      await run.post('packages/project', { project: PROJECT_ID, name: TALLY, choice: 'off' })
    })
    await run.until(() => elsewhere.host.packages.view().packages.some((each) => each.name === TALLY && each.installed), 'the machine installed the package its project has off')

    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine, packages: { [TALLY]: true } })
    run.agent.script(card.id, async () => ({ say: 'Hello there.' }))
    await run.answer('chats/send', { id: card.id, text: 'Hi' })
    await run.until(() => run.agent.calls.some((call) => call.kind === 'launch' && call.task === card.id), 'the chat launched')

    const launch = run.agent.calls.find((call) => call.kind === 'launch' && call.task === card.id)!
    expect(launch.cwd.startsWith(elsewhere.checkout)).toBe(true)
    expect(launch.plugins).toContain(TALLY)
  })

  it("renews a chat of a machine gone off the link onto the hub's own machine at once, never waiting for the old machine to come back (BTN-1739)", async () => {
    const machine = await connected(undefined, true)
    const own = (await run.answer<{ machines: PoolRow[] }>('machines/pool', { project: PROJECT_ID })).machines.find((row) => row.own)!.id
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    run.agent.script(card.id, async () => ({ say: 'Hello there.' }))
    run.agent.unscripted = (task) => (task.startsWith('chat-') ? async () => ({ say: 'Going on.' }) : undefined)
    await run.answer('chats/send', { id: card.id, text: 'Hi' })
    await run.until(() => run.agent.calls.some((call) => call.kind === 'launch' && call.task === card.id), 'the chat launched')
    const first = run.agent.calls.find((call) => call.kind === 'launch' && call.task === card.id)!
    await run.until(() => run.service.machineLink.network.holderOf(first.sessionId) === elsewhere.machine, 'the machine holds the chat session')

    elsewhere.offLink()
    await run.until(() => !run.service.machineLink.network.connected(machine), 'the machine off the link')
    await run.answer('chats/renew', { id: card.id, text: 'Go on here.', account: ACCOUNT, machine: own })
    const renewed = () => run.agent.calls.find((call) => call.kind === 'launch' && call.task.startsWith('chat-') && call.task !== card.id)
    await run.until(() => renewed() !== undefined, 'the renewed chat launched on the hub')

    const second = renewed()!
    expect(second.cwd.startsWith(elsewhere.checkout)).toBe(false)
    expect(second.prompt).toContain('Go on here.')
  })

  it("reads the transcript and the checkpoint of a session elsewhere on that machine, not in the hub's own folders (BTN-1574)", async () => {
    const gate = new Gate()
    run.agent.script('ABC-1', async (turn) => {
      turn.show({ text: 'Working', context: 120_000 })
      await turn.park(gate)
      return commitAndMerge('ABC-1.txt')(turn)
    })
    await connected()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1').length > 0, 'the session launched', { limitMs: 10 * 60_000 })
    const sessionId = run.agent.sessionsOf('ABC-1')[0]!.sessionId
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine, 'the machine holds the session')

    const homes: string[] = []
    const record = run.agent.record.bind(run.agent)
    run.agent.record = async (home, id) => {
      if (id === sessionId) homes.push(home.dir)
      return record(home, id)
    }
    const { host, port } = run.service.listen
    const read = (path: string) => fetch(`http://${host}:${port}/api/sessions/${sessionId}${path}`)
    const found = await read('')
    expect(found.status).toBe(200)
    expect(await found.json()).toMatchObject({ sessionId })
    expect((await read('/transcript')).status).not.toBe(400)
    let context: unknown
    await run.until(() => {
      void read('/checkpoint').then((response) => response.json()).then((body: { context: unknown }) => (context = body.context))
      return context === 120_000
    }, `the context of the machine's monitor: ${String(context)}`, { step: 500 })
    expect(homes.length).toBeGreaterThan(0)
    expect(homes.every((dir) => dir.startsWith(elsewhere.dir))).toBe(true)

    gate.open()
    await done()
  })

  it('ends a transcript read whose answer is lost and a download whose machine is gone, and brings ten downloads of one file at once whole (EKR-237)', async () => {
    let loseFeeds = false
    let cutAtTail = false
    let lost = 0
    // Two parts: the second one, the tail, is told from the first by its size.
    const bytes = randomBytes(PART_BYTES + 100_000)
    const tail = bytes.subarray(PART_BYTES).toString('base64').length
    const machine = await connected(undefined, false, undefined, {
      transport: (transport) => ({
        ...transport,
        events: async (post) => {
          const valueOf = (event: (typeof post.events)[number]) => (event.type === DONE_EVENT ? (event.payload as CommandDone).value : undefined)
          if (cutAtTail && post.events.map(valueOf).some((value) => typeof value === 'string' && value.length === tail)) {
            elsewhere.offLink()
            throw new Error('the link is cut')
          }
          const events = post.events.map((event) => {
            if (!loseFeeds || (valueOf(event) as { lines?: unknown } | undefined)?.lines === undefined) return event
            // An answer to a command nobody sent: the hub takes the event, and the read's own answer never comes.
            lost += 1
            return { ...event, payload: { seq: 1_000_000 } satisfies CommandDone }
          })
          return transport.events({ ...post, events })
        },
      }),
    })
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    run.agent.script(card.id, async () => ({ say: 'Hello there.' }))
    await run.answer('chats/send', { id: card.id, text: 'Hi' })
    await run.until(() => run.agent.calls.some((call) => call.kind === 'launch' && call.task === card.id), 'the chat launched')
    const { sessionId, cwd } = run.agent.calls.find((call) => call.kind === 'launch' && call.task === card.id)!
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine, 'the machine holds the chat session')
    run.agent.feed = async (home, id) =>
      id === sessionId && home.dir.startsWith(elsewhere.dir) ? { lines: [{ at: '2026-01-01T09:00:00.000Z', kind: 'text', text: 'Hello there.' }], turn: null } : undefined
    mkdirSync(join(cwd, '.temp', 'inbox'), { recursive: true })
    writeFileSync(join(cwd, '.temp', 'inbox', 'clip.mp4'), bytes)

    const { host, port } = run.service.listen
    /** A read of the page and when it ended, by the service's clock; the clock moves in small steps, so real bytes keep up with it. */
    const read = (path: string) => {
      const from = Date.now()
      const asked: { over?: { status: number; body: Buffer | undefined; ms: number } } = {}
      void fetch(`http://${host}:${port}/api/sessions/${sessionId}${path}`)
        .then(async (response) => ({ status: response.status, body: await response.arrayBuffer().then((body) => Buffer.from(body), () => undefined) }))
        .then((answer) => (asked.over = { ...answer, ms: Date.now() - from }))
      return asked
    }
    const over = async (asked: ReturnType<typeof read>, what: string, step = 100) => {
      await run.until(() => asked.over !== undefined, what, { step })
      return asked.over!
    }

    loseFeeds = true
    const late = await over(read('/transcript'), 'the read with a lost answer ended')
    expect(lost).toBe(1)
    expect(late.status).toBe(400)
    expect(JSON.parse(late.body!.toString())).toMatchObject({ notice: { code: 'machine.readLate', params: { seconds: READ_MS / 1000 } } })
    expect(late.ms).toBeGreaterThanOrEqual(READ_MS)
    expect(late.ms).toBeLessThan(READ_MS + 5_000)
    loseFeeds = false
    const again = await over(read('/transcript'), 'the read again answered')
    expect(JSON.parse(again.body!.toString())).toMatchObject({ lines: [{ text: 'Hello there.' }] })

    const many = Array.from({ length: 10 }, () => read('/files/clip.mp4'))
    for (const [index, asked] of many.entries()) {
      const whole = await over(asked, `download ${index + 1} of 10 ended`, 20)
      expect(whole.status).toBe(200)
      expect(whole.body?.equals(bytes)).toBe(true)
    }

    cutAtTail = true
    const cut = await over(read('/files/clip.mp4'), 'the download of a machine gone ended')
    expect(run.service.machineLink.network.connected(machine)).toBe(false)
    expect(cut).toMatchObject({ status: 200, body: undefined })
    expect(cut.ms).toBeLessThan(FILE_READ_MS + 10_000)
    cutAtTail = false
    await elsewhere.backOnLink()
    await run.until(() => run.service.machineLink.network.connected(machine), 'the machine back on the link')
    const back = await over(read('/files/clip.mp4'), 'the download after the machine is back ended', 20)
    expect(back.body?.equals(bytes)).toBe(true)
  })

  it('takes a message from the page into a session elsewhere mid-turn: the field is open and its mail hook gets it (BTN-1633)', async () => {
    const ready = new Gate()
    const gate = new Gate()
    const got: (string | null)[] = []
    run.agent.script('ABC-1', async (turn) => {
      turn.show({ text: 'Working' })
      // A hook before the hub has the launch's record gets 404: the first one here waits until the hub knows the session.
      await turn.park(ready)
      got.push(await turn.mail('PreToolUse'))
      await turn.park(gate)
      got.push(await turn.mail('PostToolUse'))
      return commitAndMerge('ABC-1.txt')(turn)
    })
    await connected()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1').length > 0, 'the session launched', { limitMs: 10 * 60_000 })
    const sessionId = run.agent.sessionsOf('ABC-1')[0]!.sessionId
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine && run.service.machineLink.port.midTurn('ABC-1'), 'the machine holds the session mid-turn')
    ready.open()
    await run.until(() => got.length === 1, 'the hook of ABC-1 asked for mail')
    await run.until(() => run.service.getState().mailbox[sessionId]?.listens === true, 'the page sees the session listen')

    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId, ask: null, answers: {}, text: 'Keep the old format.' })
    gate.open()
    await run.until(() => got.length === 2, 'the hook asked again')
    expect(got).toEqual([null, expect.stringContaining('Keep the old format.')])
    await run.until(() => run.service.getState().mailbox[sessionId]?.mail[0]?.fate === 'delivered', 'the machine said its hook got the message')
    expect(run.service.getState().mailbox[sessionId]?.mail).toEqual([expect.objectContaining({ fate: 'delivered', event: 'PostToolUse' })])
    await done()
  })

  it("takes a project chat's message mid-turn into its session elsewhere: the hub's mailbox gets it, where the hooks ask (BTN-1930)", async () => {
    const machine = await connected()
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    const ready = new Gate()
    const gate = new Gate()
    const got: (string | null)[] = []
    run.agent.script(card.id, async (turn) => {
      turn.show({ text: 'Working' })
      await turn.park(ready)
      got.push(await turn.mail('PreToolUse'))
      await turn.park(gate)
      got.push(await turn.mail('PostToolUse'))
      return { say: 'The code word is walrus.' }
    })
    await run.answer('chats/send', { id: card.id, text: 'Hi' })
    await run.until(() => run.agent.sessionsOf(card.id).length > 0, 'the chat launched')
    const sessionId = run.agent.sessionsOf(card.id)[0]!.sessionId
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine && run.service.machineLink.network.port(machine)?.midTurn(card.id) === true, 'the machine holds the chat session mid-turn')
    ready.open()
    await run.until(() => got.length === 1, 'the hook of the chat asked for mail')
    await run.until(() => run.service.getState().mailbox[sessionId]?.listens === true, 'the page sees the session listen')

    await run.answer('chats/send', { id: card.id, text: 'Code word: walrus' })
    expect(run.service.mailbox.of(sessionId)).toEqual([expect.objectContaining({ task: card.id, fate: 'waiting' })])
    gate.open()
    await run.until(() => got.length === 2, 'the hook asked again')
    expect(got).toEqual([null, expect.stringContaining('Code word: walrus')])
    await run.until(() => run.service.getState().mailbox[sessionId]?.mail[0]?.fate === 'delivered', 'the machine said its hook got the message')
    expect(run.service.getState().mailbox[sessionId]?.mail).toEqual([expect.objectContaining({ fate: 'delivered', event: 'PostToolUse' })])
    expect(run.agent.calls.filter((call) => call.kind === 'resume' && call.sessionId === sessionId)).toEqual([])
  })

  it("resumes a project chat's session elsewhere with the message its hooks missed at the end of the turn (BTN-1930)", async () => {
    const machine = await connected()
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    const ready = new Gate()
    const gate = new Gate()
    let asked = false
    run.agent.script(
      card.id,
      async (turn) => {
        turn.show({ text: 'Working' })
        await turn.park(ready)
        await turn.mail('PreToolUse')
        asked = true
        await turn.park(gate)
        return { say: 'Done.' }
      },
      async () => ({ say: 'The code word is otter.' }),
    )
    await run.answer('chats/send', { id: card.id, text: 'Hi' })
    await run.until(() => run.agent.sessionsOf(card.id).length > 0, 'the chat launched')
    const sessionId = run.agent.sessionsOf(card.id)[0]!.sessionId
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine && run.service.machineLink.network.port(machine)?.midTurn(card.id) === true, 'the machine holds the chat session mid-turn')
    ready.open()
    await run.until(() => asked && run.service.getState().mailbox[sessionId]?.listens === true, 'the page sees the session listen')

    await run.answer('chats/send', { id: card.id, text: 'Code word: otter' })
    // Past the mailbox's grace the hub still reads the turn under way on the chat's machine: no resume yet.
    await run.pass(30_000)
    expect(run.service.mailbox.of(sessionId)).toEqual([expect.objectContaining({ fate: 'waiting' })])
    expect(run.agent.calls.filter((call) => call.kind === 'resume')).toEqual([])
    gate.open()
    await run.until(() => run.agent.calls.some((call) => call.kind === 'resume' && call.task === card.id), 'the chat went on by a resume', { limitMs: 2 * 60_000 })
    expect(run.agent.calls.find((call) => call.kind === 'resume' && call.task === card.id)!.prompt).toContain('Code word: otter')
    await run.until(() => run.service.mailbox.of(sessionId)[0]?.fate === 'delivered', 'the message settled')
    expect(run.service.mailbox.of(sessionId)).toEqual([expect.objectContaining({ fate: 'delivered', event: 'resume' })])
  })

  it("hands the words that came with an allowed call of a task's session elsewhere to its mail hook (BTN-1931)", async () => {
    const ready = new Gate()
    const decided: unknown[] = []
    const got: (string | null)[] = []
    run.agent.script('ABC-1', async (turn) => {
      turn.show({ text: 'Working' })
      await turn.park(ready)
      got.push(await turn.mail('PreToolUse'))
      decided.push(await turn.permission('Bash', { command: 'rm -rf build' }))
      got.push(await turn.mail('PostToolUse'))
      return commitAndMerge('ABC-1.txt')(turn)
    })
    // The words travel longer than the allowed call takes: the hook asks while they are on their way (BTN-2360).
    await connected(undefined, false, undefined, {
      transport: (transport) => ({
        ...transport,
        events: async (post) => {
          if (post.events.some((event) => event.type === HUB_MAIL_EVENT)) await new Promise((resolve) => realTimeout(resolve, 500))
          return transport.events(post)
        },
      }),
    })
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1').length > 0, 'the session launched', { limitMs: 10 * 60_000 })
    const sessionId = run.agent.sessionsOf('ABC-1')[0]!.sessionId
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine && run.service.machineLink.port.midTurn('ABC-1'), 'the machine holds the session mid-turn')
    ready.open()
    await run.until(() => got.length === 1, 'the hook of ABC-1 asked for mail')
    const asked = () => run.service.getState().sessions.find((view) => view.task === 'ABC-1')?.ask ?? null
    await run.until(() => asked()?.permission !== undefined, 'the page shows the call to approve')

    const ask = asked()!
    const question = ask.questions[0]!
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId, ask: ask.id, answers: { [question.question]: question.options[0]!.label }, text: 'Only the build folder.' })
    await run.until(() => got.length === 2, 'the hook asked again')
    expect(decided).toEqual([{ behavior: 'allow' }])
    expect(got).toEqual([null, expect.stringContaining('Only the build folder.')])
    await run.until(() => run.service.getState().mailbox[sessionId]?.mail[0]?.fate === 'delivered', 'the machine said its hook got the message')
    expect(run.service.getState().mailbox[sessionId]?.mail).toEqual([expect.objectContaining({ fate: 'delivered', event: 'PostToolUse' })])
    await done()
  })

  it("hands the words that came with an allowed call of a project chat's session elsewhere to its mail hook (BTN-1931)", async () => {
    const machine = await connected()
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    const ready = new Gate()
    const decided: unknown[] = []
    const got: (string | null)[] = []
    run.agent.script(card.id, async (turn) => {
      turn.show({ text: 'Working' })
      await turn.park(ready)
      got.push(await turn.mail('PreToolUse'))
      decided.push(await turn.permission('Bash', { command: 'rm -rf build' }))
      got.push(await turn.mail('PostToolUse'))
      return { say: 'Cleaned.' }
    })
    await run.answer('chats/send', { id: card.id, text: 'Clean the build' })
    await run.until(() => run.agent.sessionsOf(card.id).length > 0, 'the chat launched')
    const sessionId = run.agent.sessionsOf(card.id)[0]!.sessionId
    await run.until(() => run.service.machineLink.network.holderOf(sessionId) === elsewhere.machine && run.service.machineLink.network.port(machine)?.midTurn(card.id) === true, 'the machine holds the chat session mid-turn')
    ready.open()
    await run.until(() => got.length === 1, 'the hook of the chat asked for mail')
    const asked = () => run.service.getState().sessions.find((view) => view.sessionId === sessionId)?.ask ?? null
    await run.until(() => asked()?.permission !== undefined, 'the page shows the call to approve')

    const question = asked()!.questions[0]!
    await run.answer('chats/send', { id: card.id, text: 'Only the build folder.', answers: { [question.question]: question.options[0]!.label } })
    await run.until(() => got.length === 2, 'the hook asked again')
    expect(decided).toEqual([{ behavior: 'allow' }])
    expect(got).toEqual([null, expect.stringContaining('Only the build folder.')])
    await run.until(() => run.service.getState().mailbox[sessionId]?.mail[0]?.fate === 'delivered', 'the machine said its hook got the message')
    expect(run.service.getState().mailbox[sessionId]?.mail).toEqual([expect.objectContaining({ fate: 'delivered', event: 'PostToolUse' })])
  })

  it("names the wait for the first limits poll of the machine's account in the chain, and launches once it answers (BTN-1521)", async () => {
    const gate = new Gate()
    // Every first poll is held, the hub's too, whose limits of the same account the machine would take: the account is
    // signed in on the machine, but its limits are not read yet.
    run.agent.windows = () => ({ fiveHour: null, sevenDay: null })
    await connected(() => (run.agent.usageGate = gate))
    expect(elsewhere.host.limits.unread(ACCOUNT)).toBe(true)
    await run.startChain(PROJECT_ID)

    const lane = () => run.service.dispatcher.state.active.find((chain) => chain.project === PROJECT_ID)
    await run.until(() => lane()?.limitsWait !== undefined, `the wait named: ${JSON.stringify(lane())}`, { limitMs: 10 * 60_000 })
    expect(lane()).toMatchObject({ current: null, paused: false, error: null, limitsWait: { account: ACCOUNT } })
    expect(run.agent.calls.filter((call) => call.kind === 'launch')).toEqual([])

    gate.open()
    await done()
    expect(lane()?.limitsWait).toBeUndefined()
  })

  it('frees the tasks a machine elsewhere was given but never launched: the one a reorder passed over at once, the next once the machine is off the link (BTN-1974)', async () => {
    const gate = new Gate()
    run.agent.windows = () => ({ fiveHour: null, sevenDay: null })
    run.agent.script('ABC-2', commitAndMerge('ABC-2.txt'))
    const machine = await connected(() => (run.agent.usageGate = gate))
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Work next' })
    const own = (await run.answer<{ machines: PoolRow[] }>('machines/pool', { project: PROJECT_ID })).machines.find((row) => row.own)!.id
    const assignments = run.service.machineLink.assignments
    const lane = () => run.service.dispatcher.state.active.find((chain) => chain.project === PROJECT_ID)
    await run.startChain(PROJECT_ID)
    await run.until(() => lane()?.limitsWait !== undefined && assignments.machineOf(PROJECT_ID, 'ABC-1') === machine, `ABC-1 given to the machine: ${JSON.stringify(lane())}`, { limitMs: 10 * 60_000 })

    // The lane waits for the machine's limits; the order changes under it, and it takes the other task.
    await run.post('chain/order', { project: PROJECT_ID, order: ['ABC-2', 'ABC-1'] })
    await run.until(() => assignments.machineOf(PROJECT_ID, 'ABC-2') === machine, 'ABC-2 given to the machine')
    expect(assignments.machineOf(PROJECT_ID, 'ABC-1')).toBeUndefined()

    // The machine goes off the link before its launch: the hub takes the task, nothing of it was there.
    elsewhere.offLink()
    await run.post('machines/enable', { project: PROJECT_ID, machine: own, enabled: true })
    await run.until(() => assignments.machineOf(PROJECT_ID, 'ABC-2') !== machine, 'ABC-2 let go by the machine off the link', { limitMs: 2 * 60_000 })
    expect(run.log.join('\n')).toContain(`chain: ABC-2 leaves machine ${machine}: it never launched there and the machine is off the link`)
    gate.open()
    await run.until(() => run.agent.calls.some((call) => call.kind === 'launch' && call.task === 'ABC-2'), 'ABC-2 launched on the hub', { limitMs: 10 * 60_000 })
    const launch = run.agent.calls.find((call) => call.kind === 'launch' && call.task === 'ABC-2')!
    expect(launch.cwd.startsWith(elsewhere.checkout + sep) || launch.cwd.startsWith(`${elsewhere.checkout}/`)).toBe(false)
  })

  it("asked to stop, waits out the turn of a session elsewhere through the hub's restart before the machine posts its sessions (BTN-1610)", async () => {
    const gate = new Gate()
    run.agent.script('ABC-1', async (turn) => {
      turn.show({ text: 'Working', context: 120_000 })
      await turn.park(gate)
      return { say: 'Stopped here' }
    })
    await connected()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1').length > 0, 'the session launched', { limitMs: 10 * 60_000 })
    const sessionId = run.agent.sessionsOf('ABC-1')[0]!.sessionId
    await run.until(() => run.service.machineLink.port.midTurn('ABC-1'), 'the hub sees the session mid-turn')

    const lane = () => run.service.dispatcher.state.active.find((chain) => chain.project === PROJECT_ID)
    await run.post('chain/stopAfter', { project: PROJECT_ID, on: true })
    expect(lane()).toMatchObject({ current: { task: 'ABC-1', sessionId }, stopAfter: true })

    // The hub comes up two minutes later, before the machine is back on the link: nothing of its sessions is known.
    // The halt's `vi.clearAllTimers` rewinds the fake clock to the start; set back, the session is no fresh launch.
    const downAt = Date.now()
    await run.restart(() => {
      elsewhere.offLink()
      vi.setSystemTime(downAt + 2 * 60_000)
    })
    await run.pass(60_000)
    expect(run.service.machineLink.port.sessionsRead('ABC-1')).toBe(false)
    expect(lane()).toMatchObject({ current: { task: 'ABC-1', sessionId }, stopAfter: true })

    await elsewhere.backOnLink()
    await run.until(() => run.service.machineLink.port.sessionsRead('ABC-1'), 'the machine posted its sessions')
    await run.pass(30_000)
    expect(lane()).toMatchObject({ current: { task: 'ABC-1', sessionId }, stopAfter: true })
    expect(run.log.join('\n')).not.toContain('stopped after its session\'s turn')

    gate.open()
    await run.until(() => lane() === undefined, 'the lane stopped after the turn', { limitMs: 5 * 60_000 })
    expect(run.service.dispatcher.state.released[PROJECT_ID]).toEqual(['ABC-1'])
    expect(await statusOf(1)).not.toBe('Done')
  })

  it("sends no move to a machine moving to the hub's build and steps its lane once it is back there, the chain never paused (BTN-1925)", async () => {
    const asked: string[] = []
    const machine = await connected(undefined, false, undefined, {
      update: {
        follow: async (build) => {
          asked.push(build.commit ?? '')
          return null
        },
      },
    })
    const hub = run.gitIn(process.cwd(), 'rev-parse', 'HEAD')
    // Restarted on another commit, the machine is asked to come to the hub's at once: it has no lane to settle.
    await elsewhere.restart({ commit: '0'.repeat(40) })
    await run.until(() => run.log.some((line) => line.includes(`machine ${machine} (Elsewhere) moves to the hub's ${hub}`)), 'the machine asked to move')
    expect(asked).toEqual([hub])

    await run.startChain(PROJECT_ID)
    await run.pass(60_000)
    const lane = () => run.service.dispatcher.state.active.find((chain) => chain.project === PROJECT_ID)
    expect(lane()).toMatchObject({ machine, paused: false, error: null })
    expect(run.agent.calls.filter((call) => call.kind === 'launch')).toEqual([])

    await elsewhere.restart({ commit: hub })
    await run.until(() => run.log.some((line) => line.includes(`machine ${machine} (Elsewhere) is back on the hub's build`)), 'the machine back on the build')
    await done()
    expect(run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)).toEqual(['ABC-1'])
    expect(run.log.join('\n')).not.toMatch(/chain: \S+ paused/)
    expect(asked).toHaveLength(1)
  })

  it("ends the lane of a machine taken off the pool and the link, never running a second task of the project on the hub's own machine across its restart (BTN-1625)", async () => {
    const gates = { 'ABC-1': new Gate(), 'ABC-2': new Gate() }
    for (const task of ['ABC-1', 'ABC-2'] as const) {
      run.agent.script(task, async (turn) => {
        turn.show({ text: 'Working' })
        await turn.park(gates[task])
        return commitAndMerge(`${task}.txt`)(turn)
      })
    }
    run.agent.script('ABC-3', commitAndMerge('ABC-3.txt'))
    const machine = await connected(undefined, true)
    const own = (await run.answer<{ machines: PoolRow[] }>('machines/pool', { project: PROJECT_ID })).machines.find((row) => row.own)!.id
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Work on the hub' })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Work next' })
    await run.post('task/run', { task: 'ABC-1', machines: [own] })
    await run.post('task/run', { task: 'ABC-2', machines: [machine] })
    run.service.configStore.saveWidth(PROJECT_ID, 2)
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1').length > 0 && run.agent.sessionsOf('ABC-2').length > 0, 'both lanes launched', { limitMs: 10 * 60_000 })
    // The restart below is not mid-launch: both launches are back on the hub (a launch's answer trails its session).
    await run.until(() => ['ABC-1', 'ABC-2'].every((task) => run.service.dispatcher.held(PROJECT_ID).includes(task)), 'both launches answered')

    const elsewhereCwd = (cwd: string) => cwd.startsWith(elsewhere.checkout + sep) || cwd.startsWith(`${elsewhere.checkout}/`)
    const onOwn = () => run.agent.calls.filter((call) => call.kind !== 'stop' && !elsewhereCwd(call.cwd)).map((call) => `${call.kind} ${call.task}`)
    expect(onOwn()).toEqual(['launch ABC-1'])

    // The machine leaves the project's pool and the link with its session mid-turn; the hub comes up without it.
    await run.post('machines/enable', { project: PROJECT_ID, machine, enabled: false })
    const downAt = Date.now()
    await run.restart(() => {
      elsewhere.offLink()
      vi.setSystemTime(downAt + 2 * 60_000)
    })
    await run.pass(2 * 60_000)
    expect(onOwn()).toEqual(['launch ABC-1'])

    // The machine is back: its session stays its own, finishes there, and its lane ends instead of taking ABC-3.
    await elsewhere.backOnLink()
    await run.until(() => run.service.machineLink.port.sessionsRead('ABC-2'), 'the machine posted its sessions')
    expect(run.service.machineLink.assignments.machineOf(PROJECT_ID, 'ABC-1')).toBe(own)
    gates['ABC-2'].open()
    await run.until(() => run.log.join('\n').includes(`on machine ${machine} ends: the machine no longer serves the project`), 'the lane of the machine ended', { limitMs: 10 * 60_000 })
    await run.pass(30_000)
    expect(onOwn()).toEqual(['launch ABC-1'])
    expect(run.agent.calls.filter((call) => call.task === 'ABC-3')).toEqual([])

    gates['ABC-1'].open()
    await run.until(() => run.agent.calls.some((call) => call.kind === 'launch' && call.task === 'ABC-3'), 'ABC-3 launched on the hub', { limitMs: 10 * 60_000 })
    expect(onOwn()).toEqual(['launch ABC-1', 'launch ABC-3'])
  })

  it("keeps the install a task elsewhere is pinned to through an update on the hub: its next turn calls the keyed server with the hub's key (BTN-1992)", async () => {
    const server = await keyedServer('token-1')
    onTestFinished(() => new Promise<void>((resolve) => server.http.close(() => resolve())))
    const answers: string[] = []
    const call = async (turn: TurnContext) => answers.push(await turn.tool('example', 'echo', {}))
    const turns: Turn[] = [async (turn) => (await call(turn), { ask: 'Go on?' }), async (turn) => (await call(turn), commitAndMerge('ABC-1.txt')(turn))]
    const machine = await connected(undefined, false, () => installExample(run, server.url), undefined, turns)
    const installs = () => exampleInstalls(run)
    const [pinned] = installs()
    await run.startChain(PROJECT_ID)
    let session: ReturnType<typeof run.agent.sessionsOf>[number] | undefined
    await run.until(() => (session = run.agent.sessionsOf('ABC-1')[0])?.ask != null, 'the question of the first turn')
    expect(answers).toEqual(['pong'])
    await run.until(() => run.service.packages.pinsOf(PROJECT_ID)['ABC-1']?.example === pinned, 'the hub took the pin of the machine')

    await updateExample(run)
    expect(installs()).toEqual([pinned, expect.any(String)])
    const current = installs()[1]!
    await run.until(() => elsewhere.context.brief.hubServers().some((route) => route.includes(current)), "the machine holds the hub's routes of the new install")
    expect(elsewhere.context.brief.hubServers().some((route) => route.includes(pinned!))).toBe(true)

    const lane = () => run.service.dispatcher.state.active.find((chain) => chain.project === PROJECT_ID)
    const asked = () => run.service.machineLink.network.port(machine)?.asked('ABC-1')
    await run.until(() => lane()?.current?.sessionId === session!.sessionId && asked() === session!.ask!.id, 'the hub sees the question')
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: session!.sessionId, ask: session!.ask!.id, answers: { 'Go on?': 'Yes' }, text: '' })
    await done()
    expect(answers).toEqual(['pong', 'pong'])
    expect(run.agent.calls.filter((each) => each.task === 'ABC-1' && each.kind !== 'stop').map((each) => each.kind)).toEqual(['launch', 'resume'])
    // Done: the pin goes, and with it the install nothing holds any more.
    await run.until(() => installs().length === 1, 'the old install pruned after Done')
    expect(installs()).toEqual([current])
  })

  it('keeps the installs a chat elsewhere runs on through an update, and lets them go on the machine and on the hub with the chat (EKR-215)', async () => {
    const server = await keyedServer('token-1')
    onTestFinished(() => new Promise<void>((resolve) => server.http.close(() => resolve())))
    const machine = await connected(undefined, false, () => installExample(run, server.url))
    const there = join(elsewhere.dir, 'state', 'packages.json')
    const [first] = exampleInstalls(run)
    const gate = new Gate()
    const answers: string[] = []
    const card = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    run.agent.script(card.id, async (turn) => {
      answers.push(await turn.tool('example', 'echo', {}))
      await turn.park(gate)
      answers.push(await turn.tool('example', 'echo', {}))
      return { say: 'Both answered.' }
    })
    await run.answer('chats/send', { id: card.id, text: 'Call it twice.' })
    await run.until(() => answers.length === 1, 'the first call answered')
    await run.until(() => run.service.packages.pinsOf(PROJECT_ID)[card.id]?.example === first, 'the hub took the pins of the chat')

    await updateExample(run)
    const second = exampleInstalls(run).at(-1)!
    expect(second).not.toBe(first)
    await run.until(() => exampleInstalls(run, there).includes(second), 'the machine followed the update')
    expect(exampleInstalls(run, there)).toEqual([first, second])
    gate.open()
    await run.until(() => answers.length === 2, 'the second call answered at the old address')
    expect(answers).toEqual(['pong', 'pong'])

    await run.answer('chats/hide', { id: card.id })
    await run.until(() => exampleInstalls(run, there).length === 1, 'the machine let the old install go')
    await run.until(() => exampleInstalls(run).length === 1, 'the hub let the old install go')
    expect([exampleInstalls(run), exampleInstalls(run, there)]).toEqual([[second], [second]])
  })

  it('lets the pins of a task elsewhere cancelled after its session stopped go on the machine and on the hub (BTN-1994)', async () => {
    // The session's process dies: a session resting after its turn, on a question or not, is live and holds the pins.
    await connected(undefined, false, undefined, undefined, [async () => ({ crash: true })])
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.packages.pinsOf(PROJECT_ID)['ABC-1'] !== undefined, 'the hub took the pins of the machine')
    expect(elsewhere.host.packages.pinsOf(PROJECT_ID)['ABC-1']).toBeDefined()
    // A live session keeps its task's pins until a later brief: the cancel comes once the machine has seen it end.
    const ended = () => elsewhere.context.sessions.some((view) => view.task === 'ABC-1') && !holdsTask(elsewhere.context.liveView('ABC-1'))
    await run.until(ended, 'the machine saw the session end')

    await cancel()
    await run.until(() => elsewhere.host.packages.pinsOf(PROJECT_ID)['ABC-1'] === undefined, 'the machine let the pins go', { limitMs: 10 * 60_000 })
    await run.until(() => run.service.packages.pinsOf(PROJECT_ID)['ABC-1'] === undefined, 'the hub let the pins go', { limitMs: 10 * 60_000 })
  })

  it('keeps the pins of a task elsewhere cancelled mid-turn, and lets them go once its session rests without a process (BTN-1997)', async () => {
    // A turn of the scripted agent ends at rest with no process, as a Codex or OpenCode session between turns.
    const gate = new Gate()
    await connected(undefined, false, undefined, undefined, [async (turn) => (await turn.park(gate), { say: 'Stopped here' })])
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.packages.pinsOf(PROJECT_ID)['ABC-1'] !== undefined, 'the hub took the pins of the machine')
    // The pins are written at the launch, before the machine's monitor reads the session: a cancel brief ahead of that read finds nothing running (BTN-2016).
    await run.until(() => holdsPins(elsewhere.context.liveView('ABC-1'), elsewhere.context.agents), 'the machine sees the session run')

    await cancel()
    await run.until(() => elsewhere.context.brief.dropped(PROJECT_ID, 'ABC-1'), 'the machine saw the task cancelled', { limitMs: 10 * 60_000 })
    expect(elsewhere.host.packages.pinsOf(PROJECT_ID)['ABC-1']).toBeDefined()

    gate.open()
    const resting = () => run.agent.sessionsOf('ABC-1')[0]?.resting === true && elsewhere.context.liveView('ABC-1')?.lamp === 'waiting'
    await run.until(resting, 'the session rests after its turn', { limitMs: 10 * 60_000 })
    // A later brief finds the session at rest: the chain has ended, and a new task changes the brief.
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Later work' })
    await run.until(() => elsewhere.host.packages.pinsOf(PROJECT_ID)['ABC-1'] === undefined, 'the machine let the pins go', { limitMs: 10 * 60_000 })
    await run.until(() => run.service.packages.pinsOf(PROJECT_ID)['ABC-1'] === undefined, 'the hub let the pins go', { limitMs: 10 * 60_000 })
  })
})
