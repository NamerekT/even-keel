import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActiveChain, ChainState, CurrentTask, DispatcherDeps } from '../chain/model.js'
import type { HandoffSession, LimitedSession } from '../chain/relay.js'
import { PROMPTS } from '../chain/prompts.js'
import { notice, type Notice } from '../notice/notice.js'
import { bench, PROJECT, REPO, tick } from './remote.fixture.js'
import { taskMoves } from './tasks.js'

const NOW = '2026-11-16T10:00:00.000Z'
const OTHER = '22222222-2222-4222-8222-222222222222'

const session: HandoffSession = {
  sessionId: 'session-1',
  agentId: 'claude',
  account: 'main',
  cwd: REPO,
  workdir: REPO,
  branch: null,
  transcript: null,
  lastReplyAt: null,
  recent: [],
  lastMessage: null,
  checkpoint: null,
}

/** The hub's chain of the project with ABC-1 current, its moves over the bench's link and what they pause on. */
async function linked(project = PROJECT, brief?: Parameters<typeof bench>[0], note?: Parameters<typeof bench>[1], extra: Partial<DispatcherDeps> = {}) {
  const made = await bench(brief, note)
  const machine = made.boot('first')
  await machine.end.start()
  await tick()
  const current: CurrentTask = { task: 'ABC-1', sessionId: 'session-1', since: NOW }
  const chain: ActiveChain = { project, current, paused: false, error: null }
  const state = { active: [chain], ci: {} } as unknown as ChainState
  const halts: Array<{ notice: Notice; keep: boolean | undefined }> = []
  let saves = 0
  const deps = {
    machine: made.port,
    blocked: () => undefined,
    promptLanguage: () => 'en',
    mainBranch: () => 'main',
    pullRequests: () => false,
    plain: () => false,
    save: () => void (saves += 1),
    log: (line: string) => made.log.push(line),
    ...extra,
  } as unknown as DispatcherDeps
  const moves = taskMoves(state, deps, (_chain, error, keep) => void halts.push({ notice: error, keep }))
  made.state.live['ABC-1'] = 'session-1'
  await machine.runner.publish()
  await tick()
  const stop = () => {
    machine.end.stop()
    made.hub.stop()
  }
  return { ...made, ...machine, chainState: state, chain, current, moves, halts, saves: () => saves, stop }
}

