// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RowsTable } from './settingsTable.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement

function Table({ start }: { start: string[][] }) {
  const [rows, setRows] = useState(start)
  return createElement(RowsTable, {
    label: 'Fixes',
    columns: [{ title: 'Heard', placeholder: 'heard' }, { title: 'Write', placeholder: 'write' }],
    rows,
    empty: 'none',
    fold: (rest: number) => `${rest} more`,
    keyOf: (heard: string) => heard.toLowerCase(),
    onChange: setRows,
  })
}

const rowsOf = (count: number) => Array.from({ length: count }, (_, at) => [`heard ${at + 1}`, `write ${at + 1}`])
const show = (start: string[][]) => act(async () => root.render(createElement(Table, { start })))
const shown = () => [...host.querySelectorAll<HTMLTextAreaElement>('tbody tr:not(.rows__peek) textarea[aria-label^="Heard"]')].map((each) => each.value)
const more = () => host.querySelector<HTMLButtonElement>('.rows__more')
const adding = () => [...host.querySelectorAll<HTMLTextAreaElement>('.rows__new textarea')]
const type = (field: HTMLTextAreaElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

describe('a long table folded', () => {
  it('shows the last six under a line that opens the rest, with the edge of the last hidden one', async () => {
    await show(rowsOf(9))
    expect(shown()).toEqual(rowsOf(9).slice(3).map(([heard]) => heard))
    expect(more()!.textContent).toBe('3 more')
    expect(host.querySelector('.rows__peek')!.textContent).toBe('heard 3write 3')
    expect(host.querySelector('.rows__peek')!.getAttribute('aria-hidden')).toBe('true')
    await act(async () => more()!.click())
    expect(shown()).toHaveLength(9)
    expect(host.querySelector('.rows__peek')).toBeNull()
    expect(more()!.getAttribute('aria-expanded')).toBe('true')
  })

  it('is whole where one row only would be hidden', async () => {
    await show(rowsOf(7))
    expect(shown()).toHaveLength(7)
    expect(more()).toBeNull()
  })

  it('shows an added row at once and counts it', async () => {
    await show(rowsOf(9))
    await type(adding()[0]!, 'new')
    await type(adding()[1]!, 'word')
    await act(async () => host.querySelector<HTMLButtonElement>('.rows__button--add')!.click())
    expect(shown().at(-1)).toBe('new')
    expect(more()!.textContent).toBe('4 more')
  })

  it('opens itself for an error in a hidden row', async () => {
    await show([['', 'x'], ...rowsOf(8)])
    expect(shown()).toHaveLength(9)
  })

  it('takes a key repeated in another case for a repeat', async () => {
    await show([['Open', 'a']])
    await type(adding()[0]!, 'open')
    await type(adding()[1]!, 'b')
    expect(host.querySelector<HTMLButtonElement>('.rows__button--add')!.disabled).toBe(true)
  })
})
