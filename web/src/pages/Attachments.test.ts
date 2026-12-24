// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Attachments } from './Attachments.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement

const files = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ file: `f${index}`, name: `note-${index}.txt`, size: 10, type: 'text/plain', url: `/f${index}` }))
const render = (count: number, under: boolean) =>
  act(async () => root.render(createElement(Attachments, { task: 'ABC-1', items: files(count), editor: null, under })))
const tiles = () => host.querySelectorAll('.tiles__item').length
const more = () => host.querySelector<HTMLButtonElement>('.tiles__more')

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('the attachments of a card', () => {
  it('under the description are six, the rest after a press', async () => {
    await render(8, true)
    expect(tiles()).toBe(6)
    expect(more()!.textContent).toContain('2')
    await act(async () => more()!.click())
    expect(tiles()).toBe(8)
    expect(more()).toBeNull()
  })

  it('have no button when all of them fit', async () => {
    await render(6, true)
    expect([tiles(), more()]).toEqual([6, null])
  })

  it('beside the description are all shown', async () => {
    await render(8, false)
    expect([tiles(), more()]).toEqual([8, null])
  })
})
