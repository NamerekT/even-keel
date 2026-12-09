// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useOptimistic, type Optimistic } from './useOptimistic.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let hook: Optimistic<boolean>
let answers: ((ok: boolean) => void)[]

function Probe({ saved }: { saved: Record<string, boolean> }) {
  hook = useOptimistic(saved, () => new Promise<boolean>((resolve) => answers.push(resolve)))
  return null
}

const show = (saved: Record<string, boolean>) => act(async () => root.render(createElement(Probe, { saved })))

beforeEach(async () => {
  answers = []
  root = createRoot(document.createElement('div'))
  await show({ a: false, b: false })
})

afterEach(async () => {
  await act(async () => root.unmount())
})

describe('useOptimistic', () => {
  it('renders the change at once and lets go on the state that brings it', async () => {
    await act(async () => hook.set('a', true))
    expect(hook.shown('a', false)).toBe(true)
    expect(hook.busy('a')).toBe(true)
    expect(hook.busy('b')).toBe(false)
    await act(async () => answers[0]!(true))
    expect(hook.shown('a', false)).toBe(true)
    await show({ a: true, b: false })
    expect(hook.busy('a')).toBe(false)
  })

  it('renders the state value again after a refusal', async () => {
    await act(async () => hook.set('a', true))
    await act(async () => answers[0]!(false))
    expect(hook.busy('a')).toBe(false)
    expect(hook.shown('a', false)).toBe(false)
  })
})
