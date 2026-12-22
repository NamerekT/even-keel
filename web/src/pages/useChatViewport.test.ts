// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatViewport } from './useChatViewport.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const SCREEN = 844

/**
 * The visual viewport as Safari on iOS reports it: a keyboard shrinks it and pans it down, the layout viewport stays and
 * scrolls with the page. On iOS 26 (`layoutTop: 0`) the layout viewport stays at the page's top and shrinks too, and
 * `scrollY` is the visible part's offset.
 */
class FakeViewport extends EventTarget {
  height = SCREEN
  offsetTop = 0
  scale = 1
  layoutTop: number | null = null
  get pageTop() {
    return (this.layoutTop ?? scrollY) + this.offsetTop
  }
  move(height: number, offsetTop: number, event?: 'resize' | 'scroll') {
    this.height = height
    this.offsetTop = offsetTop
    if (event) this.dispatchEvent(new Event(event))
  }
}

function Chat() {
  const ref = useRef<HTMLDialogElement>(null)
  useChatViewport(ref, true)
  return createElement('dialog', { ref }, createElement('textarea'), createElement('button', null, 'Close'))
}

let root: Root
let viewport: FakeViewport
let scrollY: number
let innerHeight: number
let scrollTo: ReturnType<typeof vi.fn>

beforeEach(async () => {
  vi.useFakeTimers()
  viewport = new FakeViewport()
  scrollY = 0
  innerHeight = SCREEN
  scrollTo = vi.fn((_x: number, y: number) => (scrollY = y))
  vi.stubGlobal('visualViewport', viewport)
  Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => innerHeight })
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY })
  // An open chat holds the page to the screen's height.
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => SCREEN })
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(Chat)))
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const dialog = () => document.querySelector('dialog')!
const field = () => document.querySelector('textarea')!
const visible = () => ({
  height: dialog().style.getPropertyValue('--chat-visible-height'),
  top: dialog().style.getPropertyValue('--chat-visible-top'),
})
const FULL = { height: '', top: '' }

/** The keyboard slides up: iOS scrolls the page to the field and pans the visual viewport over the keyboard. */
function openKeyboard() {
  field().focus()
  scrollY = 250
  viewport.move(420, 300, 'resize')
}

/** The same on iOS 26: `innerHeight` shrinks with the visual viewport, and `scrollY` is its offset. */
function openKeyboard26() {
  field().focus()
  raiseKeyboard26()
}

/** iOS 26's keyboard coming up with no focus event: a tap on a field that kept the focus after ✓. */
function raiseKeyboard26() {
  viewport.layoutTop = 0
  innerHeight = 420
  scrollY = 300
  viewport.move(420, 300, 'resize')
}

