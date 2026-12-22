// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import { ChatFeed } from './chatFeed.js'
import type { CommandTextHandle } from './CommandText.js'
import { ComposerBox } from './ComposerBox.js'
import type { ReplyBlock } from './replyBlocks.js'
import type { RepliesHandle } from './useReplies.js'

vi.mock('./DictateButton.js', () => ({ DictateButton: () => null }))

const FEED = new DOMRect(0, 60, 1000, 600)
const FIELD = new DOMRect(100, 700, 800, 50)
const LINE = new DOMRect(100, 400, 200, 20)
const WIDTH = 330
/** What the window has round its field; a line of the field is 22 px. */
const FRAME = 80
const SCREEN = 800
/** Over the quoted line by the lower edge, centred on it and kept in the feed. */
const AT_QUOTE = { left: '35px', top: 'auto', bottom: `${SCREEN - 394}px`, side: 'above' }
const UNDER_QUOTE = { left: '35px', top: '146px', bottom: 'auto', side: 'below' }
const OVER_FIELD = { left: '100px', top: 'auto', bottom: `${SCREEN - 694}px`, side: 'above' }

let root: Root
let host: HTMLElement
let feed: HTMLElement
let blocks: ReplyBlock[]
let redraw: () => void
let quoted: DOMRect
/** The height the field's text takes by itself, and what a running glide shows in its place. */
let text: number
let shown: number | null
let glides: Keyframe[][]
let still: boolean
const replies = createRef<RepliesHandle>()
const reveal = vi.fn()
const sent = vi.fn()

beforeEach(() => {
  quoted = LINE
  text = 22
  shown = null
  glides = []
  still = false
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: still && query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [quoted] as unknown as DOMRectList)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(WIDTH)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const inner = shown ?? text
    return this.classList.contains('reply-editor') ? inner + FRAME : inner
  })
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(SCREEN)
  HTMLElement.prototype.animate = function (frames: Keyframe[]) {
    glides.push(frames)
    shown = parseFloat(String(frames[0]!.height))
    return { cancel: () => void (shown = null), onfinish: null }
  } as never
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === feed) return FEED
    return this.matches('.reply-editor, .reply-editor__field') ? new DOMRect(0, 0, WIDTH, this.offsetHeight) : FIELD
  })
  Object.defineProperties(HTMLElement.prototype, {
    showPopover: { configurable: true, writable: true, value() {} },
    hidePopover: { configurable: true, writable: true, value() {} },
  })
  reveal.mockReset()
  sent.mockReset()
  blocks = []
  feed = document.body.appendChild(document.createElement('div'))
  feed.innerHTML = '<ol><li data-at="10:00"><p>Run the tests first.</p></li><li data-at="10:05"><p>The counter is late.</p></li></ol>'
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
  Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function show(start: ReplyBlock[] = []) {
  const command = createRef<CommandTextHandle>()
  const access = { list: { current: feed }, reveal }
  const files: File[] = []
  const nothing = () => {}
  let put: (next: (now: ReplyBlock[]) => ReplyBlock[]) => void = nothing
  const onKeep = (block: ReplyBlock) => put((now) => (now.some((each) => each.id === block.id) ? now.map((each) => (each.id === block.id ? block : each)) : [...now, block]))
  const onDrop = (id: string) => put((now) => now.filter((each) => each.id !== id))
  function Chat() {
    const [now, set] = useState(start)
    const [, turn] = useState(0)
    put = set
    redraw = () => turn((count) => count + 1)
    blocks = now
    return createElement('form', { onSubmit: (event) => { event.preventDefault(); sent(now) } },
      createElement(ChatFeed.Provider, { value: access },
        createElement(ComposerBox, { command, text: '', files, sending: false, rows: 2, onText: nothing, onFiles: nothing, onAttach: nothing, sendOff: false, replies: { blocks: now, onKeep, onDrop, handle: replies } })))
  }
  await act(async () => root.render(createElement(Chat)))
}

/** "Reply" pressed at the selected paragraph of the feed. */
async function select(index: number) {
  const node = feed.querySelectorAll('p')[index]!.firstChild as Text
  const range = document.createRange()
  range.selectNodeContents(node)
  await act(async () => replies.current!.open({ text: node.data, range }))
}
const window = () => host.querySelector<HTMLElement>('.reply-editor')
const area = () => host.querySelector<HTMLTextAreaElement>('.reply-editor__text')!
const field = () => host.querySelector<HTMLTextAreaElement>('.chat__text')!
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.chat__reply-open')]
const place = () => {
  const { style, dataset } = window()!
  return { left: style.left, top: style.top, bottom: style.bottom, side: dataset.side }
}
const rows = () => window()!.style.getPropertyValue('--reply-rows')
/** Past React's own setter, which would take the new value for one it has seen. */
const write = (words: string) => Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area(), words)
const type = (words: string) => act(async () => {
  write(words)
  area().dispatchEvent(new Event('input', { bubbles: true }))
})
async function press(key: string, more: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
  await act(async () => void area().dispatchEvent(event))
  return event
}
const block = (id: string, quote: string, reply: string, at = '10:00'): ReplyBlock => ({ id, kind: 'text', quote, reply, place: { at, start: 0 } })

