import { describe, expect, it } from 'vitest'
import type { AccountView } from '../account/model.js'
import type { EventEntry } from '../event-log/model.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { DEFAULT_NOTIFY, type NotifyChannel, type NotifySettings } from './model.js'
import { GLUE_MS, Notifier, type HeldEvent } from './notifier.js'
import type { NotifyMessage } from './texts.js'

const channel = (id: string, events: NotifyChannel['events'], kind = 'test'): NotifyChannel => ({ id, kind, name: id, address: '', events })
const chainHeld = (project = 'p1'): Notice => notice('eventLog.chainHeld', { project })
const entry = (note: Notice): EventEntry => ({ id: '1', at: '2026-12-08T10:00:00.000Z', level: 'error', notice: note, place: null })

function setup(settings: Partial<NotifySettings>, options: { off?: string[]; failing?: boolean } = {}) {
  let now = new Date('2026-12-08T10:00:00Z')
  const sent: { channel: string; message: NotifyMessage }[] = []
  const held: HeldEvent[][] = []
  const kinds = {
    test: {
      send: async (target: NotifyChannel, _secret: unknown, message: NotifyMessage) => {
        if (options.failing) throw fail('notify.sendFailed', { channel: target.name })
        sent.push({ channel: target.id, message })
      },
    },
  }
  const notifier = new Notifier([], {
    settings: () => ({ ...DEFAULT_NOTIFY, ...settings }),
    language: () => 'en',
    label: (project) => project.toUpperCase(),
    projectOn: (project) => !(options.off ?? []).includes(project),
    input: () => ({ sessions: [], fixes: {}, account: { accounts: [] } as unknown as AccountView }),
    actions: { issue: () => ({ id: 'a1', choices: [], text: false }) },
    secret: () => undefined,
    hold: (list) => held.push(list),
    changed: () => {},
    log: () => {},
    kinds,
    now: () => now,
  })
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { notifier, sent, held, flush, at: (iso: string) => (now = new Date(iso)) }
}

describe('Notifier', () => {
  it('sends an event to the channels whose column has it, in the preview asked', async () => {
    const { notifier, sent, flush } = setup({ channels: [channel('c1', ['chainHeld']), channel('c2', ['red'])] })
    notifier.entry(entry(chainHeld()))
    await flush()
    expect(sent).toEqual([{ channel: 'c1', message: { title: 'P1', body: 'The chain stopped', path: '/p/p1', action: null, urgent: true, source: { event: 'chainHeld', project: { id: 'p1', name: 'P1' }, task: null, chat: null } } }])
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
