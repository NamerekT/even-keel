import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../account/model.js'
import type { EventEntry } from '../event-log/model.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { DEFAULT_NOTIFY, type NotifyChannel, type NotifySettings } from './model.js'
import { GLUE_MS, Notifier, type HeldEvent } from './notifier.js'
import type { ClassifyInput } from './classify.js'
import type { ClosedMessage, PushedRecord } from './closing.js'
import { ACTION_TTL_MS, NotifyActions } from './actions.js'
import type { NotifyMessage } from './texts.js'

const channel = (id: string, events: NotifyChannel['events'], kind = 'test'): NotifyChannel => ({ id, kind, name: id, address: '', events })
const chainHeld = (project = 'p1'): Notice => notice('eventLog.chainHeld', { project })
const entry = (note: Notice): EventEntry => ({ id: '1', at: '2026-12-08T10:00:00.000Z', level: 'error', notice: note, place: null })

type Sessions = ClassifyInput['sessions']

interface Options {
  off?: string[]
  failing?: boolean
  sessions?: Sessions
  account?: AccountView
  pushed?: PushedRecord[]
}

function setup(settings: Partial<NotifySettings>, options: Options = {}) {
  let now = new Date('2026-12-08T10:00:00Z')
  const sent: { channel: string; message: NotifyMessage }[] = []
  const closed: { channel: string; closed: ClosedMessage }[] = []
  const held: HeldEvent[][] = []
  const kept: PushedRecord[][] = []
  const state = { sessions: options.sessions ?? [], account: options.account ?? ({ active: '', accounts: [] } as unknown as AccountView) }
  const input = () => ({ sessions: state.sessions, fixes: {}, account: state.account })
  const actions = new NotifyActions([], {
    input,
    answer: async () => {},
    switchTo: async (key) => void (state.account = { ...state.account, active: key }),
    event: () => {},
    save: () => {},
    now: () => now,
  })
  const send = async (target: NotifyChannel, _secret: unknown, message: NotifyMessage) => {
    if (options.failing) throw fail('notify.sendFailed', { channel: target.name })
    sent.push({ channel: target.id, message })
  }
  const kinds = {
    test: { send },
    phone: { send, close: async (target: NotifyChannel, _secret: unknown, message: ClosedMessage) => void closed.push({ channel: target.id, closed: message }) },
  }
  const notifier = new Notifier([], {
    settings: () => ({ ...DEFAULT_NOTIFY, ...settings }),
    language: () => 'en',
    label: (project) => project.toUpperCase(),
    projectOn: (project) => !(options.off ?? []).includes(project),
    input,
    actions,
    secret: () => undefined,
    hold: (list) => held.push(list),
    pushed: options.pushed ?? [],
    keep: (list) => kept.push(list),
    changed: () => {},
    log: () => {},
    kinds,
    now: () => now,
  })
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { notifier, actions, sent, closed, held, kept, state, flush, at: (iso: string) => (now = new Date(iso)) }
}

const asking = (task: string, ask: string | null): Sessions[number] => ({ task, sessionId: `s-${task}`, asking: ask !== null, ask: ask === null ? null : ({ id: ask, questions: [{ question: 'Left or right?', multiSelect: false, options: [] }] } as never) })