describe('useChatViewport', () => {
  it('fits the window into the visual viewport while the keyboard is up', () => {
    openKeyboard()
    expect(visible()).toEqual({ height: '420px', top: '300px' })
  })

  it('takes the whole screen again when the keyboard closes without a last resize (iOS)', () => {
    openKeyboard()
    field().blur()
    // Mid-animation numbers are all iOS sends; the final ones come with no event.
    viewport.move(640, 120, 'resize')
    viewport.move(SCREEN, 0)
    act(() => vi.advanceTimersByTime(1000))
    expect(visible()).toEqual(FULL)
  })

  it('does not keep numbers read in the middle of the keyboard closing', () => {
    openKeyboard()
    field().blur()
    viewport.move(640, 120, 'resize')
    expect(visible()).toEqual(FULL)
  })

  it('puts back the page scroll Safari moved to show the field', () => {
    openKeyboard()
    field().blur()
    act(() => vi.advanceTimersByTime(1000))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0)
    expect(scrollY).toBe(0)
  })

  it('leaves the page scroll alone when nothing moved it', () => {
    field().focus()
    viewport.move(420, 300, 'resize')
    field().blur()
    act(() => vi.advanceTimersByTime(1000))
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('leaves the scroll Safari made to show the field while the keyboard is up', () => {
    openKeyboard()
    act(() => vi.advanceTimersByTime(1000))
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scrollY).toBe(250)
  })

  it('catches the keyboard settling after it opened without another event', () => {
    field().focus()
    viewport.move(600, 100, 'resize')
    viewport.move(420, 300)
    act(() => vi.advanceTimersByTime(1000))
    expect(visible()).toEqual({ height: '420px', top: '300px' })
  })

  it('follows the page scrolling under an open keyboard', () => {
    openKeyboard()
    viewport.move(420, 180)
    window.dispatchEvent(new Event('scroll'))
    expect(visible()).toEqual({ height: '420px', top: '180px' })
  })

  it('marks the keyboard closed when Back hides it and the field keeps the focus (Android)', () => {
    openKeyboard()
    viewport.move(SCREEN, 0, 'resize')
    expect(dialog().dataset.keyboardClosed).toBe('')
    expect(visible()).toEqual({ height: `${SCREEN}px`, top: '0px' })
  })

  describe('a drag where nothing scrolls', () => {
    const drag = () => {
      const button = document.querySelector('button')!
      const fire = (type: string, clientY: number) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'touches', { value: [{ clientX: 100, clientY }] })
        button.dispatchEvent(event)
        return event.defaultPrevented
      }
      fire('touchstart', 100)
      return fire('touchmove', 130)
    }

    it('does not pan the window while the keyboard is up', () => {
      openKeyboard()
      expect(drag()).toBe(true)
    })

    it('does not pan it on the first drag after the keyboard came up on iOS 26', () => {
      openKeyboard26()
      expect(drag()).toBe(true)
    })

    it('does not move the page under the window without a keyboard either', () => {
      expect(drag()).toBe(true)
    })

    it("is the browser's zoomed in, and with the focus gone while the viewport is still shifted", () => {
      openKeyboard()
      viewport.scale = 2
      expect(drag()).toBe(false)
      viewport.scale = 1
      field().blur()
      expect(drag()).toBe(false)
    })
  })

  describe('on iOS 26, where the keyboard shrinks the layout viewport too', () => {
    it('knows the keyboard is up when innerHeight shrank with the visual viewport', () => {
      openKeyboard26()
      // The first drag lets the layout viewport grow back for a while, and it shrinks again.
      innerHeight = 600
      scrollY = 120
      window.dispatchEvent(new Event('scroll'))
      innerHeight = 420
      scrollY = 300
      window.dispatchEvent(new Event('scroll'))
      expect(dialog().dataset.keyboardClosed).toBeUndefined()
    })

    it('goes by the page scroll while the visual viewport still reports the old numbers', () => {
      openKeyboard26()
      innerHeight = 320
      scrollY = 400
      window.dispatchEvent(new Event('scroll'))
      expect(visible()).toEqual({ height: '320px', top: '400px' })
    })

    it('stays on the visible part while Safari scrolls it back after the keyboard closed', () => {
      openKeyboard26()
      scrollTo.mockImplementation(() => {})
      field().blur()
      innerHeight = SCREEN
      scrollY = 149
      viewport.move(SCREEN, 149, 'resize')
      expect(visible()).toEqual({ height: '', top: '149px' })
      scrollY = 0
      viewport.move(SCREEN, 0, 'scroll')
      expect(visible()).toEqual(FULL)
    })

    /** The keyboard goes and Safari leaves the page scrolled past its end (EKR-226). */
    const closeKeyboard26 = () => {
      innerHeight = SCREEN
      viewport.move(SCREEN, 300, 'resize')
    }

    it('brings the page back to its end when ✓ closes the keyboard and the field keeps the focus', () => {
      openKeyboard26()
      act(() => vi.advanceTimersByTime(1000))
      expect(scrollTo).not.toHaveBeenCalled()
      closeKeyboard26()
      act(() => vi.advanceTimersByTime(1000))
      expect(scrollY).toBe(0)
    })

    it("does not take the keyboard's scroll for the page's own when the focus leaves the field for a sheet", () => {
      raiseKeyboard26()
      document.querySelector('button')!.focus()
      // The keyboard is gone some 230 ms after the focus left the field.
      act(() => vi.advanceTimersByTime(230))
      closeKeyboard26()
      act(() => vi.advanceTimersByTime(1000))
      expect(scrollY).toBe(0)
      expect(scrollTo).not.toHaveBeenCalledWith(0, 300)
    })
  })

  describe('while the keyboard comes and goes', () => {
    const frame = () => act(() => vi.advanceTimersByTime(17))
    const agent = (userAgent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)

    afterEach(() => vi.restoreAllMocks())

    it('shows Safari the field above the screen for no longer than its focus, so the page is not panned', () => {
      agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)')
      let seen = ''
      dialog().addEventListener('focusin', () => (seen = field().style.transform))
      field().focus()
      expect(seen).toBe('translateY(-200vh)')
      frame()
      expect(field().style.transform).toBe('')
    })

    it('leaves the field alone elsewhere', () => {
      agent('Mozilla/5.0 (Linux; Android 16; Pixel 9)')
      field().focus()
      expect(field().style.transform).toBe('')
    })

    it('marks the window until the keyboard has settled, coming and going', () => {
      openKeyboard()
      expect(dialog().dataset.keyboardMoving).toBe('')
      act(() => vi.advanceTimersByTime(1000))
      expect(dialog().dataset.keyboardMoving).toBeUndefined()
      field().blur()
      act(() => vi.advanceTimersByTime(20))
      expect(dialog().dataset.keyboardMoving).toBe('')
      act(() => vi.advanceTimersByTime(1000))
      expect(dialog().dataset.keyboardMoving).toBeUndefined()
    })

    it('brings the field into view in its own scroller once the keyboard stands', () => {
      const into = vi.fn()
      field().scrollIntoView = into
      openKeyboard()
      act(() => vi.advanceTimersByTime(400))
      expect(into).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(600))
      expect(into.mock.calls).toEqual([[{ block: 'nearest' }]])
    })
  })

  it('reads the viewport again as the phone wakes with the chat open', () => {
    openKeyboard()
    act(() => vi.advanceTimersByTime(1000))
    viewport.move(500, 200)
    document.dispatchEvent(new Event('visibilitychange'))
    act(() => vi.advanceTimersByTime(1000))
    expect(visible()).toEqual({ height: '500px', top: '200px' })
  })
})
