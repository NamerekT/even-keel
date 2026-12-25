// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import { permissionAsk } from '../../../src/sessions/permission.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { SessionView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { LOADER_MS } from '../ui/loaderPhase.js'
import type { Draft } from './chatDraft.js'
import type { FeedChecks } from './checkRuns.js'
import { TranscriptWindow } from './TranscriptWindow.js'
import type { ChatTarget } from './transcriptProps.js'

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
let checks: FeedChecks = {}
vi.mock('../live/context.js', () => ({
  // Every call gives new functions, as the real hook does on each state event.
  useLive: () => ({
    state: live, transcript, command: async () => {}, deliver: async () => {}, session: async () => null, read: async (name: string) => (name === 'project/checks' ? checks : []), card: async () => null,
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

it.each(['allow', 'deny'] as const)("a task chat shows what the session runs at once after %s, under a delivered mark (BTN-2131)", async (press) => {
  const ask = permissionAsk('tool-1', 'Bash', { command: 'npm test' }, 'en')
  tick(50)
  const window = (over: Partial<SessionView>) => {
    const chat: ChatTarget = {
      project: 'project-1', task: 'BTN-1', session: session(over), aside: false, renews: false,
      scale: { warn: 50, danger: 90 }, answeredAt: null, delivering: false, handover: null,
    }
    return createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, chat, task: { key: 'BTN-1', title: 'Tests', project: 'project-1' }, onClose: () => {} })
  }
  await open(window({ lamp: 'waiting', asking: true, ask, waitingFor: 'permission prompt' }))
  const pressed = [...host.querySelectorAll<HTMLButtonElement>('.permission button')].find((each) => each.textContent === t.session.chat.permission[press])!
  await act(async () => pressed.click())
  transcript.mockResolvedValue({ lines: [], turn: { startedAt: at, tool: 'Bash npm test', queued: [] } })
  await act(async () => changed())
  await draw(window({}))
  expect(host.querySelector('.transcript__entry--answer .delivery')?.classList).toContain('delivery--delivered')
  expect(host.querySelector('.transcript__turn-text')?.textContent).toBe(t.session.chat.running('Bash npm test'))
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

describe('the button to the end of the feed (BTN-2147)', () => {
  const HEIGHT = 3000
  const BOX = 500
  const button = () => host.querySelector<HTMLButtonElement>('.feed-end--shown .feed-end__button')
  const scrollTo = (top: number) => act(async () => {
    const scroll = host.querySelector<HTMLElement>('.transcript__scroll')!
    scroll.dispatchEvent(new Event('wheel', { bubbles: true }))
    scroll.scrollTop = top
    scroll.dispatchEvent(new Event('scroll'))
  })
  const comes = async (line: Partial<FeedLine>) => {
    transcript.mockResolvedValue({ lines: [{ at, kind: 'text', text: 'New.', ...line }], turn: null })
    await act(async () => changed())
  }
  const begin = async () => {
    tick(50)
    await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {} }))
    let top = HEIGHT - BOX
    Object.defineProperties(host.querySelector('.transcript__scroll')!, {
      scrollHeight: { get: () => HEIGHT },
      clientHeight: { get: () => BOX },
      scrollTop: { get: () => top, set: (value: number) => (top = Math.max(0, Math.min(value, HEIGHT - BOX))) },
    })
    await act(async () => host.querySelector('.transcript__scroll')!.dispatchEvent(new Event('scroll')))
  }

  it('is there only while the feed is off its end', async () => {
    await begin()
    expect(button()).toBeNull()
    await scrollTo(800)
    expect(button()?.getAttribute('aria-label')).toBe(t.session.chat.toEnd.label)
    await scrollTo(HEIGHT - BOX)
    expect(button()).toBeNull()
  })

  it('is marked after an answer or a question below, not after a call alone', async () => {
    await begin()
    await scrollTo(800)
    const marked = () => button()!.querySelector('.feed-end__mark') !== null
    await comes({ kind: 'tool', text: 'npm test', tool: 'call-2', name: 'Bash' })
    expect(marked()).toBe(false)
    await comes({})
    expect(marked()).toBe(true)
    expect(button()!.getAttribute('aria-label')).toBe(t.session.chat.toEnd.news)
    await scrollTo(HEIGHT - BOX)
    await scrollTo(800)
    expect(marked()).toBe(false)
    await comes({ kind: 'tool', text: 'AskUserQuestion', tool: 'call-3', ask: { id: 'call-3', questions: [{ question: 'Where?', header: 'Place', multiSelect: false, options: [] }] } })
    expect(marked()).toBe(true)
  })

  it('a press takes the feed to its end and holds it there', async () => {
    await begin()
    await scrollTo(800)
    const scroll = host.querySelector<HTMLElement>('.transcript__scroll')!
    scroll.scrollTo = (({ top }: ScrollToOptions) => { scroll.scrollTop = top!; scroll.dispatchEvent(new Event('scroll')) }) as never
    await act(async () => button()!.click())
    expect(button()).toBeNull()
    scroll.scrollTop = 2000
    await comes({})
    // The pinned feed glides the new line's height (BTN-2148) for `--motion-appear`, 200 ms without the page's styles.
    await act(async () => { await new Promise((done) => setTimeout(done, 300)) })
    expect(scroll.scrollTop).toBe(HEIGHT - BOX)
  })
})

it("puts the feed's opening line inside the scroll box, ahead of the lines (BTN-1956)", async () => {
  tick(50)
  await open(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose: () => {}, feedTop: createElement('p', { className: 'opening' }, 'Continued') }))
  expect(host.querySelector('.transcript__scroll')!.firstElementChild?.className).toBe('opening')
})

