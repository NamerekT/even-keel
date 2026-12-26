// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import { cutFeed, type FeedCut } from '../../../src/sessions/feed-cut.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import type { OpenAt } from './feedJump.js'
import { TranscriptWindow } from './TranscriptWindow.js'

// A long chat opened at its last compaction (BTN-1920). The layout is made up: every entry is 100 px high in a view of 500.
const ROW = 100
const VIEW = 500

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const at = (n: number) => new Date(Date.UTC(2026, 10, 30, 10, 0, n)).toISOString()
/** `c` is a compaction, any other letter a text line named by its index. */
const feedOf = (shape: string): FeedLine[] =>
  [...shape].map((letter, n): FeedLine => (letter === 'c' ? { kind: 'compact', at: at(n), text: '' } : { kind: 'text', at: at(n), text: `line ${n}` }))

let lines: FeedLine[] = []
/** The cuts asked for, in order. */
let asked: (FeedCut | undefined)[] = []
/** Holds or fails the reads of earlier segments. */
let gate: Promise<void> = Promise.resolve()
let broken = false
let older = true
let changed = () => {}

const fake = createFakeSource('?delay=0')
const source: LiveSource = {
  ...fake,
  transcript: async (_session, after, _signal, cut) => {
    asked.push(cut)
    if (cut?.before !== undefined) {
      await gate
      if (broken) throw fail('machine.readLate', { seconds: 60 })
    }
    return cut === undefined || !older ? { lines: lines.slice(cut === undefined ? after : 0), turn: null } : { ...cutFeed(lines, cut), turn: null }
  },
  onTranscript: (_session, listener) => {
    changed = listener
    return () => {}
  },
}

let root: Root
let top = 0
let view = VIEW

const isList = (node: Element) => node.classList.contains('transcript__scroll')
const list = () => document.querySelector<HTMLElement>('.transcript__scroll')!
const entries = () => [...document.querySelectorAll('.transcript__lines > li:not(.transcript__gap)')]
const shown = () => entries().map((each) => (each.querySelector('.transcript__compact') === null ? (/line \d+/.exec(each.textContent!)?.[0] ?? '?') : 'compact'))
const height = () => (document.querySelector('.transcript__lines')?.children.length ?? 0) * ROW

beforeEach(() => {
  top = 0
  view = VIEW
  asked = []
  gate = Promise.resolve()
  broken = false
  older = true
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const own = (name: string, get: (node: HTMLElement) => number, set?: (value: number) => void) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) { return isList(this) ? get(this) : 0 },
      set(this: HTMLElement, value: number) { if (isList(this)) set?.(value) },
    })
  own('scrollHeight', height)
  own('clientHeight', () => view)
  own('scrollTop', () => top, (value) => (top = Math.max(0, Math.min(value, height() - view))))
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (isList(this)) return new DOMRect(0, 0, 100, view)
    const box = this.parentElement
    const index = box?.classList.contains('transcript__lines') ? [...box.children].indexOf(this) : 0
    return new DOMRect(0, index * ROW - top, 100, ROW)
  }
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))))

async function open(shape: string, openAt?: OpenAt) {
  lines = feedOf(shape)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const window = createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {}, ...(openAt !== undefined && { openAt }) })
  await act(async () => root.render(createElement(LiveProvider, { source, children: window })))
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector('.transcript__scroll:not(.transcript__scroll--placing)')).not.toBeNull()
  }, 8_000)
  await settle()
}

async function scrollTo(place: number) {
  await act(async () => {
    list().dispatchEvent(new WheelEvent('wheel', { deltaY: place - top, bubbles: true }))
    top = place
    list().dispatchEvent(new Event('scroll', { bubbles: true }))
  })
  await settle()
}

const names = (from: number, to: number) => Array.from({ length: to - from }, (_, n) => `line ${from + n}`)
/** Twenty lines a segment: the last one alone stands three views above the end. */
const long = `${'a'.repeat(20)}c${'a'.repeat(20)}c${'a'.repeat(20)}`

