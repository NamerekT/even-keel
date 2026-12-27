// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import { ChatFeed } from './chatFeed.js'
import { ChatPlaces, ChatPlacesLink, type MarkSpot } from './chatPlaces.js'
import type { CommandTextHandle } from './CommandText.js'
import { ComposerBox } from './ComposerBox.js'
import { fileBlock, mediaBlock, placeBlock } from './placeBlock.fixture.js'
import type { ReplyBlock } from './replyBlocks.js'
import { ChatPanelOpen } from './useChatPanel.js'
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
const openTab = vi.fn()
let places: ChatPlaces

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
  openTab.mockReset()
  places = new ChatPlaces()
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
      createElement(ChatPanelOpen.Provider, { value: openTab },
      createElement(ChatPlacesLink.Provider, { value: places },
      createElement(ChatFeed.Provider, { value: access },
        createElement(ComposerBox, { command, text: '', files, sending: false, rows: 2, onText: nothing, onFiles: nothing, onAttach: nothing, sendOff: false, replies: { blocks: now, onKeep, onDrop, handle: replies } })))))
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
/** In the whole page: a remark's window is not inside the chat. */
const window = () => document.querySelector<HTMLElement>('.reply-editor')
const area = () => document.querySelector<HTMLTextAreaElement>('.reply-editor__text')!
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
    expect(blocks).toMatchObject([{ id: expect.any(String), kind: 'text', quote: 'Run the tests first.', reply: 'Why first?', place: { at: '10:00', start: 0 } }])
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

