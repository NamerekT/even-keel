import { describe, expect, it, vi } from 'vitest'
import type { SessionMcp, SetChange } from '../agent/contract.js'
import type { SessionPackages } from './launch.js'
import { LiveApply, type LiveApplyDeps } from './live-apply.js'
import { StartedPackages } from './started.js'

const session = { sessionId: 's1', task: 'ABC-1', agent: 'claude' }
/** The packages of the catalog with their servers; `skills` has none. */
const SERVERS: Record<string, SessionMcp[]> = Object.fromEntries(
  [['tasks', ['tasks']], ['mail', ['mail', 'drafts']], ['docs', ['docs']], ['skills', []]].map(([name, servers]) =>
    [name, (servers as string[]).map((server) => ({ name: server, plugin: null, url: `http://127.0.0.1:1/${server}` }))]),
)

/** A live session on `held`; `on` is the set it is to have, changed by `turn`. */
function setup({ held = ['tasks'], on = held, change = null, agent = 'claude', streams = Object.keys(SERVERS) }: {
  held?: string[] | null
  on?: string[] | null
  change?: { errors: Record<string, string> } | null
  agent?: string
  /** Packages whose servers have a stream. */
  streams?: string[]
} = {}) {
  let set = on ?? []
  const started = new StartedPackages()
  if (held !== null) started.record('s1', 'p', 'ABC-1', held)
  const setNow = vi.fn((..._: unknown[]): SessionPackages => ({
    mcp: set.flatMap((name) => SERVERS[name]!),
    spare: [],
    plugins: set.map((name) => ({ package: name, dir: `/cache/${name}`, name, marketplace: 'm', marketplaceFile: 'm.json', servers: [] })),
    installs: Object.fromEntries(set.map((name) => [name, '1'])),
    servers: SERVERS,
  }))
  const packages = {
    setNow, joinSet: vi.fn(), failing: vi.fn((): string[] => []), pinnedNames: vi.fn(() => ['tasks', 'mail']),
    announce: vi.fn((_project: string, _holder: string, name: string) => streams.includes(name)),
  }
  const changeOf = vi.fn<(at: unknown, change: SetChange) => Promise<{ errors: Record<string, string> } | null>>().mockResolvedValue(change)
  const changed = vi.fn()
  const lines: string[] = []
  const deps = {
    started, packages, change: changeOf, changed, live: () => [{ ...session, agent }], log: (line: string) => lines.push(line),
    runOf: () => (held === null && on !== null ? { project: 'p', task: 'ABC-1' } : undefined),
  } as unknown as LiveApplyDeps
  return { live: new LiveApply(deps), started, packages, changeOf, changed, lines, turn: (...names: string[]) => (set = names), view: () => new LiveApply(deps).viewOf({ ...session, agent }) }
}

