// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { whilePressed } from './press.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
let answers: (() => void)[]
let hold: (on: boolean) => void

const answer = () => new Promise<void>((resolve) => answers.push(resolve))
const settle = (index: number) => act(async () => answers[index]!())
const button = (id: string) => host.querySelector<HTMLButtonElement>(`#${id}`)!
const press = (id: string) => act(async () => button(id).click())
const busy = (id: string) => button(id).getAttribute('aria-busy') === 'true'

/** Two buttons locked by one `busy`, as in most dialogs, and one whose render holds its own mark past the answer. */
function Probe({ work }: { work: () => Promise<void> }) {
  const [sending, setSending] = useState(false)
  const [held, setHeld] = useState(false)
  hold = setHeld
  const run = () =>
    whilePressed(async () => {
      setSending(true)
      await work()
      setSending(false)
    })
  const land = () => {
    setHeld(true)
    void whilePressed(work)
  }
  return createElement(
    'div',
    null,
    createElement('button', { id: 'cancel', disabled: sending, onClick: () => void run() }),
    createElement('button', { id: 'save', disabled: sending, onClick: () => void run() }, createElement('span', { id: 'label' })),
    createElement('button', { id: 'held', 'aria-busy': held || undefined, onClick: land }),
    createElement('button', { id: 'switch', role: 'switch', onClick: () => void run() }),
  )
}

const show = (work: () => Promise<void>) => act(async () => root.render(createElement(Probe, { work })))

beforeEach(() => {
  answers = []
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('whilePressed', () => {
  it('marks the pressed button alone, not its locked neighbour, until the answer', async () => {
    await show(answer)
    await act(async () => host.querySelector<HTMLElement>('#label')!.click())
    expect([busy('save'), busy('cancel')]).toEqual([true, false])
    expect(button('cancel').disabled).toBe(true)
    await settle(0)
    expect(busy('save')).toBe(false)
  })

  it('lets go when the work fails', async () => {
    const failed = vi.fn()
    const plain = host.appendChild(document.createElement('button'))
    plain.addEventListener('click', () => void whilePressed(() => answer().then(() => Promise.reject(new Error('no')))).catch(failed))
    plain.click()
    expect(plain.getAttribute('aria-busy')).toBe('true')
    await settle(0)
    expect(plain.hasAttribute('aria-busy')).toBe(false)
    expect(failed).toHaveBeenCalledOnce()
  })

  it('holds the button through every step of work with marks of its own', async () => {
    await show(async () => {
      await whilePressed(answer)
      await whilePressed(answer)
    })
    await press('save')
    await settle(0)
    expect(busy('save')).toBe(true)
    await settle(1)
    expect(busy('save')).toBe(false)
  })

  it('leaves the mark the render holds past the answer', async () => {
    await show(answer)
    await press('held')
    await settle(0)
    expect(busy('held')).toBe(true)
    await act(async () => hold(false))
    expect(busy('held')).toBe(false)
  })

  it('does not mark a switch', async () => {
    await show(answer)
    await press('switch')
    expect(busy('switch')).toBe(false)
  })

  it('marks nothing for work that no press started', async () => {
    await show(answer)
    await press('save')
    await settle(0)
    await new Promise((resolve) => setTimeout(resolve))
    void whilePressed(answer)
    expect(host.querySelector('[aria-busy]')).toBeNull()
  })
})
