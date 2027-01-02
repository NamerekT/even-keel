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

interface Props {
  /** Where an earlier hook's reading of a page that is short for a moment leaves the scroll. */
  to?: number
  /** Where the page is scrolled to in a frame between the render and its commit. */
  scrolled?: number
  view?: string
  /** How many times "Collapse" has been pressed. */
  collapses?: number
}

function Page({ to, scrolled, view = 'p1', collapses = 0 }: Props) {
  useLayoutEffect(() => {
    if (to !== undefined) scroll = to
  })
  const kept = useKeptScroll(view, collapses)
  if (scrolled !== undefined) scroll = scrolled
  return kept
}
const show = (props: Props) => act(async () => root.render(createElement(Page, props)))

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

  it('leaves a page that was scrolled up between a long render and its commit', async () => {
    await show({})
    await show({ scrolled: 212 })
    expect(scroll).toBe(212)
    await show({ scrolled: 190, to: 150 })
    expect(scroll).toBe(190)
  })

  it('leaves the scroll of a page that shows another view', async () => {
    await show({})
    await show({ to: 0, view: 'p2' })
    expect(scroll).toBe(0)
  })

  it('leaves the scroll a "Collapse" moved to hold its button, and keeps guarding after it', async () => {
    await show({})
    await show({ to: 100, collapses: 1 })
    expect(scroll).toBe(100)
    await show({ to: 50, collapses: 1 })
    expect(scroll).toBe(100)
  })
})
