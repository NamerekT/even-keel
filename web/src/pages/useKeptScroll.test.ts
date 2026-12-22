// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useKeptScroll } from './useKeptScroll.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
let scroll: number

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  scroll = 214
  vi.spyOn(document, 'scrollingElement', 'get').mockReturnValue({
    get scrollTop() {
      return scroll
    },
    set scrollTop(value: number) {
      scroll = value
    },
  } as Element)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

/** `to` — where an earlier hook's reading of a page that is short for a moment leaves the scroll. */
function Page({ to, view = 'p1' }: { to?: number; view?: string }) {
  useLayoutEffect(() => {
    if (to !== undefined) scroll = to
  })
  useKeptScroll(view)
  return null
}
const show = (props: { to?: number; view?: string }) => act(async () => root.render(createElement(Page, props)))

describe('useKeptScroll', () => {
  it('gives back the scroll a too short page took in the middle of a commit', async () => {
    await show({})
    await show({ to: 177 })
    expect(scroll).toBe(214)
  })

  it('leaves a page that went down', async () => {
    await show({})
    await show({ to: 300 })
    expect(scroll).toBe(300)
  })

  it('leaves the scroll of a page that shows another view', async () => {
    await show({})
    await show({ to: 0, view: 'p2' })
    expect(scroll).toBe(0)
  })
})
