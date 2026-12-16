// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatViewport } from './useChatViewport.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const SCREEN = 844

/** The visual viewport as Safari on iOS reports it: a keyboard shrinks it and pans it down, the layout viewport stays. */
class FakeViewport extends EventTarget {
  height = SCREEN
  offsetTop = 0
  scale = 1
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

  describe('iOS 26, where the keyboard shrinks the layout viewport too', () => {
    const KEYBOARD_TOP = 420
    const SHIFT = SCREEN - KEYBOARD_TOP
    /** The keyboard slides up: `innerHeight` falls with the visual viewport and the page scrolls by the keyboard's height. */
    const keyboardUp = () => {
      innerHeight = KEYBOARD_TOP
      scrollY = SHIFT
      viewport.move(KEYBOARD_TOP, SHIFT, 'resize')
    }
    /** The keyboard goes and Safari leaves the page scrolled past its end (EKR-226). */
    const keyboardDown = () => {
      innerHeight = SCREEN
      viewport.move(SCREEN, SHIFT, 'resize')
    }

    it('brings the page back to its end when ✓ closes the keyboard and the field keeps the focus', () => {
      field().focus()
      keyboardUp()
      act(() => vi.advanceTimersByTime(1000))
      expect(scrollTo).not.toHaveBeenCalled()
      keyboardDown()
      act(() => vi.advanceTimersByTime(1000))
      expect(scrollY).toBe(0)
    })

    it('does not take the keyboard\'s scroll for the page\'s own when the focus leaves the field for a sheet', () => {
      // The field had the focus before: a tap on it brings the keyboard back with no focusin.
      keyboardUp()
      document.querySelector('button')!.focus()
      // The keyboard is gone some 230 ms after the focus left the field.
      act(() => vi.advanceTimersByTime(230))
      keyboardDown()
      act(() => vi.advanceTimersByTime(1000))
      expect(scrollY).toBe(0)
      expect(scrollTo).not.toHaveBeenCalledWith(0, SHIFT)
    })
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

    it('is the browser\'s without a keyboard, zoomed in, and with the focus gone while the viewport is still shifted', () => {
      expect(drag()).toBe(false)
      openKeyboard()
      viewport.scale = 2
      expect(drag()).toBe(false)
      viewport.scale = 1
      field().blur()
      expect(drag()).toBe(false)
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
