// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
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
async function loaded() {
  // Each phase's timer starts when the previous one is drawn, and `act` draws when it ends.
  for (const ms of [LOADER_MS.in, LOADER_MS.stay, 0, LOADER_MS.out]) await act(async () => { await new Promise((done) => setTimeout(done, ms + 10)) })
}

async function open(element: ReactElement) {
  await draw(element)
  await loaded()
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

it('the question the session waits on stays in the feed as one folded "Asking" line, its options only in the form (BTN-1962)', async () => {
  const ask = {
    id: 'call-ask',
    questions: [
      { question: 'Where to keep the order?', header: 'Order', multiSelect: false, options: [{ label: 'Tracker', description: 'Links.' }, { label: 'Here', description: 'A file.' }] },
    ],
  }
  transcript.mockResolvedValue({ lines: [...lines, { kind: 'tool', at, text: 'AskUserQuestion Where to keep the order?', tool: 'call-ask', ask }], turn: null })
  tick(50)
  const chat: ChatTarget = {
    project: 'project-1', task: 'BTN-1', session: session({ lamp: 'waiting', asking: true, ask }), aside: false, renews: false,
    scale: { warn: 50, danger: 90 }, answeredAt: null, delivering: false, handover: null,
  }
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, chat, task: { key: 'BTN-1', title: 'Tests', project: 'project-1' }, onClose: () => {} }))
  const feed = host.querySelector('.transcript__scroll')!
  const line = [...feed.querySelectorAll('.tools__text')].find((each) => each.textContent === 'Asking: Order')
  expect(line).toBeDefined()
  expect(feed.querySelector('.ask-card')).toBeNull()
  await act(async () => line!.closest('button')!.click())
  expect(feed.querySelector('.ask-card--open')).not.toBeNull()
})

it("a project chat's waiting question unfolds into the open card too: its session comes as `session`, not `chat` (EKR-179)", async () => {
  const ask = {
    id: 'call-ask',
    questions: [
      { question: 'Where to keep the order?', header: 'Order', multiSelect: false, options: [{ label: 'Tracker', description: 'Links.' }, { label: 'Here', description: 'A file.' }] },
    ],
  }
  transcript.mockResolvedValue({ lines: [...lines, { kind: 'tool', at, text: 'AskUserQuestion Where to keep the order?', tool: 'call-ask', ask }], turn: null })
  tick(50)
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, session: session({ task: undefined, lamp: 'waiting', asking: true, ask }), onClose: () => {} }))
  const feed = host.querySelector('.transcript__scroll')!
  const line = [...feed.querySelectorAll('.tools__text')].find((each) => each.textContent === 'Asking: Order')
  await act(async () => line!.closest('button')!.click())
  expect(feed.querySelector('.ask-card--open')).not.toBeNull()
})

it('marks the feed as gone under the head only while it is scrolled off its top, for the head to cast its shadow (BTN-1956)', async () => {
  tick(50)
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} }))
  const body = host.querySelector('.session-window__body')!
  const scroll = host.querySelector<HTMLElement>('.transcript__scroll')!
  const scrollTo = (top: number) => act(async () => {
    Object.defineProperty(scroll, 'scrollTop', { configurable: true, get: () => top, set: () => {} })
    scroll.dispatchEvent(new Event('scroll'))
  })
  await scrollTo(0)
  expect(body.hasAttribute('data-feed-under')).toBe(false)
  await scrollTo(40)
  expect(body.hasAttribute('data-feed-under')).toBe(true)
  await scrollTo(0)
  expect(body.hasAttribute('data-feed-under')).toBe(false)
})

it("puts the feed's opening line inside the scroll box, ahead of the lines (BTN-1956)", async () => {
  tick(50)
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {}, feedTop: createElement('p', { className: 'opening' }, 'Continued') }))
  expect(host.querySelector('.transcript__scroll')!.firstElementChild?.className).toBe('opening')
})

it('a short message of the user has no fold, which would grow from nothing as it mounts (BTN-1935)', async () => {
  transcript.mockResolvedValue({ lines: [...lines, { kind: 'prompt', at, text: 'A long one.\n'.repeat(12) }], turn: null })
  tick(50)
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} }))
  const bubbles = [...host.querySelectorAll('.bubble')]
  expect(bubbles).toHaveLength(2)
  expect(bubbles[0]!.querySelector('.ui-fold__body')).toBeNull()
  expect(bubbles[0]!.textContent).toBe('Run the tests')
  expect(bubbles[1]!.querySelector('.ui-fold__body--preview')).not.toBeNull()
})

const late = () => fail('machine.readLate', { seconds: 60 })
const failure = () => host.querySelector('.read-failure')
const retry = () => act(async () => failure()!.querySelector('button')!.click())

