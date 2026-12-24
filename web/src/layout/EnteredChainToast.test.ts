// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enteredChain } from '../enteredChain.js'
import { t } from '../i18n/index.js'
import { ENTERED_MS, EnteredChainToast } from './EnteredChainToast.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
const show = vi.fn()

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(EnteredChainToast)))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  enteredChain.set(null)
  show.mockClear()
  vi.useRealTimers()
})

const enter = (task: string, place?: number) => act(async () => enteredChain.set({ task, place, show }))
const title = () => host.querySelector('.toast__title')?.textContent
const press = (label: string) =>
  act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent === label)!.click())

describe('EnteredChainToast', () => {
  it('says which task came into the chain and its number there', async () => {
    expect(host.querySelector('.toast')).toBeNull()
    await enter('ABC-7', 12)
    expect(title()).toBe(t.chain.entered('ABC-7', 12))
    expect(title()).toContain('12')
  })

  it('says it without a number when the chain in sight does not have the task', async () => {
    await enter('ABC-7')
    expect(title()).toBe(t.chain.entered('ABC-7'))
    expect(title()).not.toContain('undefined')
  })

  it('shows the task on its button, once, and goes', async () => {
    await enter('ABC-7', 12)
    await press(t.chain.enteredShow)
    expect(show).toHaveBeenCalledTimes(1)
    expect(enteredChain.get()).toBeNull()
  })

  it('goes on its close button and shows nothing', async () => {
    await enter('ABC-7', 12)
    await press(t.common.close)
    expect(enteredChain.get()).toBeNull()
    expect(show).not.toHaveBeenCalled()
  })

  it('goes by itself, and a second task sent meanwhile takes its place with the whole time ahead', async () => {
    await enter('ABC-7', 12)
    await act(async () => vi.advanceTimersByTime(ENTERED_MS - 1_000))
    await enter('ABC-8', 13)
    expect(title()).toBe(t.chain.entered('ABC-8', 13))
    await act(async () => vi.advanceTimersByTime(ENTERED_MS - 1_000))
    expect(enteredChain.get()?.task).toBe('ABC-8')
    await act(async () => vi.advanceTimersByTime(1_000))
    expect(enteredChain.get()).toBeNull()
  })
})