describe('Notifier', () => {
  it('sends an event to the channels whose column has it, in the preview asked', async () => {
    const { notifier, sent, flush } = setup({ channels: [channel('c1', ['chainHeld']), channel('c2', ['red'])] })
    notifier.entry(entry(chainHeld()))
    await flush()
    expect(sent).toEqual([
      {
        channel: 'c1',
        message: {
          title: 'P1',
          body: 'The chain stopped',
          path: '/p/p1',
          action: null,
          urgent: true,
          source: { event: 'chainHeld', project: { id: 'p1', name: 'P1' }, task: null, chat: null },
          stamp: { key: 'chainHeld|p1|p1', at: '2026-12-08T10:00:00.000Z' },
        },
      },
    ])
    expect(notifier.view().health.c1?.state).toBe('ok')
  })

  it('sends nothing of a project turned off, and the same event again only after the glue time', async () => {
    const { notifier, sent, flush, at } = setup({ channels: [channel('c1', ['chainHeld'])] }, { off: ['p2'] })
    notifier.entry(entry(chainHeld('p2')))
    notifier.entry(entry(chainHeld()))
    notifier.entry(entry(chainHeld()))
    at(new Date(Date.parse('2026-12-08T10:00:00Z') + GLUE_MS).toISOString())
    notifier.entry(entry(chainHeld()))
    await flush()
    expect(sent).toHaveLength(2)
  })

  it('holds events over the quiet hours and sends them in one digest at their end; "You are needed" comes at once if asked', async () => {
    const quiet = { on: true, from: '22:00', to: '07:00', zone: 'UTC', urgent: false }
    const { notifier, sent, held, flush, at } = setup({ channels: [channel('c1', ['chainHeld', 'update'])], quiet, preview: 'event' })
    at('2026-12-08T23:00:00Z')
    notifier.entry(entry(chainHeld()))
    notifier.entry(entry(notice('eventLog.update', { version: '0.6.0' })))
    notifier.tick()
    await flush()
    expect(sent).toEqual([])
    expect(held.at(-1)).toHaveLength(2)
    at('2026-12-09T07:01:00Z')
    notifier.tick()
    await flush()
    expect(sent.map((each) => each.message.title)).toEqual(['While it was quiet: 2 events'])
    expect(sent[0]!.message.body).toBe('P1: The chain stopped\nEven Keel: A new version of Even Keel')
    expect(sent[0]!.message.source.event).toBe('digest')

    const urgent = setup({ channels: [channel('c1', ['chainHeld'])], quiet: { ...quiet, urgent: true } })
    urgent.at('2026-12-08T23:00:00Z')
    urgent.notifier.entry(entry(chainHeld()))
    await urgent.flush()
    expect(urgent.sent).toHaveLength(1)
  })

  it('lights a failing lamp with the reason, and a test message throws it', async () => {
    const { notifier, flush } = setup({ channels: [channel('c1', ['chainHeld']), channel('c2', ['chainHeld'], 'pager')] }, { failing: true })
    notifier.entry(entry(chainHeld()))
    await flush()
    expect(notifier.view().health.c1).toMatchObject({ state: 'failing', error: { code: 'notify.sendFailed' } })
    expect(notifier.view().health.c2).toMatchObject({ state: 'failing', error: { code: 'notify.unknownKind' } })
    await expect(notifier.test('c1')).rejects.toThrow()
    await expect(notifier.test('gone')).rejects.toThrow()
  })

  it('lights a lamp a channel reports itself, as a bot whose poll fails', () => {
    const { notifier } = setup({ channels: [channel('c1', ['chainHeld'])] })
    notifier.mark('c1', fail('notify.telegramFailed', { reason: 'Unauthorized' }))
    expect(notifier.view().health.c1).toMatchObject({ state: 'failing', error: { code: 'notify.telegramFailed' } })
    notifier.mark('c1', null)
    expect(notifier.view().health.c1).toMatchObject({ state: 'ok', error: null })
  })

  it('hides everything but that Even Keel waits when nothing may show', async () => {
    const { notifier, sent, flush } = setup({ channels: [channel('c1', ['chainHeld'])], preview: 'none' })
    notifier.entry(entry(chainHeld()))
    await flush()
    expect(sent[0]!.message).toMatchObject({ title: 'Even Keel', body: 'Even Keel waits for you' })
  })
})