describe("the browser's own close of the window, a phone's back gesture (BTN-2117)", () => {
  const onClose = vi.fn()
  const onBack = vi.fn()
  const calls = () => ({ back: onBack.mock.calls.length, close: onClose.mock.calls.length })
  const dialog = () => host.querySelector<HTMLDialogElement>('dialog.transcript')!
  const key = (name: string) => dialog().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  const show = async (back = true) => {
    tick(50)
    await draw(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, onClose, ...(back ? { onBack } : {}) }))
  }
  beforeEach(() => {
    onClose.mockReset()
    onBack.mockReset()
  })

  it('is a step back, not a close', async () => {
    await show()
    await act(async () => dialog().close())
    expect(calls()).toEqual({ back: 1, close: 0 })
  })

  it('the cross closes', async () => {
    await show()
    await act(async () => host.querySelector<HTMLButtonElement>('.panel__close')!.click())
    expect(calls()).toEqual({ back: 0, close: 1 })
  })

  it('a press outside the window closes', async () => {
    await show()
    await act(async () => {
      for (const type of ['pointerdown', 'pointerup']) dialog().dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true }))
    })
    expect(calls()).toEqual({ back: 0, close: 1 })
  })

  it('Escape closes', async () => {
    await show()
    await act(async () => {
      key('Escape')
      dialog().close()
    })
    expect(calls()).toEqual({ back: 0, close: 1 })
  })

  it('an Escape long past does not count: a key or a touch came after it', async () => {
    await show()
    await act(async () => {
      key('Escape')
      dialog().dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }))
      dialog().close()
    })
    expect(calls()).toEqual({ back: 1, close: 0 })
  })

  it('closes a window that has nowhere to go back to', async () => {
    await show(false)
    await act(async () => dialog().close())
    expect(calls()).toEqual({ back: 0, close: 1 })
  })

  it('a photo opened from the feed closes alone, by its cross and by the browser (BTN-2276)', async () => {
    transcript.mockResolvedValue({ lines: [{ kind: 'image', at, text: 'photo.png', tool: 'call-1', images: 1 }], turn: null })
    await show()
    await loaded()
    const viewer = () => host.querySelector<HTMLDialogElement>('dialog.viewer:not([data-window-leaving])')
    const view = () => act(async () => host.querySelector<HTMLButtonElement>('.thumb')!.click())
    await view()
    await act(async () => viewer()!.querySelector<HTMLButtonElement>('.viewer__close')!.click())
    expect(viewer()).toBeNull()
    expect(calls()).toEqual({ back: 0, close: 0 })
    await view()
    await act(async () => viewer()!.close())
    expect(calls()).toEqual({ back: 0, close: 0 })
  })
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

