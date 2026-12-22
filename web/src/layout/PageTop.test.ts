// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useNavigate, type NavigateFunction, type NavigateOptions } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageTop } from './PageTop.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let navigate: NavigateFunction

function Taker() {
  navigate = useNavigate()
  return null
}

const page = () => (document.scrollingElement ?? document.documentElement) as HTMLElement
const go = (to: string, options?: NavigateOptions) => act(async () => void navigate(to, options))

beforeEach(async () => {
  document.body.innerHTML = '<div id="app"></div>'
  root = createRoot(document.getElementById('app')!)
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/', '/log'], initialIndex: 1 }, createElement(PageTop), createElement(Taker))))
  page().scrollTop = 700
})

afterEach(async () => act(async () => root.unmount()))

describe('PageTop (BTN-2234)', () => {
  it('starts a page opened by a link at its top', async () => {
    await go('/settings')
    expect(page().scrollTop).toBe(0)
  })

  it('leaves Back to the browser, which returns to the old place', async () => {
    await act(async () => void navigate(-1))
    expect(page().scrollTop).toBe(700)
  })

  it('stays where it is for a card or a filter in the address of the same page, and for a redirect', async () => {
    await go('/log?kind=error#BTN-1')
    expect(page().scrollTop).toBe(700)
    await go('/settings', { replace: true })
    expect(page().scrollTop).toBe(700)
  })
})