describe('the moves of a task session over the link', () => {
  let stop: Array<() => void> = []
  const started = async (project?: string) => {
    const made = await linked(project)
    stop.push(made.stop)
    return made
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    for (const each of stop) each()
    stop = []
    vi.useRealTimers()
  })

  it('sends no follow while the mirror shows the machine nothing to do', async () => {
    const { moves, chain, current, ran } = await started()
    await moves.follow(chain, current)
    expect(ran.map((command) => command.type)).toEqual([])
  })

  it('carries a fresh hub brief to a handoff on a machine with no earlier launch', async () => {
    const brief = { prompt: '\nUpdated task text\n', task: { title: 'Example', description: 'Updated task text' } }
    const made = await linked(PROJECT, async () => brief)
    stop.push(made.stop)
    const relay = vi.fn(async () => 'session-2')
    Object.assign(made.local, { relay, locate: async () => session })
    const handed = made.moves.handOver(PROJECT, 'ABC-1', session, 'restart')
    await tick()
    expect(await handed).toBe('session-2')
    expect(relay).toHaveBeenCalledWith('ABC-1', session, expect.any(String), 'restart', brief)
  })

  it('names the handed-over session and its machine for the logbook tools when the hub says the project brings them (BTN-1781)', async () => {
    const named: Array<[string, string]> = []
    const made = await linked(PROJECT, undefined, undefined, { logbook: (task, sessionId) => (named.push([task, sessionId]), 'Laptop') })
    stop.push(made.stop)
    const relay = vi.fn(async (_task: string, _session: HandoffSession, _prompt: string) => 'session-2')
    const transcript = 'C:/claude/projects/repo/session-1.jsonl'
    Object.assign(made.local, { relay, locate: async () => ({ ...session, transcript }) })
    const handed = made.moves.handOver(PROJECT, 'ABC-1', { ...session, transcript }, 'restart')
    await tick()
    expect(await handed).toBe('session-2')
    const prompt = relay.mock.calls[0]?.[2] ?? ''
    expect(named).toEqual([['ABC-1', 'session-1']])
    expect(prompt).toContain('`session-1` on the machine "Laptop"')
    expect(prompt).not.toContain(transcript)
  })

  it.each([true, undefined])('carries to a fix handed over in PR mode its own rules, a rerun already made: %s (BTN-2407)', async (reran) => {
    const made = await linked(PROJECT, undefined, undefined, { pullRequests: () => true })
    stop.push(made.stop)
    made.chainState.ci = { [PROJECT]: { fix: { task: 'ABC-FIX', at: NOW, commit: 'b1b1b1b', report: 'CI failed.', ...(reran && { reran }) } } } as unknown as ChainState['ci']
    const relay = vi.fn(async (_task: string, _session: HandoffSession, _prompt: string) => 'session-2')
    Object.assign(made.local, { relay, locate: async () => session })
    const handed = made.moves.handOver(PROJECT, 'ABC-FIX', session, 'restart')
    await tick()
    expect(await handed).toBe('session-2')
    expect(relay.mock.calls[0]?.[2]).toContain(PROMPTS.en.fixRules('main', reran === true))
  })

  it('puts the note the hub keeps into the handoff prompt only when the handed-over session wrote it (BTN-1046)', async () => {
    const notes = { 'session-1': 'Done: the parser. Next: npm test -- parser.', 'session-0': 'An older session wrote this.' }
    for (const [writer, text] of Object.entries(notes)) {
      const made = await linked(PROJECT, undefined, async () => ({ sessionId: writer, at: NOW, note: text }))
      stop.push(made.stop)
      const relay = vi.fn(async (_task: string, _session: HandoffSession, _prompt: string) => 'session-2')
      Object.assign(made.local, { relay, locate: async () => ({ ...session, checkpoint: '' }) })
      const handed = made.moves.handOver(PROJECT, 'ABC-1', { ...session, checkpoint: '' }, 'checkpoint')
      await tick()
      expect(await handed).toBe('session-2')
      const prompt = relay.mock.calls[0]?.[2] ?? ''
      if (writer === 'session-1') expect(prompt).toContain(text)
      else expect(prompt).not.toContain(text)
    }
  })

  it('carries the limit hold the machine took back into the hub task', async () => {
    const limited: LimitedSession = { ...session, limit: { at: NOW, text: 'rate limited' } }
    const made = await started()
    Object.assign(made.local, {
      limited: () => limited,
      limitResetAfter: () => '2026-11-16T15:00:00.000Z',
      accountAt: () => 'main/john@example.com',
      limitReopenedAt: () => null,
    })
    await made.runner.publish()
    await tick()
    const followed = made.moves.follow(made.chain, made.current)
    await tick()
    await followed
    expect(made.ran.map((command) => command.type)).toEqual(['task.follow'])
    expect(made.current.limit).toEqual({ at: NOW, account: 'main/john@example.com', resetsAt: '2026-11-16T15:00:00.000Z', lastReplyAt: null, then: 'relay', acted: null })
    expect(made.saves()).toBeGreaterThan(0)
    expect(made.halts).toEqual([])
  })

  it('puts the state the machine kept mid-move into the hub task before the move ends', async () => {
    const made = await started()
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    Object.assign(made.local, {
      handoff: () => session,
      reply: async () => {
        await gate
        return 'session-1'
      },
    })
    let delivered: boolean | undefined
    void made.moves.deliver(made.chain, made.current, session, 'Yes.', 'Go on?').then((value) => (delivered = value))
    await tick()
    expect(made.ran.map((command) => [command.type, command.project])).toEqual([['task.deliver', PROJECT]])
    expect(made.current).toMatchObject({ starting: NOW, move: 'answer', answering: true, reply: 'Yes.', ask: 'Go on?' })
    open()
    await tick()
    expect(delivered).toBe(true)
    expect(made.current).toEqual({ task: 'ABC-1', sessionId: 'session-1', since: NOW, resumedAt: NOW })
    expect(made.journal).toEqual([{ at: NOW, project: PROJECT, task: 'ABC-1', sessionId: 'session-1', reason: 'answer', previous: 'session-1' }])
  })

  /** The hub's chain after its restart: the task as the hub kept it mid-move, before the move's end reached it. */
  const restarted = (current: CurrentTask): { chain: ActiveChain; current: CurrentTask } => {
    const kept = structuredClone(current)
    return { chain: { project: PROJECT, current: kept, paused: false, error: null }, current: kept }
  }

  it('journals an answer once when the hub restarted before the move came back: its recovery finds the entry written (BTN-1943)', async () => {
    const made = await started()
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    let replied: string | null = null
    Object.assign(made.local, {
      handoff: () => ({ ...session, lastReplyAt: replied }),
      reply: async () => {
        await gate
        replied = new Date(Date.parse(NOW) + 5_000).toISOString()
        return 'session-1'
      },
    })
    void made.moves.deliver(made.chain, made.current, session, 'Yes.', 'Go on?')
    await tick()
    const after = restarted(made.current)
    open()
    await tick()
    expect(made.journal).toHaveLength(1)

    await tick(10_000)
    const followed = made.moves.follow(after.chain, after.current)
    await tick()
    await followed
    expect(after.current).toMatchObject({ sessionId: 'session-1', resumedAt: NOW })
    expect(after.current.starting).toBeUndefined()
    expect(made.journal).toEqual([{ at: NOW, project: PROJECT, task: 'ABC-1', sessionId: 'session-1', reason: 'answer', previous: 'session-1' }])
  })

  it('journals a new session once when the hub restarted before the handover came back (BTN-1943)', async () => {
    const made = await started()
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    let current: HandoffSession = session
    Object.assign(made.local, {
      handoff: () => current,
      locate: async () => session,
      relay: async () => {
        await gate
        current = { ...session, sessionId: 'session-2' }
        return 'session-2'
      },
    })
    void made.moves.handOverCurrent(made.chain, made.current, session, 'restart')
    await tick()
    const after = restarted(made.current)
    open()
    await tick()
    expect(made.journal).toHaveLength(1)

    const followed = made.moves.follow(after.chain, after.current)
    await tick()
    await followed
    expect(after.current).toMatchObject({ sessionId: 'session-2', resumedAt: NOW })
    expect(made.journal).toEqual([{ at: NOW, project: PROJECT, task: 'ABC-1', sessionId: 'session-2', reason: 'restart', previous: 'session-1' }])
  })

  it('pauses the hub chain on the halt the machine came to, keeping its task on a refused model', async () => {
    const made = await started()
    const refusal = notice('chain.modelUnavailable', { model: 'openai/denied' })
    Object.assign(made.local, { modelRefusal: (_task: string, sessionId: string) => (sessionId === 'session-1' ? refusal : undefined) })
    await made.runner.publish()
    await tick()
    const followed = made.moves.follow(made.chain, made.current)
    await tick()
    await followed
    expect(made.halts).toEqual([{ notice: refusal, keep: true }])
  })

  it('pauses the chain when the machine refuses the move of a project it does not serve', async () => {
    const made = await started(OTHER)
    made.current.limit = { at: NOW, account: 'main', resetsAt: '2026-11-16T15:00:00.000Z', lastReplyAt: null, then: 'relay', acted: null }
    const followed = made.moves.follow(made.chain, made.current)
    await tick()
    await followed
    expect(made.halts).toEqual([{ notice: { code: 'machine.commandRefused', params: { command: 'task.follow', reason: 'project' } }, keep: undefined }])
  })
})