describe('a new reply', () => {
  it('opens at the selection with the focus in its field, and Enter makes it a block, nothing sent', async () => {
    await show()
    await select(0)
    expect(document.activeElement).toBe(area())
    expect(place()).toEqual(AT_QUOTE)
    await type('Why first?')
    await press('Enter')
    expect(window()).toBeNull()
    expect(blocks).toEqual([{ id: expect.any(String), kind: 'text', quote: 'Run the tests first.', reply: 'Why first?', place: { at: '10:00', start: 0 } }])
    expect(document.activeElement).toBe(field())
    expect(field().value).toBe('')
    expect(sent).not.toHaveBeenCalled()
  })

  it('goes with the whole message by Ctrl+Enter', async () => {
    await show([block('a', 'The counter is late.', 'Fix it', '10:05')])
    await select(0)
    await type('Why first?')
    await press('Enter', { ctrlKey: true })
    expect(sent).toHaveBeenCalledOnce()
    expect(sent.mock.calls[0]![0].map((each: ReplyBlock) => each.reply)).toEqual(['Fix it', 'Why first?'])
  })

  it('is kept by Escape once it has words, and Escape closes nothing else', async () => {
    await show()
    await select(0)
    await type('Half a tho')
    const heard = vi.fn()
    document.addEventListener('keydown', heard)
    const event = await press('Escape')
    document.removeEventListener('keydown', heard)
    expect(event.defaultPrevented).toBe(true)
    expect(heard).not.toHaveBeenCalled()
    expect(window()).toBeNull()
    expect(blocks.map((each) => each.reply)).toEqual(['Half a tho'])
    await select(1)
    await press('Escape')
    expect(blocks).toHaveLength(1)
  })

  it('is a quote alone when Enter comes with no words', async () => {
    await show()
    await select(1)
    await press('Enter')
    expect(blocks.map(({ quote, reply }) => [quote, reply])).toEqual([['The counter is late.', '']])
    expect(buttons()[0]!.textContent).toBe('The counter is late.')
  })

  it('stays with its text while the feed is drawn anew and the selection is gone', async () => {
    await show()
    await select(0)
    write('Typed, its event still to come')
    await act(async () => {
      document.getSelection()!.removeAllRanges()
      redraw()
    })
    expect(area().value).toBe('Typed, its event still to come')
  })

  it('is kept by a press elsewhere on the page', async () => {
    await show()
    await select(0)
    await type('Why first?')
    await act(async () => void feed.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
    expect(window()).toBeNull()
    expect(blocks.map((each) => each.reply)).toEqual(['Why first?'])
  })
})

describe('the window as its text grows', () => {
  const grow = async (height: number) => {
    text = height
    await type('x'.repeat(height))
  }
  const scrolled = () => act(async () => {
    feed.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })

  it('keeps its side and its edge at the quote, and has its lines counted by the room there', async () => {
    quoted = new DOMRect(100, 255, 200, 20)
    await show()
    await select(0)
    const start = place()
    expect(start.side).toBe('above')
    expect(rows()).toBe('4')
    await grow(110)
    await scrolled()
    expect(place()).toEqual(start)
    expect(rows()).toBe('4')
  })

  it('changes the side when the quote has moved', async () => {
    await show()
    await select(0)
    expect(place()).toEqual(AT_QUOTE)
    quoted = new DOMRect(100, 120, 200, 20)
    await scrolled()
    expect(place()).toEqual(UNDER_QUOTE)
  })

  it('glides to the new height, on from where a running glide got to, and back', async () => {
    await show()
    await select(0)
    await type('one line')
    expect(glides).toEqual([])
    await grow(44)
    shown = 30
    await grow(66)
    shown = 60
    await grow(22)
    expect(glides).toEqual([[22, 44], [30, 66], [60, 22]].map((pair) => pair.map((height) => ({ height: `${height}px` }))))
  })

  it('takes its height at once with reduced motion', async () => {
    still = true
    await show()
    await select(0)
    await grow(44)
    expect(glides).toEqual([])
  })
})

describe('a block', () => {
  const two = () => [block('a', 'Run the tests first.', 'Why first?'), block('b', 'The counter is late.', 'Fix it', '10:05')]

  it('opens at its quote, which the feed brings into view, and changes in its place', async () => {
    await show(two())
    await act(async () => buttons()[0]!.click())
    expect(area().value).toBe('Why first?')
    expect(place()).toEqual(AT_QUOTE)
    expect(reveal).toHaveBeenCalledOnce()
    await type('Why now?')
    await press('Enter')
    expect(blocks.map(({ id, reply }) => [id, reply])).toEqual([['a', 'Why now?'], ['b', 'Fix it']])
  })

  it('opens over the field when its quote is not in the feed', async () => {
    await show([block('a', 'Words that left the feed', 'Why?')])
    await act(async () => buttons()[0]!.click())
    expect(place()).toEqual(OVER_FIELD)
    expect(reveal).not.toHaveBeenCalled()
    await type('Why so?')
    await press('Escape')
    expect(blocks[0]!.reply).toBe('Why so?')
    expect(document.activeElement).toBe(buttons()[0])
  })

  it('goes by its cross from the keyboard, the focus on the next block and at last in the field', async () => {
    await show(two())
    const cross = () => host.querySelector<HTMLButtonElement>(`[aria-label="${t.session.chat.selection.drop(blocks[0]!.reply)}"]`)!
    await act(async () => cross().click())
    expect(blocks.map((each) => each.id)).toEqual(['b'])
    expect(document.activeElement).toBe(buttons()[0])
    await act(async () => cross().click())
    expect(blocks).toEqual([])
    expect(document.activeElement).toBe(field())
  })

  it('goes with its open window by the bin', async () => {
    await show(two())
    await act(async () => buttons()[1]!.click())
    await act(async () => window()!.querySelector<HTMLButtonElement>(`[aria-label="${t.session.chat.selection.remove}"]`)!.click())
    expect(window()).toBeNull()
    expect(blocks.map((each) => each.id)).toEqual(['a'])
  })
})
