import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HERE_MS, textOfReply, toolReply, type AppAsk, type AppDown, type AppPresence, type AppUp } from '../browser/app-call.js'
import { chatKey } from '../browser/app-name.js'
import type { ConsentCard } from '../browser/consents.js'
import type { TabSink } from '../browser/live.js'
import { Apps } from './apps.js'

const HERE: AppPresence = { locked: false, front: true, idleMs: 1_000, chats: [chatKey('p1', 'ABC-1')] }
const askOf = (name: string, args: object = {}, more: Partial<AppAsk> = {}): AppAsk => ({
  scope: { project: 'p1', task: 'ABC-1' },
  message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  want: 'any',
  files: [],
  ...more,
})

describe('Apps', () => {
  let apps: Apps
  let changed: ReturnType<typeof vi.fn>
  let secret: ReturnType<typeof vi.fn>
  let askForeign: boolean
  let log: string[]

  beforeEach(() => {
    log = []
    vi.useFakeTimers()
    changed = vi.fn()
    askForeign = true
    secret = vi.fn(async () => ({ kind: 'value', value: 'hunter2' }))
    apps = new Apps({
      rulesOf: () => ({ rules: { own: [], allowed: ['example.com'] }, askForeign, risky: ['Pay'], unattended: true, closed: [] }),
      may: async (device, project) => device !== 'guest' || project === 'p2',
      same: (device, viewer) => (viewer ?? 'a').startsWith(device ?? 'a'),
      works: async (machine) => {
        if (machine === 'unread') throw new Error('the database is closed')
        return machine !== 'stranger'
      },
      secret: secret as never,
      changed,
      log: (line) => log.push(line),
    })
  })
  afterEach(() => {
    apps.close()
    vi.useRealTimers()
  })

  /** An app whose tabs are those opened in it; `answers: false` — it takes the calls and says nothing. */
  function appOf(id: string, { device = id, presence = HERE, answers = true, live = true }: { device?: string; presence?: AppPresence; answers?: boolean; live?: boolean } = {}) {
    const said: AppDown[] = []
    const open = new Set<string>()
    const line = {
      send: (down: AppDown) => {
        said.push(down)
        if (down.kind === 'close') open.delete(down.name)
        if (down.kind !== 'call' || !answers) return
        const { name, arguments: args } = down.message.params as { name: string; arguments: { tab?: string } }
        if (name === 'tab_open') open.add(args.tab ?? 'main')
        if (name === 'tab_close') open.delete(args.tab ?? 'main')
        const text = name === 'tab_list' ? ['data', ...open].join('\n') : `${id} did ${name}`
        queueMicrotask(() => apps.take(id, device, { kind: 'answer', id: down.id, reply: toolReply(1, text), tabs: [...open], files: [] }))
      },
      close: vi.fn(),
    }
    const leave = apps.join(id, device, line, live)
    apps.take(id, device, { kind: 'presence', ...presence })
    return { said, leave, line, calls: () => said.filter((each) => each.kind === 'call') }
  }
  const placeOf = async (ask: AppAsk) => {
    const answer = await apps.call('m1', ask)
    return answer.at === 'machine' ? answer.why : answer.at
  }

  it.each([
    ['the person is at the chat', HERE, 'any', 'app'],
    ['another window is in front', { ...HERE, front: false }, 'any', 'elsewhere'],
    ['nobody has touched the computer', { ...HERE, idleMs: HERE_MS }, 'any', 'elsewhere'],
    ['another chat is open', { ...HERE, chats: [chatKey('p1', 'ABC-2')] }, 'any', 'elsewhere'],
    ['the chat of another project with the same key is open', { ...HERE, chats: [chatKey('p2', 'ABC-1')] }, 'any', 'elsewhere'],
    ['the agent wants the app, the person is elsewhere', { ...HERE, front: false, chats: [] }, 'app', 'app'],
    ['the agent wants the app, the computer is locked', { ...HERE, locked: true }, 'app', 'locked'],
    ['the computer is locked at the open chat', { ...HERE, locked: true }, 'any', 'locked'],
  ] as const)('opens a new tab by where the person is: %s', async (_, presence, want, place) => {
    appOf('a', { presence: { ...presence, chats: [...presence.chats] } })
    expect(await placeOf(askOf('tab_open', { url: 'http://localhost' }, { want }))).toBe(place)
  })

  describe('the app the person last wrote the chat from (BTN-2572)', () => {
    const AWAY: AppPresence = { locked: false, front: false, idleMs: 600_000, chats: [] }
    const wrote = (app: string | undefined, device = app, chat = 'ABC-1') => apps.wrote('p1', chat, app, device)
    const open = () => placeOf(askOf('tab_open', { url: 'http://a.test' }))

    it.each([
      ['the window is behind and the computer idle', AWAY, 'app'],
      ['the computer is locked', { ...AWAY, locked: true }, 'locked'],
    ] as const)('takes the tab while %s', async (_, presence, place) => {
      appOf('a', { presence: { ...presence, chats: [] } })
      wrote('a')
      expect(await open()).toBe(place)
    })

    it('is forgotten with a message from elsewhere, after which the person at the chat decides', async () => {
      appOf('a', { presence: AWAY })
      wrote('a')
      wrote(undefined)
      expect(await open()).toBe('elsewhere')
      apps.take('a', 'a', { kind: 'presence', ...HERE })
      expect(await open()).toBe('app')
    })

    it('is of one chat, of the device that signed in, and of a project its person may work in', async () => {
      appOf('a', { presence: AWAY })
      wrote('a', 'a', 'ABC-2')
      expect(await open()).toBe('elsewhere')
      wrote('a', 'thief')
      expect(await open()).toBe('elsewhere')
      appOf('c', { device: 'guest', presence: AWAY })
      wrote('c', 'guest')
      expect(await open()).toBe('elsewhere')
    })

    it('comes before the app the person was at last, until it is gone or locked', async () => {
      const first = appOf('a', { presence: AWAY })
      const second = appOf('b')
      wrote('a')
      await apps.call('m1', askOf('tab_open'))
      expect([first.calls().length, second.calls().length]).toEqual([1, 0])
      apps.take('a', 'a', { kind: 'presence', ...AWAY, locked: true })
      await apps.call('m1', askOf('tab_open', { tab: 'two' }))
      expect(second.calls()).toHaveLength(1)
      apps.take('a', 'a', { kind: 'presence', ...AWAY })
      first.leave()
      await apps.call('m1', askOf('tab_open', { tab: 'three' }))
      expect(second.calls()).toHaveLength(2)
    })

    it('is named in the log of a tab that did not go there', async () => {
      appOf('a', { presence: { ...AWAY, locked: true } })
      wrote('a')
      await open()
      expect(log.at(-1)).toMatch(/^tab: p1 ABC-1 main: not in the app: locked \(asked any; last message from it, /)
    })
  })

  it('says in the log why a new tab is not in the app, with what it knew of the person (BTN-2573)', async () => {
    await apps.call('m1', askOf('tab_open', { url: 'http://a.test' }))
    appOf('a', { presence: { locked: false, front: false, idleMs: 340_000, chats: [] } })
    await apps.call('m1', askOf('tab_open', { url: 'http://a.test', tab: 'two' }))
    expect(log.filter((line) => line.startsWith('tab: '))).toEqual([
      'tab: p1 ABC-1 main: not in the app: away (asked any; no app of this person is connected)',
      'tab: p1 ABC-1 two: not in the app: elsewhere (asked any; last message from no app, app window behind, 340 s without mouse or keyboard, chat not open, computer unlocked)',
    ])
  })

  it('writes the tab lines an app sends, only of its own sessions, and says when its tabs went with it', async () => {
    const app = appOf('a')
    await apps.call('m1', askOf('tab_open', { url: 'http://a.test' }))
    log.length = 0
    apps.take('a', 'a', { kind: 'log', line: 'tab: p1 ABC-1 main: closed by the person' })
    apps.take('a', 'a', { kind: 'log', line: 'tab: p1 ABC-9 main: closed by the person' })
    apps.take('a', 'a', { kind: 'log', line: 'browser: forged' })
    app.leave()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(log).toEqual(['tab: p1 ABC-1 main: closed by the person', 'tab: p1 ABC-1 main: closed: the desktop app is gone', 'browser: a desktop app is gone'])
  })

  it('has no place in an app before one is connected, or in one whose person may not work in the project', async () => {
    expect(await placeOf(askOf('tab_open', {}, { want: 'app' }))).toBe('away')
    appOf('a', { device: 'guest' })
    expect(await placeOf(askOf('tab_open', {}, { want: 'app' }))).toBe('away')
  })

  it('gives the app the call whole, with what its browser needs of the project', async () => {
    const { calls } = appOf('a')
    await apps.call('m1', askOf('tab_open', { url: 'http://localhost' }))
    expect(calls()).toMatchObject([{ machine: 'm1', scope: { project: 'p1', task: 'ABC-1' }, rules: { allowed: ['example.com'] }, askForeign: true, risky: ['Pay'], unattended: true }])
  })

  it('tells the app what the machine of the session is, with a call and with a moved tab', async () => {
    const { said } = appOf('a')
    const here = { hosts: ['bench', '192.0.2.20'], ports: [4747] }
    await apps.call('m1', askOf('tab_open', {}, { here }))
    void apps.move('m1', { app: 'a', scope: { project: 'p1', task: 'ABC-1' }, name: 'other', left: { url: '', cookies: [], storage: {} } as never, here })
    await vi.waitFor(() => expect(said.filter((each) => 'here' in each)).toMatchObject([{ kind: 'call', here }, { kind: 'move', here }]))
  })

  it('gives changed settings at once to an app with tabs of the project, one message a machine, and to no other', async () => {
    const { said } = appOf('a')
    await apps.call('m1', askOf('tab_open'))
    const other = appOf('b', { presence: { ...HERE, idleMs: 60_000 } })
    await apps.call('m1', askOf('tab_open', {}, { scope: { project: 'p1', task: null, chat: 'ABC-9' }, want: 'app' }))
    askForeign = false
    apps.rulesChanged()
    expect(said.filter((each) => each.kind === 'rules')).toMatchObject([{ machine: 'm1', project: 'p1', rules: { allowed: ['example.com'] }, askForeign: false }])
    expect(other.said.filter((each) => each.kind === 'rules')).toEqual([])
  })

  it('opens it where the person was last, and goes on with it there after they left', async () => {
    const first = appOf('a', { presence: { ...HERE, idleMs: 5_000 } })
    const second = appOf('b')
    expect(await apps.call('m1', askOf('tab_open'))).toMatchObject({ at: 'app', tabs: ['main'] })
    expect([first.calls().length, second.calls().length]).toEqual([0, 1])

    apps.take('b', 'b', { kind: 'presence', ...HERE, front: false, idleMs: HERE_MS * 5 })
    await apps.call('m1', askOf('tab_open', { tab: 'other' }))
    const { at, tabs } = await apps.call('m1', askOf('tab_act', {}, { want: 'known' }))
    expect([at, ...tabs.sort()]).toEqual(['app', 'main', 'other'])
    expect([first.calls().length, second.calls().length]).toEqual([1, 2])

    const list = await apps.call('m1', askOf('tab_list', {}, { want: 'known' }))
    expect(list.at === 'app' && textOfReply(list.reply).split('\n').sort()).toEqual(['data', 'main', 'other'])
  })

  it.each([
    ['of another task', 'm1', { project: 'p1', task: 'ABC-2' }],
    ['of another project', 'm1', { project: 'p2', task: 'ABC-1' }],
    ['of a chat', 'm1', { project: 'p1', task: null, chat: 'ABC-9' }],
    ['of the same task on another machine', 'm2', { project: 'p1', task: 'ABC-1' }],
  ])('gives no tab to a session %s', async (_, machine, scope) => {
    const { calls } = appOf('a')
    await apps.call('m1', askOf('tab_open'))
    expect(await apps.call(machine, askOf('tab_act', {}, { want: 'known', scope }))).toEqual({ at: 'machine', why: 'away', tabs: [] })
    expect(calls()).toHaveLength(1)
  })

  it('says that a call is lost when its app does not come back, and never repeats it', async () => {
    const lost = appOf('a', { answers: false })
    const call = apps.call('m1', askOf('tab_act', {}, { want: 'app' }))
    await vi.advanceTimersByTimeAsync(0)
    lost.leave()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await call).toEqual({ at: 'lost', tabs: [] })

    const back = appOf('a')
    expect(back.said).toEqual([{ kind: 'hello', fresh: true, keeps: true, logs: true }])
    expect(await placeOf(askOf('tab_act', {}, { want: 'known' }))).toBe('away')
  })

  it('goes on with a call when only the line of its app broke for a moment', async () => {
    const before = appOf('a', { answers: false })
    const call = apps.call('m1', askOf('tab_open'))
    await vi.advanceTimersByTimeAsync(0)
    const { id } = before.calls()[0] as Extract<AppDown, { kind: 'call' }>
    before.leave()
    await vi.advanceTimersByTimeAsync(5_000)
    const after = appOf('a')
    // The end of the first line comes late, after the second is up.
    before.leave()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(after.said).toEqual([{ kind: 'hello', fresh: false, keeps: true, logs: true }])
    apps.take('a', 'a', { kind: 'answer', id, reply: toolReply(1, 'opened'), tabs: ['main'], files: [] })
    expect(await call).toMatchObject({ at: 'app', tabs: ['main'] })
  })

  it('gives the app the person pressed in the tab of the machine, with its sign-in', async () => {
    const { said } = appOf('a')
    appOf('b')
    const move = { app: 'a', scope: { project: 'p1', task: 'ABC-1' }, name: 'main', left: { url: 'http://localhost/', cookies: [], storage: { token: 'x' } } }
    const answer = apps.move('m1', move)
    await vi.advanceTimersByTimeAsync(0)
    const down = said.at(-1) as Extract<AppDown, { kind: 'move' }>
    expect(down).toMatchObject({ kind: 'move', machine: 'm1', name: 'main', left: move.left, risky: ['Pay'] })
    apps.take('a', 'a', { kind: 'answer', id: down.id, reply: {}, tabs: ['main'], files: [] })
    expect(await answer).toMatchObject({ at: 'app', tabs: ['main'] })
    expect([apps.holds('m1', { project: 'p1', task: 'ABC-1' }, 'main'), apps.holds('m2', { project: 'p1', task: 'ABC-1' }, 'main')]).toEqual([true, false])
    expect([apps.serves('a', 'a', 'm1', 'p1'), apps.serves('a', 'a', 'm2', 'p1'), apps.serves('a', 'thief', 'm1', 'p1'), apps.serves('b', 'b', 'm1', 'p1')]).toEqual([true, false, false, false])
    appOf('c', { device: 'guest' })
    expect(await apps.move('m1', { ...move, app: 'c' })).toMatchObject({ at: 'machine', why: 'away' })
  })

  describe('the tabs the person opened (BTN-2473)', () => {
    const SCOPE = { project: 'p1', task: 'ABC-1' }
    const CALLER = { project: 'p1', task: 'ABC-1' }

    it('says to the app that it opens one for the person', async () => {
      const { said } = appOf('a')
      void apps.move('m1', { app: 'a', scope: SCOPE, name: 'tab', left: { url: '', cookies: [], storage: {} }, lasts: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(said.at(-1)).toMatchObject({ kind: 'move', name: 'tab', lasts: true })
    })

    it('takes those the app kept over a start of the hub, for the chat they are of alone', async () => {
      const { said, calls } = appOf('a')
      apps.take('a', 'a', { kind: 'tabs', tabs: [{ machine: 'm1', scope: SCOPE, names: ['tab', 'popup-1'] }] })
      await vi.advanceTimersByTimeAsync(0)
      expect(apps.names('m1', CALLER)).toEqual(['tab', 'popup-1'])
      expect(said.at(-1)).toMatchObject({ kind: 'rules', machine: 'm1', project: 'p1', risky: ['Pay'] })
      expect(await placeOf(askOf('tab_look', { tab: 'tab' }, { want: 'known' }))).toBe('app')
      expect(await placeOf(askOf('tab_look', { tab: 'tab' }, { want: 'known', scope: { project: 'p1', task: 'ABC-2' } }))).toBe('away')
      expect(calls()).toHaveLength(1)
    })

    it('takes none of a machine or a project that is not for the app', async () => {
      const { said } = appOf('a')
      appOf('c', { device: 'guest' })
      apps.take('a', 'a', { kind: 'tabs', tabs: [{ machine: 'stranger', scope: SCOPE, names: ['tab'] }] })
      apps.take('c', 'guest', { kind: 'tabs', tabs: [{ machine: 'm1', scope: SCOPE, names: ['tab'] }] })
      await vi.advanceTimersByTimeAsync(0)
      expect([apps.names('stranger', CALLER), apps.names('m1', CALLER)]).toEqual([[], []])
      expect(apps.serves('a', 'a', 'stranger', 'p1')).toBe(false)
      expect(said.map(({ kind }) => kind)).toEqual(['hello'])
    })

    it('leaves a name that another app has by now to that one', async () => {
      appOf('b')
      await apps.call('m1', askOf('tab_open', { tab: 'tab' }))
      appOf('a')
      apps.take('a', 'a', { kind: 'tabs', tabs: [{ machine: 'm1', scope: SCOPE, names: ['tab', 'tab-2'] }] })
      await vi.advanceTimersByTimeAsync(0)
      expect([apps.holdsBeside('a', 'm1', { ...CALLER, name: 'tab' }), apps.holdsBeside('a', 'm1', { ...CALLER, name: 'tab-2' })]).toEqual([true, false])
    })
  })

  describe('a hub that fails or stops (BTN-2853)', () => {
    const SCOPE = { project: 'p1', task: 'ABC-1' }

    it('logs the tabs it could not take, instead of an unhandled rejection', async () => {
      appOf('a')
      apps.take('a', 'a', { kind: 'tabs', tabs: [{ machine: 'unread', scope: SCOPE, names: ['tab'] }] })
      await vi.advanceTimersByTimeAsync(0)
      expect(log.at(-1)).toBe('browser: the tabs of a desktop app were not taken: the database is closed')
    })

    it('lets no app in once closed: its line ends unanswered, and it comes again later', () => {
      apps.close()
      const { said, line } = appOf('a')
      expect(line.close).toHaveBeenCalled()
      expect(said).toEqual([])
      expect(apps.take('a', 'a', { kind: 'tabs', tabs: [] })).toBe(false)
    })
  })

  describe('a tab of the app the person closed from the page (BTN-2566)', () => {
    const TAB = { project: 'p1', task: 'ABC-1', name: 'main' }
    const look = askOf('tab_look', {}, { want: 'known' })

    it('is free at once, and the next call still reaches that app, which says who closed it', async () => {
      const { calls } = appOf('a')
      await apps.call('m1', askOf('tab_open'))
      expect(apps.closeFor('m1', TAB)).toBe(true)
      expect([apps.holds('m1', TAB, 'main'), apps.names('m1', TAB), apps.closeFor('m1', TAB)]).toEqual([false, [], false])
      expect(await placeOf(look)).toBe('app')
      expect(calls()).toHaveLength(2)
      // Heard once: after it the machine's browser answers for the name.
      expect(await placeOf(look)).toBe('away')
    })

    it('does not bind a new tab to that app, nor one the person opens on the machine', async () => {
      appOf('a', { presence: { ...HERE, front: false } })
      await apps.call('m1', askOf('tab_open', {}, { want: 'app' }))
      apps.closeFor('m1', TAB)
      expect(await placeOf(askOf('tab_open'))).toBe('elsewhere')
      await apps.call('m1', askOf('tab_open', {}, { want: 'app' }))
      apps.closeFor('m1', TAB)
      apps.reopened('m1', TAB)
      expect(await placeOf(look)).toBe('away')
    })
  })

  describe('a tab of the app watched elsewhere (BTN-2435)', () => {
    const TAB = { project: 'p1', task: 'ABC-1', name: 'main' }
    const sinkOf = () => {
      const over: unknown[] = []
      return { over, sink: { frame: async () => {}, files: () => {}, page: () => {}, place: () => {}, ended: (why: unknown) => void over.push(why) } }
    }
    /** Watches the tab as its app shows it: the app opens the channel, then answers. */
    async function watched(said: AppDown[], sink: TabSink) {
      const opening = apps.tabFor('m1', TAB, 'a-phone')!.open(sink, { picture: false, mirror: true })
      await vi.advanceTimersByTimeAsync(0)
      const down = said.at(-1) as Extract<AppDown, { kind: 'watch' }>
      const { door, machine } = apps.live('a', 'a')!
      const lines: unknown[] = []
      door.stream(down.channel, machine, { authorization: 'x', send: (line) => void lines.push(line), close: () => void lines.push('closed') })
      apps.take('a', 'a', { kind: 'answer', id: down.id, reply: {}, tabs: ['main'], files: [] })
      return { down, lines, channel: await opening }
    }

    it('asks the app for it and gives what the person does there', async () => {
      const { said } = appOf('a')
      await apps.call('m1', askOf('tab_open'))
      const { down, lines, channel } = await watched(said, sinkOf().sink)
      expect(down).toMatchObject({ kind: 'watch', machine: 'm1', scope: { project: 'p1', task: 'ABC-1' }, name: 'main', cast: { picture: false, mirror: true }, risky: ['Pay'] })
      channel.input([{ kind: 'text', text: 'x' }])
      channel.close()
      expect(lines).toEqual([{ kind: 'input', input: [{ kind: 'text', text: 'x' }] }, 'closed'])
      expect(apps.holds('m1', TAB, 'main')).toBe(true)
    })

    it('is for the person of the app alone, and not from an app that cannot show it', async () => {
      appOf('a')
      await apps.call('m1', askOf('tab_open'))
      expect(apps.tabFor('m1', TAB, 'a-phone')?.app).toBe('a')
      expect(apps.tabFor('m1', TAB, 'colleague')).toBeUndefined()
      expect(apps.tabFor('m1', { ...TAB, name: 'other' }, 'a-phone')).toBeUndefined()
      expect(apps.live('a', 'thief')).toBeUndefined()
      // The app is updated or put back: what it can do is told anew.
      appOf('a', { live: false })
      expect(apps.tabFor('m1', TAB, 'a-phone')).toBeUndefined()
    })

    it('ends when the app is gone, and is not asked of an app whose line is broken', async () => {
      const { said, leave } = appOf('a')
      await apps.call('m1', askOf('tab_open'))
      const { over, sink } = sinkOf()
      await watched(said, sink)
      leave()
      await expect(apps.tabFor('m1', TAB, 'a-phone')!.open(sink)).rejects.toMatchObject({ notice: { code: 'browser.channelLost' } })
      expect(over).toEqual([])
      await vi.advanceTimersByTimeAsync(20_000)
      expect(over).toMatchObject([{ code: 'browser.channelLost' }])
      expect(apps.tabFor('m1', TAB, 'a-phone')).toBeUndefined()
    })
  })

  it('takes nothing for an app from another device', () => {
    appOf('a')
    expect(apps.take('a', 'thief', { kind: 'presence', ...HERE })).toBe(false)
    expect(apps.take('b', 'a', { kind: 'presence', ...HERE })).toBe(false)
  })

  it('shows the cards of the sessions whose tabs it has, and carries the answer', async () => {
    const { said, leave } = appOf('a')
    await apps.call('m1', askOf('tab_open'))
    const card = { id: 'c1', project: 'p1', task: 'ABC-1', chat: null } as ConsentCard
    apps.take('a', 'a', { kind: 'cards', cards: [card, { ...card, id: 'c2', task: 'ABC-7' }] })
    expect(apps.cards()).toEqual([['a', [card]]])
    apps.answer('a', 'c1', 'once')
    expect(said.at(-1)).toEqual({ kind: 'consent', id: 'c1', answer: 'once' })
    leave()
    changed.mockClear()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(apps.cards()).toEqual([])
    expect(changed).toHaveBeenCalled()
  })

  it('gives a secret only for a session that has called it', async () => {
    const { said } = appOf('a')
    const ask: Extract<AppUp, { kind: 'secret' }> = { kind: 'secret', id: 's1', machine: 'm1', project: 'p1', task: 'ABC-1', chat: null, name: 'password', origin: 'https://example.com' }
    apps.take('a', 'a', ask)
    await vi.advanceTimersByTimeAsync(0)
    expect(said.at(-1)).toEqual({ kind: 'secret', id: 's1', answer: { kind: 'missing' } })
    expect(secret).not.toHaveBeenCalled()
    await apps.call('m1', askOf('tab_open'))
    apps.take('a', 'a', { ...ask, id: 's2' })
    await vi.advanceTimersByTimeAsync(0)
    expect(said.at(-1)).toEqual({ kind: 'secret', id: 's2', answer: { kind: 'value', value: 'hunter2' } })
  })
})
