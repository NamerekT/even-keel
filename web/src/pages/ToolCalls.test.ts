// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { CallIo } from '../../../src/sessions/callIo.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { CallSources, type CallSource } from './CallBody.js'
import { ToolGroup } from './ToolCalls.js'
import { ChecksContext, type FeedChecks } from './checkRuns.js'
import { CommandStopContext } from './CommandStop.js'
import { TabHost } from './liveTabs.js'
import type { Call } from './toolGroups.js'
import type { TranscriptMedia } from './transcriptMedia.js'
import { ChatPanelOpen } from './useChatPanel.js'
import sheet from './callBody.css?raw'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const media: TranscriptMedia = { items: [], keys: [], byTool: new Map(), byFile: new Map(), byShare: new Map() }
const call = (line: FeedLine): Call => ({ line, failure: null })
const commit = call({ at: '2026-11-29T18:47:00Z', kind: 'tool', tool: 't1', name: 'Bash', subject: 'Commit the task’s work', text: 'Bash Commit', detail: 'git commit -q' })
const comment = call({ at: '2026-11-29T18:47:05Z', kind: 'tool', tool: 't2', name: 'mcp__plugin_tasks_tasks__task_comment', text: 'plugin_tasks_tasks task_comment ABC-5' })

const render = (calls: Call[], checks: FeedChecks = {}) =>
  act(async () => root.render(createElement(ChecksContext.Provider, { value: checks }, createElement(ToolGroup, { calls, media, onOpen: () => {} }))))
const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
const click = (button: HTMLButtonElement) => act(async () => button.click())

describe('the pages of the browser (BTN-2221)', () => {
  const page = (id: string, does: 'open' | 'act', extra: object) => call({ at: '2026-11-29T18:47:00Z', kind: 'tool', tool: id, name: `mcp__browser__tab_${does}`, text: does, page: { does, tab: 'main', ...extra } })
  const calls = [page('p1', 'open', { url: 'http://localhost:4761/cart' }), page('p2', 'act', { steps: ['click', 'type', 'type'] })]
  const open = vi.fn()
  const show = (session: string | null) =>
    act(async () =>
      root.render(
        createElement(ChatPanelOpen.Provider, { value: open }, createElement(TabHost.Provider, { value: session === null ? null : { session, chat: 'ABC/ABC-5', onHub: true } }, createElement(ToolGroup, { calls, media, onOpen: () => {} }))),
      ),
    )

  it('stands under the folded calls as a card that opens the tab', async () => {
    await show('s-1')
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('false')
    const card = host.querySelector<HTMLButtonElement>('.page-card')!
    expect(card.textContent).toContain('localhost:4761/cart')
    await click(card)
    expect(open).toHaveBeenCalledWith({ kind: 'page', ref: 'main', title: 'localhost:4761', url: 'http://localhost:4761/cart' })
  })

  // The line sticks within the box it shares with its fold, so it never rides over what stands under it (BTN-2751).
  it("keeps the group's line in a box of its own calls, apart from the cards and the background calls", async () => {
    const stops = { calls: new Map([['p2', { tool: 'p2', background: 'b1' }]]), stopping: new Set<string>(), stop: () => {}, inTurn: null }
    await act(async () =>
      root.render(createElement(CommandStopContext.Provider, { value: stops }, createElement(TabHost.Provider, { value: { session: 's-1', chat: 'ABC/ABC-5', onHub: true } }, createElement(ToolGroup, { calls, media, onOpen: () => {} })))),
    )
    const box = host.querySelector('.tools__head')!.parentElement!
    expect(host.querySelectorAll('.page-card, [data-call="p2"]')).toHaveLength(2)
    expect(box.querySelector('.page-card, [data-call]')).toBeNull()
    await click(toggles()[0]!)
    expect(box.querySelector('[data-call="p1"]')).not.toBeNull()
    expect(box.querySelector('.page-card')).toBeNull()
  })

  it('says each step in words', async () => {
    await show('s-1')
    await click(toggles()[0]!)
    expect([...host.querySelectorAll('.tools__text')].map((each) => each.textContent)).toEqual(expect.arrayContaining(['Opened localhost:4761/cart', 'On the page: pressed, typed 2×']))
  })

  it('has no card in a transcript that is only read', async () => {
    await show(null)
    expect(host.querySelector('.page-card')).toBeNull()
  })
})

