// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandText, type CommandTextHandle } from './CommandText.js'

let root: Root
let host: HTMLElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'execCommand')
})

async function field(start: string) {
  const handle = createRef<CommandTextHandle>()
  function Field() {
    const [value, setValue] = useState(start)
    return createElement(CommandText, { value, onChange: setValue, rows: 2, disabled: false, placeholder: '', onPaste() {}, onKeyDown() {}, handle, menu: null })
  }
  await act(async () => root.render(createElement(Field)))
  return { handle, area: host.querySelector('textarea')! }
}

it('puts a quote at the end of a field whose caret was never placed', async () => {
  const { handle, area } = await field('Thanks.')
  await act(async () => handle.current!.quote('> point'))
  expect(area.value).toBe('Thanks.\n\n> point\n\n')
  expect(area.selectionStart).toBe(area.value.length)
  expect(document.activeElement).toBe(area)
})

it('puts a quote at the last caret after the field lost the focus, through the browser edit', async () => {
  const typed = vi.fn((_command: string, _ui: boolean, text: string) => {
    const box = document.activeElement as HTMLTextAreaElement
    // The browser's own edit passes React's value tracker by, as the prototype's setter does.
    const at = box.selectionStart
    const next = box.value.slice(0, at) + text + box.value.slice(box.selectionEnd)
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, next)
    box.setSelectionRange(at + text.length, at + text.length)
    box.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })
  Object.defineProperty(document, 'execCommand', { configurable: true, value: typed })
  const { handle, area } = await field('Fine so far but this')
  await act(async () => {
    area.focus()
    area.setSelectionRange(12, 12)
    area.blur()
  })
  await act(async () => handle.current!.quote('> point'))
  expect(typed).toHaveBeenCalledWith('insertText', false, '\n\n> point\n\n\n\n')
  expect(area.value).toBe('Fine so far\n\n> point\n\n\n\nbut this')
  expect(area.selectionStart).toBe('Fine so far\n\n> point\n\n'.length)
})

describe('the scroll to the caret after a quote', () => {
  const LINE = 20
  const VIEW = 100
  const draft = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')

  /** happy-dom lays nothing out: each line is 20 px, the field shows five of them. */
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(LINE)
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return ((this.previousSibling?.textContent ?? '').split('\n').length - 1) * LINE
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  const caretLine = (area: HTMLTextAreaElement) => area.value.slice(0, area.selectionStart).split('\n').length - 1
  /** The caret's line in the middle of the field; a browser stops at the text's end by itself. */
  const centred = (area: HTMLTextAreaElement) => (caretLine(area) + 0.5) * LINE - VIEW / 2

  it('goes to the caret at the end of a long draft', async () => {
    const { handle, area } = await field(draft)
    await act(async () => handle.current!.quote('> point'))
    expect(area.selectionStart).toBe(area.value.length)
    expect(caretLine(area)).toBe(33)
    expect(area.scrollTop).toBe(centred(area))
  })

  it('stays at the top of a draft that fits', async () => {
    const { handle, area } = await field('')
    await act(async () => handle.current!.quote('> point'))
    expect(area.scrollTop).toBe(0)
  })

  it('goes to the caret in the middle of a long draft, from over it and from under it', async () => {
    for (const from of [0, 400]) {
      const { handle, area } = await field(draft)
      const at = draft.indexOf('line 12') + 'line 12'.length
      await act(async () => {
        area.focus()
        area.setSelectionRange(at, at)
        area.blur()
        area.scrollTop = from
      })
      await act(async () => handle.current!.quote('> point'))
      expect(caretLine(area)).toBe(16)
      expect(area.scrollTop).toBe(centred(area))
      await act(async () => root.render(null))
    }
  })

  it('stays at the caret while the keyboard comes up, until the reader scrolls the field', async () => {
    const { handle, area } = await field(draft)
    await act(async () => handle.current!.quote('> point'))
    const shown = area.scrollTop
    area.scrollTop = 0
    await act(async () => vi.advanceTimersByTimeAsync(300))
    expect(area.scrollTop).toBe(shown)
    area.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    area.scrollTop = 0
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    expect(area.scrollTop).toBe(0)
  })
})