describe('what the window does with a press, a timer and a title (BTN-2296)', () => {
  const PANEL_KEY = 'even-keel.chat.taskPanel'
  const onClose = vi.fn()
  const onCard = vi.fn()
  const dialog = () => host.querySelector('dialog.transcript')!
  const chat: ChatTarget = {
    project: 'project-1', task: 'BTN-1', session: session(), aside: false, renews: false,
    scale: { warn: 50, danger: 90 }, answeredAt: null, delivering: false, handover: null,
  }
  const drawChat = () => {
    live = { sessions: [], tasks: [], config: { feeds: {} }, mailbox: {}, diffs: {}, context: { warn: 50, danger: 90 } }
    return draw(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, chat, task: { key: 'BTN-1', title: 'Tests', project: 'project-1' }, onCard, onClose }))
  }
  beforeEach(() => {
    localStorage.removeItem(PANEL_KEY)
    onClose.mockReset()
    onCard.mockReset()
  })
  afterEach(() => {
    localStorage.removeItem(PANEL_KEY)
    vi.useRealTimers()
  })

  it("the head's button opens the task panel and closes it", async () => {
    await drawChat()
    const toggle = () => host.querySelector<HTMLButtonElement>('.chat__task-toggle')!
    const panel = () => host.querySelector('.chat-task:not(.chat-task--leaving)')
    expect(panel()).toBeNull()
    await act(async () => toggle().click())
    expect(panel()).not.toBeNull()
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    await act(async () => toggle().click())
    expect(panel()).toBeNull()
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
  })

  it('the panel beside the chat opens with no tab, by its button and its keys, and its file goes into the message field (BTN-2382)', async () => {
    localStorage.removeItem('even-keel.chat.tabs')
    await drawChat()
    const start = () => host.querySelector('.side-panel:not([inert]) .panel-start')
    const keys = () => act(async () => host.querySelector('.chat textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true, bubbles: true, cancelable: true })))
    await act(async () => host.querySelector<HTMLButtonElement>('.chat__panel-toggle')!.click())
    expect(start()).not.toBeNull()
    await keys()
    expect(start()).toBeNull()
    await keys()
    const input = start()!.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], 'budget.xlsx')] })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise((done) => setTimeout(done, 20))
    })
    expect(host.querySelector('.chat')!.textContent).toContain('budget')
    localStorage.removeItem('even-keel.chat.tabs')
  })

  it('a chat only read has no button of the panel while it has no tab (BTN-2382)', async () => {
    const read = (key: string, more: object) => draw(createElement(TranscriptWindow, { key, sessionId: 'session-1', account: null, live: true, onClose, ...more }))
    const toggle = () => host.querySelector('.chat__panel-toggle')
    await read('feed', {})
    expect(toggle()).toBeNull()
    await read('closed', { chat, task: { key: 'BTN-1', title: 'Tests', project: 'project-1', closed: true } })
    expect(toggle()).toBeNull()
    await read('archived', { foot: () => null, readOnly: true })
    expect(toggle()).toBeNull()
    await read('open', { foot: () => null })
    expect(toggle()).not.toBeNull()
  })

  describe('the tab of the task panel (BTN-2506)', () => {
    const TAB_KEY = 'even-keel.chat.taskPanelTab'
    const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('.chat-task__tabs button')]
    const picked = () => tabs().findIndex((tab) => (tab.getAttribute('aria-checked') ?? tab.getAttribute('aria-pressed')) === 'true')
    const again = async (key: string) => {
      await act(async () => root.unmount())
      root = createRoot(host)
      await draw(createElement(TranscriptWindow, { sessionId: `session-${key}`, account: null, live: true, chat: { ...chat, task: key }, task: { key, title: 'Tests', project: 'project-1' }, onCard, onClose }))
    }
    beforeEach(() => {
      localStorage.setItem(PANEL_KEY, 'open')
      transcript.mockResolvedValue({ lines: [{ kind: 'tool', at, text: 'Bash npm test', tool: 'call-1', name: 'Bash', detail: 'npm test', took: 5_000, ended: { failed: false } }], turn: null })
      checks = { 'npm test': { kinds: ['test'], parts: [{ kind: 'test', runs: 1, exit: 'command' }] } }
    })
    afterEach(() => {
      localStorage.removeItem(TAB_KEY)
      checks = {}
    })

    it('is the one last chosen, in the same chat and in another', async () => {
      await drawChat()
      expect(picked()).toBe(0)
      await act(async () => tabs()[1]!.click())
      await again('BTN-1')
      expect(picked()).toBe(1)
      await again('BTN-2')
      expect(picked()).toBe(1)
      await act(async () => tabs()[0]!.click())
      await again('BTN-1')
      expect(picked()).toBe(0)
    })

    it("is chosen by the last check's chip too, but not in a chat with no card", async () => {
      const chip = () => host.querySelector<HTMLButtonElement>('.chat-check-chip')!
      await drawChat()
      await again('BTN-FIX')
      expect(tabs()).toHaveLength(0)
      await act(async () => chip().click())
      expect(localStorage.getItem(TAB_KEY)).toBeNull()
      await again('BTN-1')
      expect(picked()).toBe(0)
      await act(async () => chip().click())
      expect(picked()).toBe(1)
      await again('BTN-2')
      expect(picked()).toBe(1)
    })
  })

  it("the panel's button closes the chat and opens the task's card", async () => {
    await drawChat()
    await act(async () => host.querySelector<HTMLButtonElement>('.chat__task-toggle')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.chat-task__foot button')!.click())
    expect(onCard.mock.calls).toEqual([['BTN-1']])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([['a live session is read again every 5 seconds', true, 3], ['a finished session is read once', false, 1]])('%s', async (_name, runs, reads) => {
    vi.useFakeTimers()
    tick(50)
    transcript.mockClear()
    await draw(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: runs, onClose }))
    expect(transcript).toHaveBeenCalledTimes(1)
    for (let turn = 0; turn < 2; turn++) await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(transcript).toHaveBeenCalledTimes(reads)
  })

  it('only a chat that takes an answer is laid out as a chat', async () => {
    await drawChat()
    expect(dialog().classList.contains('transcript--chat')).toBe(true)
    await draw(createElement(TranscriptWindow, { key: 'read', sessionId: 'session-1', account: null, live: true, onClose }))
    expect(dialog().classList.contains('transcript--chat')).toBe(false)
  })

  it.each([['a title to rename', { rename: async (name: string) => name }], ['a title to read', {}]])('a starting chat keeps the title it opened with until its first message is in the transcript: %s', async (_name, head) => {
    tick(50)
    transcript.mockResolvedValue({ lines: [], turn: null })
    const first: FeedLine = { kind: 'prompt', at, text: 'Sort the shelves' }
    const named = (title: string) => draw(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, task: { key: 'chat-1', title }, initialPrompt: first, foot: () => null, onClose, ...head }))
    const title = () => host.querySelector('.transcript__title')!.textContent
    await named('New chat')
    await named('Shelves')
    expect(title()).toBe('New chat')
    transcript.mockResolvedValue({ lines: [first], turn: null })
    await act(async () => changed())
    expect(title()).toBe('Shelves')
  })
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