describe('ToolGroup', () => {
  it('stays open with the call opened while the group was one call when a second call joins it', async () => {
    await render([commit])
    await click(toggles()[0]!)
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('true')
    await render([commit, comment])
    const [group, first] = toggles()
    expect(group!.getAttribute('aria-expanded')).toBe('true')
    expect(first!.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('.call-io pre')?.textContent).toBe('git commit -q')
  })

  it("reads an opened call's input and output once, and shows a read's lines with their numbers", async () => {
    const read = call({ at: '2026-11-29T18:47:00Z', kind: 'tool', tool: 't3', name: 'Read', subject: 'C:\\repo\\web\\a.css', text: 'Read a.css', range: { from: 7, to: 8 } })
    const load = vi.fn(async () => ({ input: { file_path: 'C:\\repo\\web\\a.css' }, output: '     7→.a {\n     8→}' }))
    await act(async () => root.render(createElement(CallSources.Provider, { value: { load, workdir: 'C:/repo', live: true } }, createElement(ToolGroup, { calls: [read], media, onOpen: () => {} }))))
    expect(host.querySelector('.call-path__folder')?.textContent).toBe('web/')
    expect(host.querySelector('.tools__range')?.textContent).toBe('lines 7–8')
    expect(load).not.toHaveBeenCalled()
    await click(toggles()[0]!)
    expect(load).toHaveBeenCalledWith('t3', { subject: 'C:\\repo\\web\\a.css' })
    expect([...host.querySelectorAll('.call-io__num')].map((each) => each.textContent)).toEqual(['7', '8'])
    expect([...host.querySelectorAll('.call-io__code')].map((each) => each.textContent)).toEqual(['.a {', '}'])
  })

  it('folds into its line when the lone call was left closed', async () => {
    await render([commit])
    await render([commit, comment])
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('false')
  })

  it('folds again when the lone call was opened and closed before the second call', async () => {
    await render([commit])
    await click(toggles()[0]!)
    await click(toggles()[0]!)
    await render([commit, comment])
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('call time (BTN-2080)', () => {
  const test = call({ at: '2026-11-29T18:47:00Z', kind: 'tool', tool: 't3', name: 'Bash', subject: 'Run the tests', text: 'Bash Run', detail: 'npm test', took: 95_000 })
  const read = call({ at: '2026-11-29T18:48:00Z', kind: 'tool', tool: 't4', name: 'Read', subject: 'C:/w/a.ts', text: 'Read a.ts', took: 4_000 })
  const build: Call = { ...commit, line: { ...commit.line, took: 12_000 } }
  const checks: FeedChecks = { 'npm test': { kinds: ['test'], parts: [] } }
  const times = () => [...host.querySelectorAll('.tools__took')].map((node) => node.textContent)

  it('shows the time of a check call only', async () => {
    await render([test], checks)
    expect(times()).toEqual(['1:35'])
    await render([read], checks)
    expect(times()).toEqual([])
    await render([build], checks)
    expect(times()).toEqual([])
  })

  it('shows no time on a check call before the checks came', async () => {
    await render([test])
    expect(times()).toEqual([])
  })

  it('shows no summed time on a group', async () => {
    await render([test, read], checks)
    expect(times()).toEqual([])
    await click(toggles()[0]!)
    expect(times()).toEqual(['1:35'])
  })
})

describe('a picture read and the path of a file call (BTN-2081)', () => {
  const picture = call({ at: '2026-12-10T20:46:00Z', kind: 'tool', tool: 't5', name: 'Read', subject: 'C:/repo/.temp/inbox/paste.png', text: 'Read paste.png' })
  const source = (load = vi.fn(async () => null)) => ({ load, workdir: 'C:/repo', live: true })
  const renderWith = (calls: Call[], value = source()) =>
    act(async () => root.render(createElement(CallSources.Provider, { value }, createElement(ToolGroup, { calls, media, onOpen: () => {} }))))
  const copyButton = () => host.querySelector<HTMLButtonElement>('.tools__copy button')
  const writeText = vi.fn(() => Promise.resolve())

  beforeEach(() => {
    Object.defineProperties(HTMLElement.prototype, {
      showPopover: { configurable: true, value() {} },
      hidePopover: { configurable: true, value() {} },
    })
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    writeText.mockClear()
  })

  it('does not open a read of a picture: its output is the picture itself', async () => {
    await renderWith([picture])
    expect(toggles()).toEqual([])
    expect(host.querySelector('.ui-fold__caret')).toBeNull()
    expect(host.querySelector('.tools__text')?.textContent).toContain('paste.png')
  })

  it('still opens a read of a picture that failed, to show its error', async () => {
    await renderWith([{ ...picture, failure: 'File does not exist.' }])
    expect(toggles()).toHaveLength(1)
  })

  it("copies a file call's whole path and shows the check for 2 s", async () => {
    vi.useFakeTimers()
    try {
      await renderWith([picture])
      expect(copyButton()?.getAttribute('aria-label')).toBe('Copy path')
      await act(async () => copyButton()!.click())
      expect(writeText).toHaveBeenCalledWith('C:/repo/.temp/inbox/paste.png')
      expect(copyButton()?.getAttribute('aria-label')).toBe('Path copied')
      await act(async () => vi.advanceTimersByTime(2_000))
      expect(copyButton()?.getAttribute('aria-label')).toBe('Copy path')
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives the copy button to reads and edits only', async () => {
    const edit = call({ at: '2026-12-10T20:47:00Z', kind: 'tool', tool: 't6', name: 'Edit', subject: 'C:/repo/a.ts', text: 'Edit a.ts' })
    await renderWith([edit])
    expect(copyButton()).not.toBeNull()
    await renderWith([commit])
    expect(copyButton()).toBeNull()
  })

  it('has no copy button without the clipboard', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
    await renderWith([picture])
    expect(copyButton()).toBeNull()
  })
})

describe('loading an opened call (BTN-2081)', () => {
  const read = call({ at: '2026-12-10T20:46:00Z', kind: 'tool', tool: 't7', name: 'Read', subject: 'C:/repo/a.ts', text: 'Read a.ts' })
  const run = call({ ...commit.line, took: 1_000 })
  const pending = () => ({ load: () => new Promise<null>(() => {}), workdir: 'C:/repo', live: true })
  const open = async (target: Call) => {
    await act(async () => root.render(createElement(CallSources.Provider, { value: pending() }, createElement(ToolGroup, { calls: [target], media, onOpen: () => {} }))))
    await click(toggles()[0]!)
  }

  it('shows one bar, the height of one line of output', async () => {
    await open(read)
    expect(host.querySelectorAll('.call-io__skeleton .call-io__bar')).toHaveLength(1)
  })

  it("keeps a command's output caption over its loading bar, so the caption does not push the feed when the output comes", async () => {
    await open(run)
    const part = host.querySelector('.call-io__skeleton')!.closest('.call-io__part')
    expect(part?.querySelector('.call-io__label')?.textContent).toBe('Output')
  })
})

describe('an opened call that is still running (BTN-2127)', () => {
  const run = call({ ...commit.line, tool: 't9' })
  const ended: Call = { ...run, line: { ...run.line, took: 4_000 } }
  const input = { command: 'git commit -q' }
  const labels = () => [...host.querySelectorAll('.call-io__label')].map((node) => node.firstChild?.textContent)
  const waiting = () => host.querySelector('.call-io__waiting')?.textContent
  let answers: ((io: CallIo | null) => void)[]
  let load: Mock<CallSource['load']>
  let value: CallSource
  const show = (calls: Call[]) =>
    act(async () => root.render(createElement(CallSources.Provider, { value }, createElement(ToolGroup, { calls, media, onOpen: () => {} }))))
  const answer = (io: CallIo | null) => act(async () => answers.shift()!(io))

  beforeEach(() => {
    answers = []
    load = vi.fn(() => new Promise<CallIo | null>((resolve) => answers.push(resolve)))
    value = { load, workdir: null, live: true }
  })

  it('keeps its output block, saying there is no output yet, until the read after its end', async () => {
    await show([run])
    await click(toggles()[0]!)
    expect(labels()).toEqual(['Command', 'Output'])
    await answer({ input })
    expect(labels()).toEqual(['Command', 'Output'])
    expect(waiting()).toBe('No output yet')
    expect(host.querySelector('.call-io__skeleton')).toBeNull()

    await show([ended])
    expect(waiting()).toBe('No output yet')
    await answer({ input, output: 'done' })
    expect(waiting()).toBeUndefined()
    expect([...host.querySelectorAll('.call-io pre')].at(-1)?.textContent).toBe('done')
  })

  it('drops the block once the call ended without output', async () => {
    await show([run])
    await click(toggles()[0]!)
    await answer({ input })
    await show([ended])
    await answer({ input })
    expect(labels()).toEqual(['Command'])
  })

  it('waits for nothing in a session that has ended', async () => {
    value = { ...value, live: false }
    await show([run])
    await click(toggles()[0]!)
    await answer({ input })
    expect(labels()).toEqual(['Command'])
  })

  it('waits for the output of a call of another kind too', async () => {
    const mcp = call({ ...comment.line, tool: 't10' })
    await show([mcp])
    await click(toggles()[0]!)
    await answer({ input: { key: 'ABC-5' } })
    expect(labels()).toEqual(['Parameters', 'Result'])
    expect(waiting()).toBe('No output yet')
  })

  it('stays the same block, read once and focused, when a second call joins it into a group', async () => {
    await show([run])
    await click(toggles()[0]!)
    await answer({ input, output: 'line 1\nline 2' })
    const body = host.querySelector('.call-io')!
    const toggle = toggles()[0]!
    toggle.focus()
    await show([run, comment])
    expect(toggles()).toHaveLength(3)
    expect(host.querySelector('.call-io')).toBe(body)
    expect(toggles()[1]).toBe(toggle)
    expect(document.activeElement).toBe(toggle)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('turns a closed lone call into a closed group at once, with no fold left to close', async () => {
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getAnimations')
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', { configurable: true, value: () => [{ finished: new Promise(() => {}) }] })
    try {
      await show([run])
      await show([run, comment])
      expect(toggles()).toHaveLength(1)
      expect(host.querySelectorAll('[data-call]')).toHaveLength(0)
    } finally {
      if (own === undefined) delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations
      else Object.defineProperty(HTMLElement.prototype, 'getAnimations', own)
    }
  })
})

describe('an opened call glides to its loaded output (BTN-2101)', () => {
  const read = call({ at: '2026-12-11T13:30:00Z', kind: 'tool', tool: 't8', name: 'Read', subject: 'C:/repo/b.ts', text: 'Read b.ts' })
  const body = () => host.querySelector<HTMLElement>('.call-io')!

  beforeEach(() => {
    // A browser observes an element's size at once; the body is one line high with its skeleton, taller with the output.
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly heard: () => void) {}
      observe() { this.heard() }
      disconnect() {}
    })
    // As a browser lays it out: a read commits the style, and a height set over another set one starts a transition
    // that stands at the old height until frames pass; from no height of its own it jumps.
    const committed = new WeakMap<HTMLElement, { height: string; shown: number }>()
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('call-io')) return 0
        const height = this.style.height
        const before = committed.get(this)
        const shown =
          height === '' ? (this.querySelector('.call-io__skeleton') !== null ? 34 : 200)
          : before !== undefined && before.height !== '' ? before.shown
          : Number.parseFloat(height)
        committed.set(this, { height, shown })
        return shown
      },
    })
  })
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  afterEach(() => {
    if (own === undefined) delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight
    else Object.defineProperty(HTMLElement.prototype, 'offsetHeight', own)
  })

  it('glides from the skeleton line to the output read later instead of jumping', async () => {
    let answer: (io: { output: string }) => void = () => {}
    const load = () => new Promise<{ output: string }>((resolve) => (answer = resolve))
    await act(async () => root.render(createElement(CallSources.Provider, { value: { load, workdir: 'C:/repo', live: true } }, createElement(ToolGroup, { calls: [read], media, onOpen: () => {} }))))
    await click(toggles()[0]!)
    expect(body().querySelector('.call-io__skeleton')).not.toBeNull()
    expect(body().dataset.gliding).toBeUndefined()
    await act(async () => answer({ output: '     1→a\n     2→b' }))
    expect(body().querySelector('.call-io__skeleton')).toBeNull()
    expect(body().dataset.gliding).toBe('')
    expect(body().style.height).toBe('200px')
    const ended = new Event('transitionend')
    Object.defineProperty(ended, 'propertyName', { value: 'height' })
    await act(async () => void body().dispatchEvent(ended))
    expect(body().dataset.gliding).toBeUndefined()
    expect(body().style.height).toBe('')
  })
})

describe('the loading block and a line of output share one height (BTN-2081)', () => {
  const rule = (selector: string) => {
    const text = sheet.replaceAll('\r\n', '\n')
    const at = text.indexOf(`${selector} {`)
    expect(at, selector).toBeGreaterThanOrEqual(0)
    return text.slice(at, text.indexOf('}', at))
  }

  it('takes its font, leading and vertical padding from the same variables as the output box, one line high', () => {
    const box = rule('.ui-code.call-io__box .ui-code__text')
    const skeleton = rule('.call-io__skeleton,\n.call-io__waiting')
    for (const each of [box, skeleton]) {
      expect(each).toMatch(/font: var\(--text-13\) \/ var\(--call-io-leading\) var\(--mono\)/)
      expect(each).toMatch(/padding-block: var\(--call-io-pad\)|padding: var\(--call-io-pad\) /)
    }
    expect(skeleton).toMatch(/height: 1lh/)
    expect(skeleton).toMatch(/box-sizing: content-box/)
  })
})
