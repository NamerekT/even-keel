// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListFoot } from './ListFoot.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

type Props = Parameters<typeof ListFoot>[0]

let root: Root
let host: HTMLElement
let onMore: ReturnType<typeof vi.fn<() => void>>
let onCollapse: ReturnType<typeof vi.fn<() => void>>

const show = (props: Partial<Props>) =>
  act(async () => root.render(createElement(ListFoot, { shown: 16, next: 16, collapsible: false, onMore, onCollapse, ...props })))
const buttons = () => [...host.querySelectorAll('button')]
const press = (at: number) => act(async () => buttons()[at]!.click())
const off = () => buttons().map((button) => button.getAttribute('aria-disabled') === 'true')

beforeEach(() => {
  onMore = vi.fn<() => void>()
  onCollapse = vi.fn<() => void>()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.documentElement.style.overflowAnchor = ''
})

describe('ListFoot', () => {
  it('has "Collapse" at the left and "Show more" at the right, the one not needed greyed in its place', async () => {
    await show({})
    expect(buttons().map((button) => button.textContent)).toEqual(['Collapse', 'Show 16 more'])
    expect(off()).toEqual([true, false])
    await show({ next: 0, collapsible: true })
    expect(buttons().map((button) => button.textContent)).toEqual(['Collapse', 'Show more'])
    expect(off()).toEqual([false, true])
  })

  it('is nothing for a list of one portion', async () => {
    await show({ next: 0, collapsible: false })
    expect(host.innerHTML).toBe('')
  })

  it('names no number where it is not known', async () => {
    await show({ next: null })
    expect(buttons()[1]!.textContent).toBe('Show more')
    expect(off()).toEqual([true, false])
  })

  it('answers only the button that has something to do', async () => {
    await show({})
    await press(0)
    await press(1)
    expect([onCollapse.mock.calls.length, onMore.mock.calls.length]).toEqual([0, 1])
    await show({ next: 0, collapsible: true })
    await press(0)
    await press(1)
    expect([onCollapse.mock.calls.length, onMore.mock.calls.length]).toEqual([1, 1])
  })

  it('keeps focusable, not disabled, so the keyboard stays on the button it pressed', async () => {
    await show({ next: 0, collapsible: true })
    expect(buttons().some((button) => button.disabled)).toBe(false)
  })

  it('ignores a press while the rows are on their way', async () => {
    await show({ busy: true })
    await press(1)
    expect(onMore).not.toHaveBeenCalled()
    expect(buttons()[1]!.getAttribute('aria-busy')).toBe('true')
  })

  it('keeps the browser from scrolling after the rows until they come, however late', async () => {
    await show({})
    await press(1)
    expect(document.documentElement.style.overflowAnchor).toBe('none')
    await show({ busy: true })
    expect(document.documentElement.style.overflowAnchor).toBe('none')
    await show({ shown: 32 })
    await act(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    expect(document.documentElement.style.overflowAnchor).toBe('')
  })

  it('leaves its room under a short digest that holds it, invisibly', async () => {
    await show({ next: 0, keepRoom: true })
    expect(host.querySelector('.list-foot--blank')?.getAttribute('aria-hidden')).toBe('true')
    expect(buttons()).toHaveLength(0)
  })
})
