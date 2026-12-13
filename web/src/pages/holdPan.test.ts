// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { holdPan } from './holdPan.js'

let active: boolean
let release: () => void

beforeEach(() => {
  active = true
  document.body.innerHTML = `
    <header>Head</header>
    <div id="feed" style="overflow-y: auto"><p>Line</p><pre style="overflow-x: auto"><code>code</code></pre></div>
    <div id="strip" style="overflow-x: auto"><img></div>
    <textarea style="overflow-y: auto">draft</textarea>`
  size('#feed', 'Height', 900, 300)
  size('pre', 'Width', 900, 300)
  size('#strip', 'Width', 900, 300)
  size('textarea', 'Height', 40, 40)
  release = holdPan(() => active)
})

afterEach(() => {
  release()
  document.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

const at = (selector: string) => document.querySelector<HTMLElement>(selector)!

function size(selector: string, side: 'Height' | 'Width', content: number, box: number) {
  Object.defineProperty(at(selector), `scroll${side}`, { configurable: true, value: content })
  Object.defineProperty(at(selector), `client${side}`, { configurable: true, value: box })
}

function touch(type: string, target: Element, points: [number, number][], time: number) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) })
  Object.defineProperty(event, 'timeStamp', { value: time })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

/** Whether a finger's drag from the element is kept from the browser. */
function held(selector: string, dx: number, dy: number, { fingers = 1, after = 16 } = {}) {
  const points = (x: number, y: number) => Array.from({ length: fingers }, (_, i): [number, number] => [x + i * 50, y])
  expect(touch('touchstart', at(selector), points(100, 100), 1000)).toBe(false)
  return touch('touchmove', at(selector), points(100 + dx, 100 + dy), 1000 + after)
}

describe('holdPan', () => {
  it('holds a drag where nothing scrolls: the head, a short draft', () => {
    expect(held('header', 0, 20)).toBe(true)
    expect(held('textarea', 0, -20)).toBe(true)
  })

  it('leaves the feed and a long draft to scroll', () => {
    expect(held('#feed p', 0, 20)).toBe(false)
    size('textarea', 'Height', 200, 40)
    expect(held('textarea', 0, -20)).toBe(false)
  })

  it('goes by the direction: a strip scrolls sideways only', () => {
    expect(held('#strip img', 20, 3)).toBe(false)
    expect(held('#strip img', 3, 20)).toBe(true)
  })

  it('scrolls the feed by a drag up over a wide code block', () => {
    expect(held('code', 0, 20)).toBe(false)
    expect(held('code', 20, 0)).toBe(false)
  })

  it('holds a drag in a feed too short to scroll', () => {
    size('#feed', 'Height', 300, 300)
    expect(held('#feed p', 0, 20)).toBe(true)
  })

  it('leaves a pinch alone', () => {
    expect(held('header', 0, 20, { fingers: 2 })).toBe(false)
  })

  it("leaves a selection's handles alone, in the draft and in the feed", () => {
    const field = at('textarea') as HTMLTextAreaElement
    field.focus()
    field.setSelectionRange(0, 3)
    expect(held('textarea', 0, 20)).toBe(false)
    field.setSelectionRange(3, 3)
    field.blur()
    const range = document.createRange()
    range.selectNodeContents(at('#feed p'))
    document.getSelection()!.addRange(range)
    expect(held('header', 0, 20)).toBe(false)
  })

  it('leaves a long press in the draft to move the caret', () => {
    expect(held('textarea', 0, 20, { after: 600 })).toBe(false)
    expect(held('header', 0, 20, { after: 600 })).toBe(true)
  })

  it('goes on holding a slow drag that moved at once', () => {
    expect(held('textarea', 0, 20)).toBe(true)
    expect(touch('touchmove', at('textarea'), [[100, 160]], 1900)).toBe(true)
  })

  it('does nothing while the window is not over the keyboard, nor once released', () => {
    active = false
    expect(held('header', 0, 20)).toBe(false)
    active = true
    release()
    expect(held('header', 0, 20)).toBe(false)
  })
})