it('says why the feed of a finished session did not come, and Retry loads it (EKR-237)', async () => {
  tick(50)
  transcript.mockRejectedValueOnce(late())
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: false, onClose: () => {} }))
  expect(failure()!.textContent).toContain('60')
  expect(host.querySelectorAll('.markdown')).toHaveLength(0)
  await retry()
  expect(failure()).toBeNull()
  await loaded()
  expect(host.querySelectorAll('.markdown')).toHaveLength(2)
})

it('keeps the shown feed when its refresh fails; Retry closes a read still waiting and goes on from the last line (EKR-237)', async () => {
  tick(50)
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} }))
  transcript.mockRejectedValueOnce(late())
  await act(async () => changed())
  expect(failure()).not.toBeNull()
  expect(host.querySelectorAll('.markdown')).toHaveLength(2)

  transcript.mockImplementationOnce(() => new Promise(() => {}))
  await act(async () => changed())
  const waiting = transcript.mock.lastCall![2] as AbortSignal
  expect(waiting.aborted).toBe(false)
  transcript.mockResolvedValue({ lines: [{ kind: 'text', at, text: 'One more thing.' }], turn: null })
  await retry()
  expect(waiting.aborted).toBe(true)
  expect(transcript.mock.lastCall!.slice(0, 2)).toEqual(['session-1', lines.length])
  expect(failure()).toBeNull()
  expect(host.querySelectorAll('.markdown')).toHaveLength(3)
})

it('closes its read as the window closes (EKR-237)', async () => {
  tick(50)
  transcript.mockImplementationOnce(() => new Promise(() => {}))
  await draw(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} }))
  const signal = transcript.mock.lastCall![2] as AbortSignal
  await draw(createElement('p'))
  expect(signal.aborted).toBe(true)
})

it('a far entry skips its layout only after one full layout gave its size (BTN-1935)', async () => {
  const frames: FrameRequestCallback[] = []
  const requested = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((step) => frames.push(step))
  const cancelled = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  const frame = () => act(async () => { for (const step of frames.splice(0)) step(0) })
  const texts = (count: number, from = 0): FeedLine[] => Array.from({ length: count }, (_, place) => ({ kind: 'text', at, text: `Line ${from + place}.` }))
  try {
    transcript.mockResolvedValue({ lines: texts(10), turn: null })
    tick(50)
    await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} }))
    const items = () => [...host.querySelectorAll('.transcript__entry')]
    const skipped = () => items().filter((item) => item.classList.contains('transcript__entry--skip')).length
    expect(items()).toHaveLength(10)
    expect(items().filter((item) => item.classList.contains('transcript__entry--far'))).toHaveLength(4)
    // The first frame lays the whole feed out, and the browser remembers each entry's size at its end.
    expect(skipped()).toBe(0)
    await frame()
    expect(skipped()).toBe(0)
    await frame()
    expect(skipped()).toBe(4)

    // Lines that come in a batch are laid out whole once before those of them already far from the end skip theirs; the
    // entries that were the last six had been laid out, so they skip theirs at once.
    transcript.mockResolvedValue({ lines: texts(10, 10), turn: null })
    await act(async () => changed())
    expect(items()).toHaveLength(20)
    expect(skipped()).toBe(10)
    await frame()
    expect(skipped()).toBe(10)
    await frame()
    expect(skipped()).toBe(14)
  } finally {
    requested.mockRestore()
    cancelled.mockRestore()
  }
})

it('a far entry with shared files skips its layout only once their text came and was laid out (EKR-250)', async () => {
  const frames: FrameRequestCallback[] = []
  const requested = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((step) => frames.push(step))
  const cancelled = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  const frame = () => act(async () => { for (const step of frames.splice(0)) step(0) })
  const answers: ((response: Response) => void)[] = []
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => answers.push(resolve)))
  try {
    const share = { caption: 'Reports', files: ['/work/a.md', '/work/b.md', '/work/c.zip'], cwd: '/work' }
    transcript.mockResolvedValue({
      lines: [
        { kind: 'tool', at, text: 'SendUserFile', tool: 'call-share', share },
        ...Array.from({ length: 9 }, (_, place) => ({ kind: 'text', at, text: `Line ${place}.` })),
      ],
      turn: null,
    })
    tick(50)
    await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} }))
    const skips = () => [...host.querySelectorAll('.transcript__entry--far')].map((item) => item.classList.contains('transcript__entry--skip'))
    await frame()
    await frame()
    expect(answers).toHaveLength(2)
    expect(skips()).toEqual([false, true, true, true])

    await act(async () => answers[0]!(new Response('First.')))
    await vi.waitFor(() => expect(host.textContent).toContain('First.'))
    await frame()
    await frame()
    expect(skips()[0]).toBe(false)

    await act(async () => answers[1]!(new Response('Second.')))
    await vi.waitFor(() => expect(host.textContent).toContain('Second.'))
    expect(skips()[0]).toBe(false)
    await frame()
    expect(skips()[0]).toBe(false)
    await frame()
    expect(skips()).toEqual([true, true, true, true])
  } finally {
    vi.stubGlobal('fetch', undefined)
    requested.mockRestore()
    cancelled.mockRestore()
  }
})
