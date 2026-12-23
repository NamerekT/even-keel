// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Select } from './Select.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
let narrow = true
let finger = true
const picked = vi.fn()
const SEARCH = { placeholder: 'Find', none: 'Nothing fits' }
const options = [
  { value: 'one', label: 'One' },
  { value: 'two', label: 'Two' },
  { value: 'three', label: 'Three', unavailable: 'Not signed in' },
]

beforeEach(() => {
  narrow = true
  finger = true
  // Reduced motion, so the sheet closes at once: its slide is `BottomSheet.test.ts`'s.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: (narrow || !query.includes('max-width')) && (finger || !query.includes('coarse')),
    addEventListener() {},
    removeEventListener() {},
  }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  picked.mockClear()
})

const button = () => host.querySelector<HTMLButtonElement>('button.select')!
const sheet = () => document.querySelector<HTMLDialogElement>('dialog.bottom-sheet')
const rows = () => [...sheet()!.querySelectorAll<HTMLElement>('[role="option"]')]
const press = async (element: HTMLElement) => act(async () => element.click())
const key = async (name: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })))
const open = async (props: Partial<Parameters<typeof Select>[0]> = {}) => {
  await act(async () => root.render(createElement(Select, { value: 'one', options, onChange: picked, label: 'Number', ...props })))
  await press(button())
}

describe('a list of choices on a phone', () => {
  it('opens as a sheet from the bottom under the name of its field', async () => {
    await open()
    expect(sheet()!.open).toBe(true)
    expect(sheet()!.querySelector('h2')!.textContent).toBe('Number')
    expect(rows().map((row) => row.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(document.querySelector('.select__list')).toBeNull()
  })

  it('stays a list beside its field in a narrow window with a mouse and on a wide touch screen', async () => {
    finger = false
    await open()
    expect(sheet()).toBeNull()
    expect(document.querySelector('.select__list')).not.toBeNull()
    await act(async () => root.unmount())
    root = createRoot(host)
    finger = true
    narrow = false
    await open()
    expect(sheet()).toBeNull()
  })

  it('takes a pressed row and goes away, the focus back on the field', async () => {
    await open()
    await press(rows()[1]!)
    expect(picked).toHaveBeenCalledExactlyOnceWith('two')
    expect(sheet()).toBeNull()
    expect(button().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button())
  })

  it('leaves the pointer of a row alone, or WebKit sends no click after a tap, and keeps the focus by the mouse event', async () => {
    await open()
    const taken = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      rows()[1]!.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(taken('pointerdown')).toBe(false)
    expect(taken('mousedown')).toBe(true)
  })

  it('stays open under a press on a row that cannot be picked', async () => {
    await open()
    await press(rows()[2]!)
    expect(picked).not.toHaveBeenCalled()
    expect(sheet()).not.toBeNull()
  })

  it('changes nothing when closed by its cross, and opens again', async () => {
    await open()
    await press(sheet()!.querySelector<HTMLButtonElement>('.panel__close')!)
    expect(sheet()).toBeNull()
    expect(picked).not.toHaveBeenCalled()
    await press(button())
    expect(sheet()).not.toBeNull()
  })

  it('takes the keys of a keyboard joined to the phone', async () => {
    await open()
    await key('ArrowDown')
    await key('Enter')
    expect(picked).toHaveBeenCalledExactlyOnceWith('two')
    expect(sheet()).toBeNull()
  })

  it('raises no keyboard by itself for a list with a search, and narrows by what is typed', async () => {
    await open({ search: SEARCH })
    const field = sheet()!.querySelector<HTMLInputElement>('input')!
    expect(document.activeElement).not.toBe(field)
    const type = async (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    await type('tw')
    expect(rows().map((row) => row.textContent)).toEqual(['Two'])
    await type('zzz')
    expect(rows()).toHaveLength(0)
    expect(sheet()!.textContent).toContain('Nothing fits')
  })

  it('opens whole after a search that was left without a pick', async () => {
    await open({ search: SEARCH })
    await press(sheet()!.querySelector<HTMLButtonElement>('.panel__close')!)
    await press(button())
    expect(sheet()!.querySelector('input')!.value).toBe('')
    expect(rows()).toHaveLength(3)
  })
})

describe('the name of the sheet', () => {
  const titleIn = async (element: ReturnType<typeof createElement>) => {
    await act(async () => root.render(element))
    await press(button())
    return sheet()!.querySelector('h2')!.textContent
  }

  it('is the label that points at the field', async () => {
    const select = createElement(Select, { id: 'pick', value: 'one', options, onChange: picked })
    expect(await titleIn(createElement('div', null, createElement('label', { htmlFor: 'pick' }, 'Task description'), select))).toBe('Task description')
  })

  it('is the text of the label around the field, without the picked value', async () => {
    expect(await titleIn(createElement('label', null, 'Account', createElement(Select, { value: 'one', options, onChange: picked })))).toBe('Account')
  })
})
