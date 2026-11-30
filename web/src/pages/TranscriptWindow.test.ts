// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { SessionView } from '../../../src/state.js'
import { LOADER_MS } from '../ui/loaderPhase.js'
import type { Draft } from './chatDraft.js'
import { TranscriptWindow, type ChatTarget } from './TranscriptWindow.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

const counts = vi.hoisted(() => ({ entries: 0, markdown: 0 }))
vi.mock('./toolGroups.js', async (original) => {
  const real = await original<typeof import('./toolGroups.js')>()
  return { ...real, feedEntries: (lines: FeedLine[]) => (counts.entries++, real.feedEntries(lines)) }
})
vi.mock('../ui/SessionMarkdown.js', async () => {
  const { createElement: element } = await import('react')
  return { SessionMarkdown: ({ text }: { text: string }) => (counts.markdown++, element('p', { className: 'markdown' }, text)) }
})
const saved = new Map<string, Draft>()
vi.mock('./chatDraft.js', async (original) => ({
  ...await original<typeof import('./chatDraft.js')>(),
  readDraft: async (key: string) => saved.get(key) ?? null,
  writeDraft: async (key: string, _task: string, value: Draft) => { saved.set(key, value) },
}))

const transcript = vi.fn()
let changed: () => void = () => {}
let live: unknown = null
vi.mock('../live/context.js', () => ({
  // Every call gives new functions, as the real hook does on each state event.
  useLive: () => ({
    state: live, transcript, command: async () => {}, deliver: async () => {}, session: async () => null, read: async () => [],
    sentFileUrl: () => '/file.png', imageUrl: () => '/image.png', sharedUrl: () => '/shared.png',
    onTranscript: (_id: string, listener: () => void) => { changed = listener; return () => {} },
  }),
}))

const at = '2026-11-30T10:00:00.000Z'
const lines: FeedLine[] = [
  { kind: 'prompt', at, text: 'Run the tests' },
  { kind: 'text', at, text: 'Running them now.' },
  { kind: 'tool', at, text: 'npm test', tool: 'call-1', name: 'Bash' },
  { kind: 'text', at, text: 'All green.' },
]

let root: Root
let host: HTMLElement
beforeEach(() => {
  counts.entries = 0
  counts.markdown = 0
  transcript.mockResolvedValue({ lines, turn: null })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

/** A live state as the service sends it: a new object on every event. */
function tick(percent: number) {
  live = { sessions: [], mailbox: {}, diffs: {}, context: { warn: percent, danger: 90 } }
}

async function draw(element: ReactElement) {
  await act(async () => root.render(element))
}

/** The reading loader's whole life, after which the list mounts. */
async function open(element: ReactElement) {
  await draw(element)
  // Each phase's timer starts when the previous one is drawn, and `act` draws when it ends.
  for (const ms of [LOADER_MS.in, LOADER_MS.stay, 0, LOADER_MS.out]) await act(async () => { await new Promise((done) => setTimeout(done, ms + 10)) })
}

function session(over: Partial<SessionView> = {}): SessionView {
  return {
    task: 'BTN-1', sessionId: 'session-1', agent: 'claude', model: 'haiku', effort: null, cwd: '/work', branch: 'btn-1/task',
    lamp: 'working', checkpoint: false, waitingFor: null, startupDialog: null, hungSince: null, asking: false, ask: null,
    apiError: null, apiErrorKind: null, startedAt: at, lastActivityAt: at, contextTokens: 1000, contextWindow: 200_000, cache: null,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, stage: null, action: null, feed: [], remoteUrl: null,
    remoteOff: null, account: null, ...over,
  } as SessionView
}

it('a state event that leaves the feed alone neither rebuilds its entries nor draws its lines again', async () => {
  tick(50)
  const window = () => createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} })
  await open(window())
  expect(host.querySelectorAll('.markdown')).toHaveLength(2)
  const entries = counts.entries
  const markdown = counts.markdown
  for (const percent of [60, 70, 80]) {
    tick(percent)
    await draw(window())
  }
  expect(counts.entries).toBe(entries)
  expect(counts.markdown).toBe(markdown)
})

it('a chat whose session ticks keeps its feed, and a new transcript line draws only that line', async () => {
  tick(50)
  const chat = (contextTokens: number): ChatTarget => ({
    project: 'project-1', task: 'BTN-1', session: session({ contextTokens }), aside: false, renews: false,
    scale: { warn: 50, danger: 90 }, answeredAt: null, delivering: false, handover: null,
  })
  const window = (tokens: number) =>
    createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, chat: chat(tokens), task: { key: 'BTN-1', title: 'Tests', project: 'project-1' }, onClose: () => {} })
  await open(window(1000))
  expect(host.querySelectorAll('.markdown')).toHaveLength(2)
  const entries = counts.entries
  const markdown = counts.markdown
  for (const tokens of [2000, 3000]) {
    tick(tokens)
    await draw(window(tokens))
  }
  expect(counts.entries).toBe(entries)
  expect(counts.markdown).toBe(markdown)

  transcript.mockResolvedValue({ lines: [{ kind: 'text', at, text: 'One more thing.' }], turn: null })
  await act(async () => changed())
  expect(host.querySelectorAll('.markdown')).toHaveLength(3)
  expect(counts.entries).toBe(entries + 1)
  // The new line, and the one that hands it the last message's menu.
  expect(counts.markdown).toBe(markdown + 2)
})