describe('LiveApply of a session its agent can change', () => {
  const answered = { errors: {} }

  it('gives it the new set at once and names what it loses and the plugins it lacks', async () => {
    const { live, changeOf, started, packages, changed, turn } = setup({ held: ['tasks', 'docs'], change: answered })
    turn('tasks', 'mail')
    await live.apply('ABC-1')
    const change = changeOf.mock.calls[0]![1]
    expect(change.mcp.map((each) => each.name)).toEqual(['tasks', 'mail', 'drafts'])
    expect(change.gone.map((each) => each.name)).toEqual(['docs'])
    expect(change.plugins.map((each) => each.package)).toEqual(['mail'])
    expect(packages.joinSet).toHaveBeenCalledWith('p', 'ABC-1', { tasks: '1', mail: '1' })
    expect(started.of('s1')!.names).toEqual(['tasks', 'mail'])
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('does nothing for the set it has', async () => {
    const { live, changeOf, packages } = setup({ change: answered })
    await live.apply('ABC-1')
    expect(changeOf).not.toHaveBeenCalled()
    expect(packages.joinSet).not.toHaveBeenCalled()
  })

  it('loads the plugin of a package with skills alone, and keeps one turned off till the process ends', async () => {
    const { live, changeOf, started, turn } = setup({ change: answered })
    turn('tasks', 'skills')
    await live.apply('ABC-1')
    turn('tasks')
    await live.apply('ABC-1')
    expect(changeOf).toHaveBeenCalledTimes(1)
    expect(started.of('s1')!.names).toEqual(['tasks', 'skills'])
  })

  it('shows a package whose server did not connect, and tries it again only with the user\'s message', async () => {
    const { live, changeOf, turn, lines, view } = setup({ change: { errors: { drafts: 'refused' } } })
    turn('tasks', 'mail')
    await live.apply('ABC-1')
    expect(view()).toEqual({ active: ['mail', 'tasks'], failed: ['mail'] })
    expect(lines[0]).toContain('not connected: {"drafts":"refused"}')
    await live.apply('ABC-1')
    expect(changeOf).toHaveBeenCalledTimes(1)
    changeOf.mockResolvedValue(answered)
    await live.apply('ABC-1', true)
    expect(changeOf).toHaveBeenCalledTimes(2)
    expect(view()).toEqual({ active: ['mail', 'tasks'] })
  })

  it('leaves a change that failed whole until the set changes again or the user writes', async () => {
    const { live, changeOf, started, turn, lines } = setup()
    changeOf.mockRejectedValue(new Error('no answer'))
    turn('tasks', 'mail')
    await live.apply('ABC-1')
    await live.apply('ABC-1')
    expect(changeOf).toHaveBeenCalledTimes(1)
    expect(lines).toEqual([expect.stringContaining('did not change: no answer')])
    expect(started.of('s1')!.names).toEqual(['tasks'])
    await live.apply('ABC-1', true)
    expect(changeOf).toHaveBeenCalledTimes(2)
    turn('tasks', 'docs')
    await live.apply('ABC-1')
    expect(changeOf).toHaveBeenCalledTimes(3)
  })

  it('takes two changes in a row one after the other', async () => {
    const { live, changeOf, started, turn } = setup()
    let answer: (value: { errors: Record<string, string> }) => void = () => {}
    changeOf.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValueOnce(answered)
    turn('tasks', 'mail')
    const first = live.apply('ABC-1')
    await vi.waitFor(() => expect(changeOf).toHaveBeenCalledTimes(1))
    turn('tasks')
    const second = live.apply('ABC-1')
    answer(answered)
    await Promise.all([first, second])
    expect(changeOf.mock.calls[1]![1].gone.map((each) => each.name)).toEqual(['mail', 'drafts'])
    expect(started.of('s1')!.names).toEqual(['tasks'])
  })
})

describe('LiveApply of a Claude --bg session', () => {
  it('records what its streams told it, both ways', async () => {
    const { live, packages, started, turn, view } = setup({ held: ['tasks', 'docs'] })
    turn('tasks', 'mail')
    await live.apply('ABC-1')
    expect(packages.announce.mock.calls).toEqual([['p', 'ABC-1', 'mail', ['mail', 'drafts']], ['p', 'ABC-1', 'docs', ['docs']]])
    expect(started.of('s1')!.names).toEqual(['tasks', 'mail'])
    expect(live.pending('ABC-1')).toBe(false)
    expect(view()).toEqual({ active: ['mail', 'tasks'] })
  })

  it('waits for the next message with a package its streams cannot tell of', async () => {
    const { live, started, turn, view } = setup({ held: ['tasks', 'docs'], streams: ['mail'] })
    turn('tasks', 'mail')
    await live.apply('ABC-1')
    expect(started.of('s1')!.names).toEqual(['tasks', 'docs', 'mail'])
    expect(live.pending('ABC-1')).toBe(true)
    expect(live.pending('ABC-2')).toBe(false)
    expect(view()).toEqual({ active: ['docs', 'mail', 'tasks'], wanted: ['mail', 'tasks'] })
  })

  it('waits for nothing over skills and hooks alone', async () => {
    const { live, turn, view } = setup()
    turn('tasks', 'skills')
    await live.apply('ABC-1')
    expect(live.pending('ABC-1')).toBe(false)
    expect(view()).toEqual({ active: ['tasks'] })
  })
})

describe('LiveApply', () => {
  it('leaves the other agents alone: every turn of theirs takes the current set', async () => {
    const { live, changeOf, packages, turn, view } = setup({ agent: 'codex' })
    turn('tasks', 'mail')
    await live.apply('ABC-1')
    expect(changeOf).not.toHaveBeenCalled()
    expect(packages.announce).not.toHaveBeenCalled()
    expect(live.pending('ABC-1')).toBe(false)
    expect(view()).toEqual({ active: ['tasks'], wanted: ['mail', 'tasks'] })
  })

  it('takes the pin for the set of a session with no record, and leaves one nothing is known of', async () => {
    const pinned = setup({ held: null, on: ['tasks'] })
    expect(pinned.view()).toEqual({ active: ['mail', 'tasks'], wanted: ['tasks'] })
    const unknown = setup({ held: null, on: null })
    await unknown.live.apply('ABC-1')
    expect(unknown.view()).toBeUndefined()
    expect(unknown.changeOf).not.toHaveBeenCalled()
  })

  it("asks for the set with the chat's own choice", () => {
    const { started, packages, view } = setup()
    started.choose('ABC-1', { mail: true })
    view()
    expect(packages.setNow).toHaveBeenLastCalledWith('p', 'ABC-1', 'claude', { mail: true })
  })

  it('shows a package on for the chat alone whose server does not answer', () => {
    const { packages, view } = setup()
    packages.failing.mockReturnValue(['mail'])
    expect(view()).toEqual({ active: ['tasks'], failed: ['mail'] })
  })

  it('goes over the live sessions once for a burst of changes', async () => {
    const { live, changeOf, turn } = setup({ change: { errors: {} } })
    turn('tasks', 'mail')
    live.sweep()
    live.sweep()
    await vi.waitFor(() => expect(changeOf).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setImmediate(resolve))
    expect(changeOf).toHaveBeenCalledTimes(1)
  })
})
