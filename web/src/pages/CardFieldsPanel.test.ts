// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchWindows } from '../ui/windowStack.js'
import { CardFieldsPanel } from './CardFieldsPanel.js'
import { useCardAddress, type CardAddress } from './OpenCard.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
let unwatch: () => void
let card: ReturnType<typeof useCardAddress>
let go: NavigateFunction
let address = ''

function Page() {
  const location = useLocation()
  go = useNavigate()
  card = useCardAddress()
  address = location.search
  return card.opened === null ? null : createElement(CardFieldsPanel, { step: card.fields, children: createElement('input') })
}

const panel = () => host.querySelector<HTMLDialogElement>('dialog.card-fields')!
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
const step = async (run: () => void) => {
  await act(async () => run())
  await settle()
}
const back = () => step(() => void go(-1))
const shown = () => ({ card: card.opened, panel: host.querySelector('dialog.card-fields[open]') !== null })

/** What a page over the panel opened: its own window, closed by its `cancel`. */
async function windowOverPanel() {
  const over = document.createElement('dialog')
  over.addEventListener('cancel', () => over.close())
  document.body.append(over)
  over.showModal()
  await settle()
  return over
}

async function render(path: string) {
  root = createRoot(host)
  await step(() => root.render(createElement(MemoryRouter, { initialEntries: ['/home', path], initialIndex: 1 }, createElement(Page))))
}

beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  unwatch = watchWindows()
  host = document.body.appendChild(document.createElement('div'))
  await render('/p/one')
  await step(() => card.open('ABC-1'))
  await step(() => card.fields.show())
})

afterEach(async () => {
  await act(async () => root.unmount())
  unwatch()
  document.body.innerHTML = ''
})

describe('the panel of the card fields', () => {
  it('closes alone by "back", which the next one closes the card by', async () => {
    expect(shown()).toEqual({ card: 'ABC-1', panel: true })
    await back()
    expect(shown()).toEqual({ card: 'ABC-1', panel: false })
    await back()
    expect(card.opened).toBeNull()
    expect(address).toBe('')
  })

  it('takes one step back for two presses on ✕', async () => {
    const close = panel().querySelector('button')!
    await step(() => {
      close.click()
      close.click()
    })
    expect(shown()).toEqual({ card: 'ABC-1', panel: false })
  })

  it('closes by a press beside it and not by one inside', async () => {
    const press = (target: Element) =>
      step(() => {
        for (const type of ['pointerdown', 'pointerup']) target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0 }))
      })
    await press(panel().querySelector('input')!)
    expect(shown().panel).toBe(true)
    await press(panel())
    expect(shown()).toEqual({ card: 'ABC-1', panel: false })
  })

  it('closes by its own `cancel`, not by one from inside it', async () => {
    await step(() => void panel().querySelector('input')!.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })))
    expect(shown().panel).toBe(true)
    await step(() => void panel().dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(shown()).toEqual({ card: 'ABC-1', panel: false })
  })

  it('takes its step back when the browser closed the window by itself', async () => {
    await step(() => panel().close())
    await back()
    expect(card.opened).toBeNull()
  })

  it('stays by a "back" that closes the window over it', async () => {
    const over = await windowOverPanel()
    await back()
    expect(over.open).toBe(false)
    expect(shown()).toEqual({ card: 'ABC-1', panel: true })
    await back()
    expect(shown()).toEqual({ card: 'ABC-1', panel: false })
  })

  it('opens again after it closed', async () => {
    await back()
    await step(() => card.fields.show())
    expect(shown()).toEqual({ card: 'ABC-1', panel: true })
  })
})

describe('the address of a card with its panel open', () => {
  it('keeps the panel over a linked task and leaves its card by "back"', async () => {
    await step(() => card.open('ABC-2'))
    expect(shown()).toEqual({ card: 'ABC-2', panel: true })
    await back()
    expect(shown()).toEqual({ card: 'ABC-2', panel: false })
    expect(address).toBe('?task=ABC-2')
    await back()
    expect(address).toBe('')
  })

  it('closes the card and the panel at once', async () => {
    await step(() => card.close())
    expect(card.opened).toBeNull()
    expect(address).toBe('')
  })

  it('leaves the page of a card opened by a link', async () => {
    await act(async () => root.unmount())
    await render('/p/one?task=ABC-3')
    await step(() => card.fields.show())
    await back()
    expect(shown()).toEqual({ card: 'ABC-3', panel: false })
    await step(() => (card as CardAddress).close())
    expect(address).toBe('')
  })
})