describe('a long chat', () => {
  it('opens at its last compaction and reads nothing above while enough stands over the view', async () => {
    await open(long)
    expect(shown()).toEqual(['compact', ...names(42, 62)])
    expect(asked).toEqual([{ tail: true }])
    expect(document.querySelector('.older-row')).not.toBeNull()
  }, 15_000)

  it('reads a segment at a time on the way up and keeps the line on view where it was', async () => {
    await open(long)
    await scrollTo(300)
    expect(shown()).toEqual(['compact', ...names(21, 41), 'compact', ...names(42, 62)])
    expect(top).toBe(300 + 21 * ROW)
    await scrollTo(300)
    expect(shown()).toEqual([...names(0, 20), 'compact', ...names(21, 41), 'compact', ...names(42, 62)])
    expect(document.querySelector('.older-row')).toBeNull()
  }, 15_000)

  it('has the whole chat with no compaction', async () => {
    await open('aaaaaaaaaa')
    expect(shown()).toEqual(names(0, 10))
    expect(document.querySelector('.older-row')).toBeNull()
  }, 15_000)

  it('reads more at the opening until two views stand over the first', async () => {
    await open(`${'a'.repeat(20)}caacc`)
    expect(shown()).toEqual([...names(0, 20), 'compact', 'line 21', 'line 22', 'compact', 'compact'])
    expect(asked.length).toBe(4)
  }, 15_000)

  it('takes new lines at the end while a segment is read', async () => {
    await open(long)
    let release = () => {}
    gate = new Promise((done) => (release = done))
    await scrollTo(300)
    expect(document.querySelector('.older-row')!.textContent).toBe(t.session.chat.older)
    lines = [...lines, { kind: 'text', at: at(70), text: 'line 70' }]
    await act(async () => changed())
    await settle()
    await act(async () => release())
    await settle()
    expect(shown()).toEqual(['compact', ...names(21, 41), 'compact', ...names(42, 62), 'line 70'])
  }, 15_000)

  it('says why a segment was not read, keeps what is on view and reads it on Retry', async () => {
    await open(long)
    broken = true
    await scrollTo(300)
    const row = document.querySelector('.older-row')!
    expect(row.querySelector('[role="alert"]')).not.toBeNull()
    expect(shown()).toEqual(['compact', ...names(42, 62)])
    broken = false
    await act(async () => row.querySelector('button')!.click())
    await settle()
    expect(shown()).toHaveLength(42)
  }, 15_000)

  it('reads down to a call above the loaded part and stands at it', async () => {
    lines = []
    const shape = `a${'a'.repeat(19)}c${'a'.repeat(20)}c${'a'.repeat(20)}`
    const source0 = source.transcript
    source.transcript = async (session, after, signal, cut) => {
      if (lines[3]!.kind !== 'tool') lines[3] = { kind: 'tool', at: at(3), text: 'Read a.ts', tool: 'call-3', name: 'Read' }
      return source0(session, after, signal, cut)
    }
    await open(shape, { call: 'call-3' })
    source.transcript = source0
    expect(document.querySelector('[data-call="call-3"]')).not.toBeNull()
    expect(document.body.textContent).not.toContain(t.session.callMissing)
  }, 15_000)

  it('removes and reads nothing for a compaction that comes while it is open', async () => {
    await open(long)
    lines = [...lines, { kind: 'compact', at: at(70), text: '' }, { kind: 'text', at: at(71), text: 'line 71' }]
    await act(async () => changed())
    await settle()
    expect(shown()).toEqual(['compact', ...names(42, 62), 'compact', 'line 71'])
    expect(asked.filter((cut) => cut?.before !== undefined)).toEqual([])
  }, 15_000)

  it('reads again when the view grows taller, as when a fold closes and leaves too little above', async () => {
    const resized: (() => void)[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resized.push(callback) }
      observe() {}
      disconnect() {}
    })
    await open(long)
    expect(shown()).toHaveLength(21)
    view = 1500
    await act(async () => resized.forEach((each) => each()))
    await settle()
    expect(shown()).toHaveLength(62)
  }, 15_000)

  it('ends a turn alike whether the question above its compaction is loaded or not', async () => {
    // The question stands above the boundary, the answer below it.
    const shape = `${'a'.repeat(30)}c${'a'.repeat(20)}`
    const source0 = source.transcript
    source.transcript = async (...read) => {
      lines[29] = { kind: 'prompt', at: at(29), text: 'Question' }
      return source0(...read)
    }
    const foot = () => entries().slice(-3).map((each) => each.innerHTML.replace(/_r_\w+_/g, ''))
    await open(shape)
    expect(shown()).toHaveLength(21)
    const cut = foot()
    await act(async () => root.unmount())
    document.body.innerHTML = ''
    older = false
    await open(shape)
    source.transcript = source0
    expect(shown().length).toBeGreaterThan(21)
    expect(foot()).toEqual(cut)
  }, 30_000)

  it('takes the whole feed of a machine that does not cut', async () => {
    older = false
    await open(long)
    expect(shown()).toHaveLength(62)
    expect(document.querySelector('.older-row')).toBeNull()
  }, 15_000)
})
