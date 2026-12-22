// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTopOnSwitch } from './useTopOnSwitch.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
/** Where the content's head stands on the screen. */
let head: number
/** What the new content does to the layout as it lands in the page, before the hook's effect. */
let onLand: (() => void) | null

interface How {
  from?: string | null
  hold?: boolean
}

function Content({ open }: { open: string }) {
  useLayoutEffect(() => onLand?.(), [open])
  return null
}

function Probe({ open, how }: { open: string; how?: How }) {
  const ref = useRef<HTMLDivElement>(null)
  useTopOnSwitch(ref, open, how)
  return createElement('div', { ref }, createElement(Content, { open }))
}

const page = () => (document.scrollingElement ?? document.documentElement) as HTMLElement
const show = (open: string, how?: How) => act(async () => root.render(createElement(Probe, { open, how })))

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>'
  root = createRoot(document.getElementById('app')!)
  head = -500
  onLand = null
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: head }) as DOMRect)
  page().scrollTop = 700
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
})

describe('useTopOnSwitch (BTN-2235)', () => {
  it('opens what was switched to at its start', async () => {
    await show('models')
    expect(page().scrollTop).toBe(700)
    await show('checks')
    expect(page().scrollTop).toBe(0)
  })

  it('goes to the start when only the shorter new content brought the head back on screen', async () => {
    await show('models')
    onLand = () => { head = 70 }
    await show('sign-in')
    expect(page().scrollTop).toBe(0)
  })

  it('moves nothing while the head is on screen', async () => {
    await show('models')
    head = 120
    await show('checks')
    expect(page().scrollTop).toBe(700)
  })

  it('leaves the scroll alone on a render without a switch', async () => {
    await show('models')
    await show('models')
    expect(page().scrollTop).toBe(700)
  })

  it('takes the first render for a switch when it came from elsewhere', async () => {
    await show('repo', { from: null })
    expect(page().scrollTop).toBe(0)
  })

  it('leaves Back to the browser, and the next switch opens at its start again', async () => {
    await show('repo', { from: null, hold: true })
    expect(page().scrollTop).toBe(700)
    await show('repo', { from: null })
    expect(page().scrollTop).toBe(700)
    await show('tracker', { from: null })
    expect(page().scrollTop).toBe(0)
  })
})
