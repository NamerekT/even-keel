// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import type { OpenAt } from './feedJump.js'
import { TranscriptWindow } from './TranscriptWindow.js'

// Where a chat opened from the leaks stands (BTN-2524). The layout is made up: a feed of 3000 px in a view of 500, its
// calls 20 px high from 1000 px down.
const HEIGHT = 3000
const VIEW = 500
const CALL_AT = 1000

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const at = '2026-11-30T10:00:00.000Z'
const lines: FeedLine[] = [
  { kind: 'prompt', at, text: 'Run the tests' },
  { kind: 'tool', at, text: 'Read a.ts', tool: 'call-1', name: 'Read' },
  { kind: 'tool', at, text: 'npm test', tool: 'call-2', name: 'Bash' },
  { kind: 'text', at, text: 'All green.' },
]
const fake = createFakeSource('?delay=0')
const source: LiveSource = { ...fake, transcript: async () => ({ lines, turn: null }), onTranscript: () => () => {} }

let root: Root
let top = 0

const isList = (node: Element) => node.classList.contains('transcript__scroll')
const list = () => document.querySelector<HTMLElement>('.transcript__scroll')

beforeEach(() => {
  top = 0
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const own = (name: string, get: (node: HTMLElement) => number, set?: (value: number) => void) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) { return isList(this) ? get(this) : 0 },
      set(this: HTMLElement, value: number) { if (isList(this)) set?.(value) },
    })
  own('scrollHeight', () => HEIGHT)
  own('clientHeight', () => VIEW)
  own('scrollTop', () => top, (value) => (top = Math.max(0, Math.min(value, HEIGHT - VIEW))))
  HTMLElement.prototype.getBoundingClientRect = function () {
    const [y, height] = isList(this) ? [0, VIEW] : this.dataset.call === undefined ? [-top, 40] : [CALL_AT - top, 20]
    return new DOMRect(0, y, 100, height)
  }
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

async function open(openAt?: OpenAt) {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const window = createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: false, onClose: () => {}, ...(openAt !== undefined && { openAt }) })
  await act(async () => root.render(createElement(LiveProvider, { source, children: window })))
  await vi.waitFor(async () => {
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
    expect(list()).not.toBeNull()
    expect(list()!.classList.contains('transcript__scroll--placing')).toBe(false)
  }, 8_000)
}

const told = () => document.body.textContent!.includes(t.session.callMissing)
const marked = () => document.querySelector<HTMLElement>('.tools--focus')?.dataset.call

it('opens at the call, its group open, the call marked and in the middle of the view', async () => {
  await open({ call: 'call-2' })
  expect([marked(), told()]).toEqual(['call-2', false])
  expect(Math.abs(top - (CALL_AT - (VIEW - 20) / 2))).toBeLessThanOrEqual(2)
}, 15_000)

it('opens at the top for the start of a session', async () => {
  await open('top')
  expect([top, marked(), told()]).toEqual([0, undefined, false])
}, 15_000)

it('says that the feed has no such call and stands at its end', async () => {
  await open({ call: 'call-9' })
  expect([top, marked(), told()]).toEqual([HEIGHT - VIEW, undefined, true])
}, 15_000)

it('stands at its end without a place to open at', async () => {
  await open()
  expect([top, marked(), told()]).toEqual([HEIGHT - VIEW, undefined, false])
}, 15_000)