describe('Notifier: a closed event', () => {
  const ask = (task = 'SHOP-1'): EventEntry => ({ id: '2', at: '2026-12-08T09:44:00.000Z', level: 'warning', notice: notice('eventLog.ask', { task }), place: { view: 'ask', project: 'p1', task } })
  const chatAsk: EventEntry = { id: '3', at: '2026-12-08T09:50:00.000Z', level: 'warning', notice: notice('eventLog.chatAsk', { project: 'p1', chat: 'chat-1', name: 'Release' }), place: { view: 'chat', project: 'p1', chat: 'chat-1' } }

  it('replaces a question once it is answered, once, on the channels that can, and forgets it', async () => {
    const { notifier, closed, kept, state, flush } = setup({ channels: [channel('c1', ['ask'], 'phone'), channel('c2', ['ask'])] }, { sessions: [asking('SHOP-1', 'q1')] })
    notifier.entry(ask())
    await flush()
    expect(kept.at(-1)).toEqual([{ channel: 'c1', key: 'ask|p1|SHOP-1|q1', title: 'P1 · SHOP-1', path: '/p/p1#SHOP-1', at: '2026-12-08T10:00:00.000Z', ask: { subject: 'SHOP-1', ask: 'q1' }, action: null }])
    notifier.review()
    expect(closed).toEqual([])
    state.sessions = [asking('SHOP-1', null)]
    notifier.review()
    notifier.review()
    await flush()
    expect(closed).toEqual([{ channel: 'c1', closed: { key: 'ask|p1|SHOP-1|q1', title: 'P1 · SHOP-1', body: 'Answered', path: '/p/p1#SHOP-1' } }])
    expect(kept.at(-1)).toEqual([])
  })

  it("says a task's session ended when it left the state without an answer", async () => {
    const { notifier, closed, state, flush } = setup({ channels: [channel('c1', ['ask'], 'phone')] }, { sessions: [asking('SHOP-1', 'q1')] })
    notifier.entry(ask())
    await flush()
    notifier.review()
    state.sessions = []
    notifier.review()
    await flush()
    expect(closed.map((each) => each.closed.body)).toEqual(['Session ended'])
  })

  it("tells of a project chat's question, which has no action, why it closed: archived, continued, or its session ended", async () => {
    const release = { id: 'chat-1', project: 'p1', name: 'Release' }
    const closingOf = async (chats: { id: string; project: string; name: string | null; previous?: string }[]) => {
      const { notifier, closed, state, flush } = setup({ channels: [channel('c1', ['ask'], 'phone')] }, { sessions: [asking('chat-1', 'q5')] })
      notifier.entry(chatAsk)
      await flush()
      notifier.review([release])
      state.sessions = []
      notifier.review(chats)
      await flush()
      return closed
    }
    expect(await closingOf([])).toEqual([{ channel: 'c1', closed: { key: 'ask|p1|chat-1|q5', title: 'P1 · Release', body: 'Chat archived', path: '/p/p1#chat-1' } }])
    expect((await closingOf([{ id: 'chat-2', project: 'p1', name: null, previous: 'chat-1' }])).map((each) => each.closed.body)).toEqual(['Continued in a new chat'])
    expect((await closingOf([release])).map((each) => each.closed.body)).toEqual(['Session ended'])
  })

  it('leaves a question still open after the hub restarts, before its session is in the state again', async () => {
    const pushed: PushedRecord[] = [{ channel: 'c1', key: 'ask|p1|SHOP-1|q1', title: 'P1 · SHOP-1', path: '/p/p1#SHOP-1', at: '2026-12-08T09:44:00.000Z', ask: { subject: 'SHOP-1', ask: 'q1' }, action: null }]
    const { notifier, closed, state, flush } = setup({ channels: [channel('c1', ['ask'], 'phone')] }, { pushed })
    notifier.review()
    state.sessions = [asking('SHOP-1', 'q1')]
    notifier.review()
    await flush()
    expect(closed).toEqual([])
    state.sessions = [asking('SHOP-1', 'q2')]
    notifier.review()
    await flush()
    expect(closed.map((each) => each.closed.body)).toEqual(['Answered'])
  })

  it('forgets a record a day old or of a channel removed, without a replacement', async () => {
    const pushed: PushedRecord[] = [
      { channel: 'c1', key: 'ask|p1|SHOP-1|q1', title: 'T', path: '/', at: '2026-12-07T09:00:00.000Z', ask: { subject: 'SHOP-1', ask: 'q1' }, action: null },
      { channel: 'gone', key: 'ask|p1|SHOP-2|q1', title: 'T', path: '/', at: '2026-12-08T09:00:00.000Z', ask: { subject: 'SHOP-2', ask: 'q1' }, action: null },
    ]
    const { notifier, closed, kept, state, flush } = setup({ channels: [channel('c1', ['ask'], 'phone')] }, { pushed, sessions: [asking('SHOP-1', 'q1'), asking('SHOP-2', 'q1')] })
    notifier.review()
    state.sessions = []
    notifier.review()
    await flush()
    expect(closed).toEqual([])
    expect(kept.at(-1)).toEqual([])
  })
})

