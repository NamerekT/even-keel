// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RunStrip, type RunLine } from './RunStrip.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
const acted = vi.fn()

function Away() {
  const navigate = useNavigate()
  return createElement('button', { id: 'away', onClick: () => void navigate('/p/ABC#settings') })
}

const held: ReactNode = createElement('div', null, createElement('button', { id: 'fix', onClick: acted }), createElement(Away))
const line = (over: Partial<RunLine> = {}): RunLine => ({ kind: 'waiting', texts: ['waiting'], count: null, tip: null, held, ...over })
const render = (props: { line: RunLine; openOn?: unknown }) => act(async () => root.render(createElement(MemoryRouter, null, createElement(RunStrip, props))))

const opened = () => host.querySelector('.run-window') !== null
const strip = () => host.querySelector<HTMLElement>('.project__state')!
const click = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })

beforeEach(() => {
  acted.mockReset()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

describe('the window of the run strip (BTN-2252)', () => {
  it('opens by a press and closes by one elsewhere', async () => {
    await render({ line: line() })
    expect(opened()).toBe(false)
    await click(strip())
    expect(opened()).toBe(true)
    await click(document.body)
    expect(opened()).toBe(false)
  })

  it('stays while its own button is pressed', async () => {
    await render({ line: line() })
    await click(strip())
    await click(host.querySelector('#fix')!)
    expect(acted).toHaveBeenCalledOnce()
    expect(opened()).toBe(true)
  })

  it('stays under a dialog its button opened: closed, it would take the dialog with it', async () => {
    await render({ line: line() })
    await click(strip())
    const dialog = document.body.appendChild(document.createElement('dialog'))
    dialog.setAttribute('open', '')
    await click(dialog)
    expect(opened()).toBe(true)
  })

  it('closes as its button leads to another place of the page', async () => {
    await render({ line: line() })
    await click(strip())
    await click(host.querySelector('#away')!)
    expect(opened()).toBe(false)
  })

  it('opens by itself on a refused command, and again on the next one', async () => {
    await render({ line: line(), openOn: null })
    expect(opened()).toBe(false)
    await render({ line: line({ failed: true }), openOn: { code: 'first' } })
    expect(opened()).toBe(true)
    await click(document.body)
    expect(opened()).toBe(false)
    await render({ line: line({ failed: true }), openOn: { code: 'second' } })
    expect(opened()).toBe(true)
  })

  it('has a plain tip, no window, where there is nothing to press', async () => {
    await render({ line: line({ held: null, tip: 'Place in the queue: 1' }) })
    await click(strip())
    expect(opened()).toBe(false)
    expect(host.querySelector('.tip')?.textContent).toBe('Place in the queue: 1')
  })
})
