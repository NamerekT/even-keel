import { beforeEach, describe, expect, it } from 'vitest'
import type { ConsentCard } from '../browser/consents.js'
import { BrowserConsents, type BrowserConsentsDeps } from './consents.js'

const card = (id: string, over: Partial<ConsentCard> = {}): ConsentCard => ({
  id,
  project: 'p1',
  task: 'ABC-1',
  chat: null,
  tab: 'main',
  site: 'example.com',
  kind: 'open',
  address: 'https://example.com/',
  since: '2026-12-22T09:00:00.000Z',
  ...over,
})

describe('BrowserConsents', () => {
  let calls: unknown[][]
  let machines: Array<[string, ConsentCard[]]>
  let refused: Error | undefined
  let consents: BrowserConsents

  beforeEach(() => {
    calls = []
    machines = [['hub', [card('c1')]], ['away', [card('c2', { since: '2026-12-22T08:00:00.000Z' })]]]
    refused = undefined
    const deps: BrowserConsentsDeps = {
      machines: () => machines,
      answer: async (machine, id, answer) => {
        if (refused !== undefined) throw refused
        calls.push(['answer', machine, id, answer])
      },
      allowSite: (project, site) => void calls.push(['allow', project, site]),
      bindSecret: async (project, name, origin) => {
        if (name === 'gone') throw new Error('no such secret')
        calls.push(['bind', project, name, origin])
      },
      chatName: (chat) => (chat === 'chat-1b425b210792' ? 'Photos' : null),
      event: (draft) => void calls.push(['event', draft]),
    }
    consents = new BrowserConsents(deps)
  })

  it('shows the cards of every machine, the oldest first', () => {
    expect(consents.cards().map(({ id }) => id)).toEqual(['c2', 'c1'])
  })

  it('takes the answer to the machine that waits, and writes the decision into the event log', async () => {
    await consents.answer('c2', 'once')
    expect(calls).toEqual([
      ['answer', 'away', 'c2', 'once'],
      ['event', {
        level: 'info',
        notice: { code: 'eventLog.consentAnswered', params: { task: 'ABC-1', kind: 'open', site: 'example.com', answer: 'once' } },
        place: { view: 'ask', project: 'p1', task: 'ABC-1' },
      }],
    ])
  })

  it('allows the site to the project before the session goes on', async () => {
    await consents.answer('c1', 'project')
    expect(calls.map(([name]) => name)).toEqual(['allow', 'answer', 'event'])
    expect(calls[0]).toEqual(['allow', 'p1', 'example.com'])
  })

  describe('a kept secret (BTN-2210)', () => {
    const secret = (name: string) => card('c3', { kind: 'secret', secret: name, site: 'example.com:8443', origin: 'https://example.com:8443' })

    it('is bound to the address before the machine asks for its value again', async () => {
      machines = [['away', [secret('shop')]]]
      await consents.answer('c3', 'project')
      expect(calls).toEqual([
        ['bind', 'p1', 'shop', 'https://example.com:8443'],
        ['answer', 'away', 'c3', 'project'],
        ['event', {
          level: 'info',
          notice: { code: 'eventLog.consentAnswered', params: { task: 'ABC-1', kind: 'secret', site: 'https://example.com:8443', secret: 'shop', answer: 'project' } },
          place: { view: 'ask', project: 'p1', task: 'ABC-1' },
        }],
      ])
    })

    it('is bound by no refusal, nor allowed for one time', async () => {
      machines = [['away', [secret('shop')]]]
      await expect(consents.answer('c3', 'once')).rejects.toThrow()
      expect(calls).toEqual([])
      await consents.answer('c3', 'deny')
      expect(calls.map(([name]) => name)).toEqual(['answer', 'event'])
    })

    it('that is gone by now leaves the card waiting', async () => {
      machines = [['away', [secret('gone')]]]
      await expect(consents.answer('c3', 'project')).rejects.toThrow('no such secret')
      expect(calls).toEqual([])
    })
  })

  it('never turns a yes to a press or a send into a site of the project', async () => {
    machines = [['hub', [card('c3', { kind: 'press', label: 'Pay' }), card('c4', { kind: 'send', method: 'POST' })]]]
    await expect(consents.answer('c3', 'project')).rejects.toThrow()
    await expect(consents.answer('c4', 'project')).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it("names the chat and the button of a chat's press", async () => {
    machines = [['hub', [card('c3', { kind: 'press', label: 'Pay', task: null, chat: 'chat-1b425b210792' })]]]
    await consents.answer('c3', 'deny')
    expect(calls.at(-1)).toEqual(['event', {
      level: 'info',
      notice: { code: 'eventLog.consentAnswered', params: { project: 'p1', chat: 'chat-1b425b210792', chatName: 'Photos', kind: 'press', site: 'example.com', label: 'Pay', answer: 'deny' } },
      place: { view: 'chat', project: 'p1', chat: 'chat-1b425b210792' },
    }])
  })

  it('says a card nobody waits on is gone, and logs no decision the machine did not take', async () => {
    await expect(consents.answer('c9', 'once')).rejects.toMatchObject({ notice: { code: 'browser.consentGone' } })
    refused = new Error('offline')
    await expect(consents.answer('c1', 'once')).rejects.toThrow('offline')
    expect(calls).toEqual([])
  })
})