describe('Notifier: a closed switch', () => {
  const limit: EventEntry = { id: '4', at: '2026-12-08T10:00:00.000Z', level: 'warning', notice: notice('eventLog.limit', { project: 'p1' }), place: { view: 'project', project: 'p1' } }
  const week = (used: number) => ({ fiveHour: null, sevenDay: { usedPercentage: used, resetsAt: '2026-12-10T00:00:00.000Z' } })
  const account = (key: string, used: number, fields: Partial<AccountEntry> = {}): AccountEntry =>
    ({ key, agent: 'claude', name: null, status: { loggedIn: true, email: `${key}@example.com` }, limits: week(used), global: false, needsLogin: false, ...fields }) as AccountEntry
  const spent = (active = 'one'): AccountView => ({ active, accounts: [account('one', 100), account('two', 10), account('three', 10, { name: 'Work' })] }) as unknown as AccountView

  async function offered() {
    const test = setup({ channels: [channel('c1', ['limitSwitch'], 'phone')] }, { account: spent() })
    test.notifier.entry(limit)
    await test.flush()
    const id = test.sent[0]!.message.action!.id
    test.notifier.review()
    await test.flush()
    expect(test.closed).toEqual([])
    return { ...test, id }
  }

  it('says "Switched to" the account once the switch is pressed in the notification', async () => {
    const { notifier, actions, closed, flush, id } = await offered()
    expect(await actions.perform(id, 'switch', 'Phone')).toBe('done')
    notifier.review()
    await flush()
    expect(closed).toEqual([{ channel: 'c1', closed: { key: 'limitSwitch|p1|p1', title: 'P1', body: 'Switched to two@example.com', path: '/accounts' } }])
  })

  it('withdraws the switch once the account is switched another way, and names the one switched to', async () => {
    const { notifier, actions, closed, state, flush, id } = await offered()
    state.account = spent('three')
    notifier.review()
    await flush()
    expect(closed.map((each) => each.closed.body)).toEqual(['Switched to Work'])
    expect(actions.issued(id)).toBeUndefined()
    expect(await actions.perform(id, 'switch', 'Phone')).toBe('unknown')
  })

  it('withdraws the switch once the spent limit resets, and says so', async () => {
    const { notifier, actions, closed, state, flush, id } = await offered()
    state.account = { ...spent(), accounts: [account('one', 0), account('two', 10)] } as AccountView
    notifier.review()
    await flush()
    expect(closed.map((each) => each.closed.body)).toEqual(['Limit reset'])
    expect(actions.issued(id)).toBeUndefined()
  })

  it('says "No longer current" once the switch is a day old, instead of dropping it', async () => {
    const { notifier, closed, kept, flush, at } = await offered()
    at(new Date(Date.parse('2026-12-08T10:00:00Z') + ACTION_TTL_MS + 1).toISOString())
    notifier.review()
    await flush()
    expect(closed.map((each) => each.closed.body)).toEqual(['No longer current'])
    expect(kept.at(-1)).toEqual([])
  })
})
