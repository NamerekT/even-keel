import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asks } from '../browser/asks.js'
import type { ConsentCard } from '../browser/consents.js'
import type { SiteRules } from '../browser/sites.js'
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
  let rules: SiteRules
  let asks: Asks
  let consents: BrowserConsents

  beforeEach(() => {
    calls = []
    machines = [['hub', [card('c1')]], ['away', [card('c2', { since: '2026-12-22T08:00:00.000Z' })]]]
    refused = undefined
    rules = { own: [], allowed: [] }
    asks = { open: true, press: true, send: true, file: true }
    const deps: BrowserConsentsDeps = {
      machines: () => machines,
      answer: async (machine, id, answer) => {
        if (refused !== undefined) throw refused
        calls.push(['answer', machine, id, answer])
      },
      allowSite: (project, site) => {
        calls.push(['allow', project, site])
        rules = { ...rules, allowed: [...rules.allowed, site] }
        consents.settle()
      },
      // As the service does it: the settings that change close the cards in the same breath.
      ownSite: (project, site, on) => {
        if (rules.own.includes(site) === on) return false
        calls.push([on ? 'own' : 'not own', project, site])
        rules = { ...rules, own: on ? [...rules.own, site] : rules.own.filter((each) => each !== site) }
        consents.settle()
        return true
      },
      rulesOf: () => ({ rules, asks }),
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
    machines = [['hub', [card('c1')]]]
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

  describe('"On this site" (BTN-2448)', () => {
    const answers = () => calls.filter(([name]) => name === 'answer').map(([, machine, id, said]) => `${String(machine)} ${String(id)} ${String(said)}`)

    it.each(['open', 'press', 'send', 'file'] as const)('makes the site of a card %s an own one before the session goes on with its yes', async (kind) => {
      machines = [['away', [card('c3', { kind, site: 'example.com:8443' })]]]
      await consents.own('c3')
      expect(calls.map(([name]) => name)).toEqual(['own', 'answer', 'event'])
      expect(calls[0]).toEqual(['own', 'p1', 'example.com:8443'])
      expect(answers()).toEqual(['away c3 once'])
      expect(calls[2]![1]).toMatchObject({ notice: { params: { kind, answer: 'own' } } })
    })

    it('closes with a yes the other cards of the site and of what is under it, on every machine, and no others', async () => {
      machines = [
        ['hub', [card('c3', { kind: 'press' }), card('c4', { kind: 'send', site: 'api.example.com' }), card('c5', { site: 'example.com:8443' }), card('c6', { kind: 'secret', secret: 'shop', origin: 'https://example.com' })]],
        ['away', [card('c7', { kind: 'file', files: ['a.txt'], task: null, chat: 'chat-1b425b210792' }), card('c8', { site: 'notexample.com' })]],
      ]
      await consents.own('c3')
      expect(answers()).toEqual(['hub c3 once', 'hub c4 once', 'away c7 once'])
      expect(calls.filter(([name]) => name === 'event').map(([, draft]) => (draft as { notice: { params: { answer: string } } }).notice.params.answer)).toEqual(['own', 'off', 'off'])
      // Their machines still tell of them for a moment.
      consents.settle()
      expect(answers()).toHaveLength(3)
    })

    it('is taken back when the machine did not hear the answer, and no other card goes', async () => {
      machines = [['away', [card('c3'), card('c4', { kind: 'press' })]]]
      refused = new Error('offline')
      await expect(consents.own('c3')).rejects.toThrow('offline')
      expect(calls).toEqual([['own', 'p1', 'example.com'], ['not own', 'p1', 'example.com']])
      expect(rules.own).toEqual([])
      refused = undefined
      consents.settle()
      expect(answers()).toEqual([])
      await consents.own('c3')
      expect(answers()).toEqual(['away c3 once', 'away c4 once'])
    })

    it('leaves a site that was own already where it was when the answer is not heard', async () => {
      machines = [['away', [card('c3')]]]
      rules = { own: ['example.com'], allowed: [] }
      refused = new Error('offline')
      await expect(consents.own('c3')).rejects.toThrow('offline')
      expect(rules.own).toEqual(['example.com'])
    })

    it('is refused for a secret and for a card nobody waits on', async () => {
      machines = [['hub', [card('c3', { kind: 'secret', secret: 'shop', origin: 'https://example.com' })]]]
      await expect(consents.own('c3')).rejects.toThrow()
      await expect(consents.own('c9')).rejects.toMatchObject({ notice: { code: 'browser.consentGone' } })
      expect(calls).toEqual([])
    })

    it('asks there again once the site is taken off', async () => {
      machines = [['hub', [card('c3', { kind: 'press' })]]]
      await consents.own('c3')
      consents.askAgain('p1', 'example.com')
      machines = [['hub', [card('c4', { kind: 'press' })]]]
      consents.settle()
      expect(rules.own).toEqual([])
      expect(answers()).toEqual(['hub c3 once'])
    })
  })

  describe('a question turned off in the settings', () => {
    it.each([['open'], ['press'], ['send'], ['file']] as const)('closes the cards %s that wait, with a yes', (kind) => {
      const kinds = ['open', 'press', 'send', 'file', 'secret'] as const
      machines = [['hub', kinds.map((each) => card(each, { kind: each }))]]
      consents.settle()
      expect(calls).toEqual([])
      asks = { ...asks, [kind]: false }
      consents.settle()
      expect(calls).toEqual([['answer', 'hub', kind, 'once']])
    })

    it('is answered to a machine that was away once it is back', async () => {
      machines = [['away', [card('c3')]]]
      asks = { ...asks, open: false }
      refused = new Error('offline')
      consents.settle()
      await Promise.resolve()
      expect(calls).toEqual([])
      refused = undefined
      await vi.waitFor(() => {
        consents.settle()
        expect(calls[0]).toEqual(['answer', 'away', 'c3', 'once'])
      })
    })
  })

  it('"Allow for the project" opens the site to the other cards that wait for it, and presses there still wait', async () => {
    machines = [['hub', [card('c3'), card('c4'), card('c5', { kind: 'press' })]]]
    await consents.answer('c3', 'project')
    expect(calls.filter(([name]) => name === 'answer')).toEqual([['answer', 'hub', 'c4', 'once'], ['answer', 'hub', 'c3', 'project']])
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
