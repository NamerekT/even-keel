// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CommandText, type CommandTextHandle } from './CommandText.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement

beforeEach(() => {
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
