// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { SessionView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { LOADER_MS } from '../ui/loaderPhase.js'
import { COPY_WAIT_MS } from './copiedFeed.js'
import { TranscriptWindow } from './TranscriptWindow.js'
import type { WindowFoot } from './transcriptProps.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})
vi.mock('../ui/SessionMarkdown.js', async () => {
  const { createElement: element } = await import('react')
  return { SessionMarkdown: ({ text }: { text: string }) => element('p', { className: 'markdown' }, text) }
})

const transcript = vi.fn()
let changed: () => void = () => {}
let live: unknown = null
vi.mock('../live/context.js', () => ({
  useLive: () => ({
    state: live, transcript, command: async () => {}, deliver: async () => {}, session: async () => null, read: async () => [],
    sentFileUrl: (session: string, name: string) => `/${session}/${name}`, imageUrl: (session: string, tool: string) => `/${session}/${tool}.png`,
    sharedUrl: () => '/shared.png',
    onTranscript: (_id: string, listener: () => void) => { changed = listener; return () => {} },
  }),
}))

const at = (minute: number) => `2026-12-22T01:0${minute}:00.000Z`
const old: FeedLine[] = [
  { kind: 'prompt', at: at(1), text: 'Look at this', files: ['.temp/inbox/order.png'] },
  { kind: 'text', at: at(2), text: 'Looking.' },
  { kind: 'compact', at: at(3), text: 'Compacted' },
  { kind: 'text', at: at(4), text: 'All green.' },
]
const reply: FeedLine = { kind: 'prompt', at: at(6), text: 'Go on' }
const answer: FeedLine = { kind: 'text', at: at(7), text: 'Going on.' }

let root: Root
let host: HTMLElement
let foot: WindowFoot
let records: Record<string, FeedLine[] | null>
beforeEach(() => {
  records = { old, copy: null }
  transcript.mockImplementation(async (session: string, from: number) => {
    const lines = records[session]
    return lines == null ? null : { lines: lines.slice(from), turn: null }
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

/** The window on `sessionId`, whose view names `copyOf`. */
async function show(sessionId: string, copyOf?: string, oneTalk = false) {
  const view = { sessionId, ...(copyOf !== undefined && { copyOf }) } as SessionView
  live = { sessions: [view], mailbox: {}, diffs: {}, context: { warn: 50, danger: 90 } }
  await act(async () => root.render(createElement(TranscriptWindow, {
    sessionId, account: null, live: true, onClose: () => {}, oneTalk,
    foot: (parts) => { foot = parts; return null },
  })))
}

async function settle() {
  for (const ms of [LOADER_MS.in, LOADER_MS.stay, 0, LOADER_MS.out]) await act(async () => { await new Promise((done) => setTimeout(done, ms + 10)) })
}

const texts = () => [...host.querySelectorAll('.transcript__scroll .bubble, .transcript__scroll .markdown')].map((each) => each.textContent)
const read = () => act(async () => changed())
const later = () => {
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + COPY_WAIT_MS + 1)
}

describe('a session resumed as a copy (EKR-238)', () => {
  it.each([['its view names the session it copies', 'old', false], ['a project chat, before the view is there', undefined, true]] as const)(
    'keeps the feed and the sent message until the transcript of the copy is there: %s', async (_name, copyOf, oneTalk) => {
      await show('old')
      await settle()
      const scroll = host.querySelector('.transcript__scroll')!
      const rows = [...scroll.querySelectorAll('.transcript__entry')]
      const before = texts()
      await act(async () => void foot.onSent({ kind: 'prompt', at: at(5), text: 'Go on' }, [], false))
      expect(texts()).toEqual([...before, 'Go on'])

      await show('copy', copyOf, oneTalk)
      await settle()
      expect(texts()).toEqual([...before, 'Go on'])
      expect(host.querySelector('.delivery--delivering')).not.toBeNull()
      expect(host.textContent).not.toContain(t.session.notFound)

      // A copy made after a compaction has only the end of the talk, its kept lines behind the summary.
      records.copy = [old[2]!, old[1]!, old[3]!, reply]
      await read()
      expect(texts()).toEqual([...before, 'Go on'])
      expect(host.querySelector('.delivery--delivering')).toBeNull()
      expect(host.querySelector('.transcript__scroll')).toBe(scroll)
      expect(rows.every((row) => scroll.contains(row))).toBe(true)

      records.copy = [...records.copy, answer]
      await read()
      expect(texts()).toEqual([...before, 'Go on', 'Going on.'])
    })

  it('asks for the picture of a line it keeps where the line was read, before and after the copy is', async () => {
    await show('old')
    await settle()
    const picture = () => [...host.querySelectorAll('img')].map((each) => each.getAttribute('src'))
    expect(picture()).toEqual(['/old/order.png'])
    await show('copy', 'old')
    expect(picture()).toEqual(['/old/order.png'])
    records.copy = [old[2]!, old[3]!, reply]
    await read()
    expect(picture()).toEqual(['/old/order.png'])
  })

  it('keeps the place of a reader who scrolled up', async () => {
    await show('old')
    await settle()
    const scroll = host.querySelector<HTMLElement>('.transcript__scroll')!
    let top = 1500
    Object.defineProperties(scroll, {
      scrollHeight: { configurable: true, get: () => 2000 },
      clientHeight: { configurable: true, get: () => 500 },
      scrollTop: { configurable: true, get: () => top, set: (value: number) => { top = value } },
    })
    await act(async () => scroll.dispatchEvent(new Event('scroll')))
    await act(async () => {
      scroll.dispatchEvent(new Event('wheel', { bubbles: true }))
      top = 100
      scroll.dispatchEvent(new Event('scroll'))
    })
    await show('copy', 'old')
    expect(top).toBe(100)
    records.copy = [...old, reply]
    await read()
    expect(texts()).toContain('Go on')
    expect(top).toBe(100)
  })

  it('says the transcript is not found only when it stays missing, and takes it if it comes after all', async () => {
    await show('old')
    await settle()
    const before = texts()
    await show('copy', 'old')
    await read()
    expect(host.textContent).not.toContain(t.session.notFound)
    later()
    await read()
    expect(host.textContent).toContain(t.session.notFound)
    expect(texts()).toEqual(before)
    records.copy = [...old, reply]
    await read()
    expect(host.textContent).not.toContain(t.session.notFound)
    expect(texts()).toEqual([...before, 'Go on'])
  })

  it('waits under the loader when it is opened before the copy has a transcript', async () => {
    await show('copy', 'old')
    await settle()
    expect(host.textContent).not.toContain(t.session.notFound)
    later()
    await read()
    await settle()
    expect(host.textContent).toContain(t.session.notFound)
  })
})

it('a handoff to a new session starts the feed anew, closes the picture on view and says at once that a session has no transcript', async () => {
  await show('old')
  await settle()
  await act(async () => host.querySelector<HTMLButtonElement>('.bubble button[title^="order.png"]')!.click())
  expect(host.querySelector('.viewer')).not.toBeNull()
  await act(async () => void foot.onSent({ kind: 'prompt', at: at(5), text: 'Go on' }, [], false))
  records.next = null
  await show('next')
  expect(host.querySelector('.viewer:not([data-window-leaving])')).toBeNull()
  await settle()
  expect(texts()).toEqual([])
  expect(host.textContent).toContain(t.session.notFound)
  records.next = [answer]
  await read()
  await settle()
  expect(texts()).toEqual(['Going on.'])
})