describe('a remark to a place of a page (BTN-2222)', () => {
  const PAGE = new DOMRect(1000, 60, 800, 600)
  const AT_PLACE = { left: '1075px', top: 'auto', bottom: `${SCREEN - 394}px`, side: 'above' }
  let spots: Map<string, MarkSpot>
  const asked = vi.fn()
  const stands = (y = 400, seen = true): MarkSpot => ({ box: new DOMRect(1200, y, 80, 30), seen })
  const tab = (ref = 'main') => act(async () => void places.setTab({ ref, over: () => false, where: (id) => spots.get(id), view: () => PAGE, show: asked }))
  const moves = (id: string, to: MarkSpot) => act(async () => {
    spots.set(id, to)
    places.moved()
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  const pick = (id: string) => act(async () => {
    spots.set(id, stands())
    places.field!.start(placeBlock(id, ''))
  })
  const marks = () => places.field!.marks.map(({ id, n }) => [id, n])

  beforeEach(() => {
    spots = new Map()
    asked.mockReset()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:shot', revokeObjectURL: () => {} }))
  })

  it('is written at its place under its number, and becomes a block among the others', async () => {
    await show([block('q', 'The counter is late.', 'Fix it', '10:05')])
    await tab()
    await pick('a')
    expect(place()).toEqual(AT_PLACE)
    expect(area().placeholder).toBe('Your remark to this place')
    expect(window()!.querySelector('.place-number')!.textContent).toBe('1')
    expect(marks()).toEqual([['a', 1]])
    await type('Move it left')
    await press('Enter')
    await pick('b')
    await press('Enter')
    expect(blocks.map(({ kind, reply }) => [kind, reply])).toEqual([['text', 'Fix it'], ['place', 'Move it left'], ['place', '']])
    expect(buttons().map((each) => each.textContent)).toEqual(['Fix it', '1Move it left', '2Pay'])
  })

  it('leaves no mark when it is given up with no words', async () => {
    await show()
    await tab()
    await pick('a')
    await press('Escape')
    expect([blocks, marks()]).toEqual([[], []])
  })

  it('has the numbers counted anew once one is dropped', async () => {
    await show([placeBlock('a', 'One'), block('q', 'The counter is late.', 'Fix it'), placeBlock('b', 'Two')])
    expect(marks()).toEqual([['a', 1], ['b', 2]])
    await act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="${t.session.chat.selection.drop('One')}"]`)!.click())
    expect(marks()).toEqual([['b', 1]])
    expect(buttons().map((each) => each.textContent)).toEqual(['Fix it', '1Two'])
  })

  it('goes with its place as the page moves', async () => {
    await show()
    await tab()
    await pick('a')
    await moves('a', stands(500))
    expect(place().bottom).toBe(`${SCREEN - 494}px`)
  })

  it('opens from its block once the page has scrolled to the place, from its mark at once, and closes by a second press', async () => {
    await show([placeBlock('a', 'One')])
    await tab()
    spots.set('a', stands(2_000, false))
    await act(async () => buttons()[0]!.click())
    expect(asked).toHaveBeenCalledExactlyOnceWith('a')
    expect(window()).toBeNull()
    await moves('a', stands())
    expect(place()).toEqual(AT_PLACE)
    expect(area().value).toBe('One')
    await act(async () => places.field!.open('a'))
    expect(window()).toBeNull()
    await act(async () => places.field!.open('a'))
    expect(area().value).toBe('One')
    expect(asked).toHaveBeenCalledOnce()
  })

  it('opens its tab first when another one is on view', async () => {
    await show([placeBlock('a', 'One')])
    await tab('docs')
    await act(async () => buttons()[0]!.click())
    expect(openTab).toHaveBeenCalledExactlyOnceWith({ kind: 'page', ref: 'main', title: 'Cart', url: 'http://localhost:4761/cart' })
    expect(window()).toBeNull()
    spots.set('a', stands())
    await tab()
    expect(place()).toEqual(AT_PLACE)
  })

  it('opens over the field with its picture when the place is gone, and goes back to it when it returns', async () => {
    await show([placeBlock('a', 'One')])
    await tab()
    spots.set('a', { box: null, seen: false })
    await act(async () => buttons()[0]!.click())
    expect(place()).toEqual(OVER_FIELD)
    expect(window()!.textContent).toContain('This place is no longer on the page.')
    expect(window()!.querySelector('img')!.getAttribute('src')).toBe('blob:shot')
    await moves('a', stands())
    expect(place()).toEqual(AT_PLACE)
    expect(window()!.querySelector('img')).toBeNull()
  })

  it('stays where its place was last seen while the same page has lost it, and says so once opened anew (BTN-2611)', async () => {
    const url = 'http://localhost:4761/cart'
    await show()
    await tab()
    await pick('a')
    await type('Make it wider')
    await moves('a', { ...stands(500), url })
    await moves('a', { box: null, seen: false, url: `${url}#total` })
    expect(place().bottom).toBe(`${SCREEN - 494}px`)
    expect(window()!.textContent).not.toContain('This place is no longer on the page.')
    expect(window()!.querySelector('img')).toBeNull()
    await press('Escape')
    await act(async () => buttons()[0]!.click())
    expect(place()).toEqual(OVER_FIELD)
    expect(window()!.textContent).toContain('This place is no longer on the page.')
  })

  it.each([
    ['its page went to another address', { url: 'http://localhost:4761/pay' }, false],
    ['its tab closed its page', { url: 'http://localhost:4761/cart' }, true],
  ])('goes over the field when %s', async (_, gone, over) => {
    let closed = false
    await show()
    await act(async () => void places.setTab({ ref: 'main', over: () => closed, where: (id) => spots.get(id), view: () => PAGE, show: asked }))
    await pick('a')
    await moves('a', { ...stands(), url: 'http://localhost:4761/cart' })
    closed = over
    await moves('a', { box: null, seen: false, ...gone })
    expect(place()).toEqual(OVER_FIELD)
  })

  describe('of a picture or a video (BTN-2388)', () => {
    const shows = (ref: string, ...pictures: string[]) => act(async () => void places.setTab({ ref, pictures: () => pictures, over: () => false, where: (id) => spots.get(id), view: () => PAGE, show: asked }))
    const words = t.session.chat.selection.media

    it('has its piece and its number on the block, the name and the moment in the window', async () => {
      const film = mediaBlock('a', 'Too fast', 4)
      await show([film])
      await shows(film.on.ref, film.on.ref)
      expect(buttons()[0]!.textContent).toBe('1Too fast')
      expect(buttons()[0]!.querySelector('img')!.getAttribute('src')).toBe('blob:shot')
      spots.set('a', stands())
      await act(async () => buttons()[0]!.click())
      expect(place()).toEqual(AT_PLACE)
      expect(window()!.querySelector('.reply-editor__head')!.textContent).toBe('1motion.webm0:04')
      expect(area().placeholder).toBe(words.placeholder)
    })

    it('opens its closed tab whole, and waits for the picture to load', async () => {
      const picture = mediaBlock('a', 'Darker')
      await show([picture])
      await act(async () => buttons()[0]!.click())
      expect(openTab).toHaveBeenCalledExactlyOnceWith({ kind: 'media', ...picture.tab })
      spots.set('a', { box: null, seen: false, away: true })
      await shows(picture.tab.ref, picture.on.ref)
      expect(window()).toBeNull()
      expect(asked).toHaveBeenCalledExactlyOnceWith('a')
      await moves('a', stands())
      expect(place()).toEqual(AT_PLACE)
    })

    it('is at home in another tab with the same picture', async () => {
      const picture = mediaBlock('a', 'Darker')
      await show([picture])
      await shows('group/1', 'other', picture.on.ref)
      spots.set('a', stands())
      await act(async () => buttons()[0]!.click())
      expect(openTab).not.toHaveBeenCalled()
      expect(place()).toEqual(AT_PLACE)
    })

    it('opens over the field with its piece when the file is gone, and says so', async () => {
      const picture = mediaBlock('a', 'Darker')
      await show([picture])
      await shows(picture.tab.ref, picture.on.ref)
      spots.set('a', { box: null, seen: false })
      await act(async () => buttons()[0]!.click())
      expect(place()).toEqual(OVER_FIELD)
      expect(window()!.textContent).toContain(words.lost)
      expect(window()!.querySelector('img')!.getAttribute('src')).toBe('blob:shot')
    })

    it('has only its piece while another picture or moment is on view: nothing is lost', async () => {
      const picture = mediaBlock('a', 'Darker')
      await show([picture])
      await shows(picture.tab.ref, picture.on.ref)
      spots.set('a', stands())
      await act(async () => buttons()[0]!.click())
      expect(window()!.querySelector('img')).toBeNull()
      await moves('a', { box: null, seen: false, away: true })
      expect(window()!.querySelector('img')).not.toBeNull()
      expect(window()!.textContent).not.toContain(words.lost)
    })
  })

  describe('to the text of a file (BTN-2385)', () => {
    const quoted = fileBlock('a', 'export const LIMIT = 30', 'Why 30?')
    const shows = (ref = quoted.on.ref) => act(async () => void places.setFile({ ref, over: () => false, where: (each) => spots.get(each.id), view: () => PAGE, show: (each) => asked(each.id) }))

    it('has the name and the lines of the file on its block and in its window, and no number', async () => {
      await show([quoted, placeBlock('b', 'Red')])
      await shows()
      expect(buttons().map((each) => each.textContent)).toEqual(['order.ts:12–14Why 30?', '1Red'])
      spots.set('a', stands())
      await act(async () => buttons()[0]!.click())
      expect(place()).toEqual(AT_PLACE)
      expect(window()!.querySelector('.quote-from')!.textContent).toBe('order.ts:12–14')
    })

    it('opens its closed tab, and waits for the text to be scrolled to', async () => {
      await show([quoted])
      await shows('shared/other')
      await act(async () => buttons()[0]!.click())
      expect(openTab).toHaveBeenCalledExactlyOnceWith(quoted.tab)
      spots.set('a', { box: null, seen: false, away: true })
      await shows()
      expect(window()).toBeNull()
      expect(asked).toHaveBeenCalledExactlyOnceWith('a')
      await moves('a', stands())
      expect(place()).toEqual(AT_PLACE)
    })

    it('opens over the field when the text is no longer in the file, and says so', async () => {
      await show([quoted])
      await shows()
      spots.set('a', { box: null, seen: false })
      await act(async () => buttons()[0]!.click())
      expect(place()).toEqual(OVER_FIELD)
      expect(window()!.textContent).toContain(t.session.chat.selection.file.lost)
      expect(window()!.querySelector('.reply-editor__quote')!.textContent).toBe(quoted.quote)
    })

    it("opens over the field at once when a file from the person's device went with its tab", async () => {
      const ref = 'local/1/notes.md'
      await show([{ ...quoted, tab: { kind: 'file', ref, title: 'notes.md' }, on: { ...quoted.on, ref, path: 'notes.md' } }])
      await act(async () => buttons()[0]!.click())
      expect(openTab).not.toHaveBeenCalled()
      expect(place()).toEqual(OVER_FIELD)
    })
  })

  it('is kept by a press on the page, and not closed by one on a mark', async () => {
    await show()
    await tab()
    await pick('a')
    await type('Move it left')
    const mark = document.body.appendChild(document.createElement('button'))
    mark.className = 'live-mark'
    await act(async () => void mark.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
    expect(window()).not.toBeNull()
    await act(async () => void document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
    expect(window()).toBeNull()
    expect(blocks.map((each) => each.reply)).toEqual(['Move it left'])
  })
})
