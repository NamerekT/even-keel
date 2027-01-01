// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFileDrop } from './useFileDrop.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLElement
let root: Root
let took: File[][]
let read: (() => Promise<File>)[]

function Zone({ carried }: { carried: boolean }) {
  const drop = useFileDrop(true, (files) => took.push(files), carried ? (take) => void read.push(take) : undefined)
  return createElement('div', { className: 'zone', ...drop.handlers }, drop.over ? 'over' : '')
}

const show = (carried: boolean) => act(async () => root.render(createElement(Zone, { carried })))
const zone = () => host.querySelector('.zone')!
const row = { types: ['application/x-even-keel-download'], items: [], getData: () => JSON.stringify({ url: '/api/tab/download?id=d1', name: 'a.txt', size: 1 }) }
const drag = async (type: string) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { ...row, dropEffect: 'none' } })
  await act(async () => void zone().dispatchEvent(event))
  return event.defaultPrevented
}

beforeEach(() => {
  took = []
  read = []
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('a row of the downloads dropped on the chat (BTN-2798)', () => {
  it('is taken where the owner reads it', async () => {
    await show(true)
    expect(await drag('dragover')).toBe(true)
    expect(zone().textContent).toBe('over')
    expect(await drag('drop')).toBe(true)
    expect([read.length, took.length, zone().textContent]).toEqual([1, 0, ''])
  })

  it('is left alone by a zone that takes files only', async () => {
    await show(false)
    expect(await drag('dragover')).toBe(false)
    expect(await drag('drop')).toBe(false)
  })
})
