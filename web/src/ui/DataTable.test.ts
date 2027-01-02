// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataTable, type DataColumn } from './DataTable.js'
import { setPageSize } from './pageSize.js'
import { pressKey } from './press.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

interface Row {
  id: string
  figure: number | null
}

const REST = 'rest'

const columns: DataColumn<Row>[] = [
  { key: 'name', label: 'Name', name: true, value: (row) => row.id, cell: (row) => row.id },
  { key: 'figure', label: 'Figure', numeric: true, value: (row) => row.figure, cell: (row) => row.figure },
]

/** `count` rows, the row `R<n>` with the figure n. */
const rowsOf = (count: number): Row[] => Array.from({ length: count }, (_, index) => ({ id: `R${index + 1}`, figure: index + 1 }))

function Harness({ rows, shown = columns }: { rows: Row[]; shown?: DataColumn<Row>[] }) {
  const { search, table } = useDataTable({
    rows,
    columns: shown,
    rowKey: (row) => row.id,
    initial: { column: 'figure', down: true },
    searchText: (row) => row.id,
    pinned: (row) => row.id === REST,
  })
  return createElement(Fragment, null, search, table)
}

let root: Root
let host: HTMLDivElement

const show = (rows: Row[]) => act(async () => root.render(createElement(Harness, { rows })))
const names = () => [...host.querySelectorAll('tbody tr:not(.data-table__detail) td.data-table__name')].map((cell) => cell.textContent)
const field = () => host.querySelector<HTMLInputElement>('input[type="search"]')
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
const press = (element: Element) => act(async () => (element as HTMLElement).click())
const head = (label: string) => [...host.querySelectorAll('thead th button')].find((each) => each.textContent?.startsWith(label))!

function type(value: string) {
  const input = field()!
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  return act(async () => {
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  setPageSize(16)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('useDataTable (BTN-2790)', () => {
  it('takes no rows and no columns, as for a period with nothing in it (BTN-2791)', async () => {
    await act(async () => root.render(createElement(Harness, { rows: [], shown: [] })))
    expect(names()).toEqual([])
  })

  it('shows a short list whole, without a search or arrows', async () => {
    await show(rowsOf(16))
    expect(names()).toHaveLength(16)
    expect(field()).toBeNull()
    expect(host.querySelector('nav')).toBeNull()
  })

  it('cuts a longer list into pages', async () => {
    await show(rowsOf(43))
    expect(names()).toHaveLength(16)
    expect(names()[0]).toBe('R43')
    await press(button('Last page')!)
    expect(names()).toEqual(['R11', 'R10', 'R9', 'R8', 'R7', 'R6', 'R5', 'R4', 'R3', 'R2', 'R1'])
    expect(host.querySelector('nav')!.textContent).toContain('33–43 of 43')
    await press(button('Previous page')!)
    expect(names()[0]).toBe('R27')
  })

  it('returns to the first page on a sort and on a search', async () => {
    await show(rowsOf(43))
    await press(button('Next page')!)
    await press(head('Figure'))
    expect(names()[0]).toBe('R1')
    await press(button('Next page')!)
    await type('r4')
    expect(names()).toEqual(['R4', 'R40', 'R41', 'R42', 'R43'])
    expect(host.querySelector('nav')!.textContent).toContain('1–5 of 5')
  })

  it('keeps the page through new data and shows the last one once it is gone', async () => {
    await show(rowsOf(43))
    await press(button('Last page')!)
    await show(rowsOf(44))
    expect(names()[0]).toBe('R12')
    await show(rowsOf(20))
    expect(names()).toEqual(['R4', 'R3', 'R2', 'R1'])
  })

  it('keeps the first row shown in sight when the page takes another number of rows', async () => {
    await show(rowsOf(120))
    await press(button('Next page')!)
    await press(button('Next page')!)
    const first = names()[0]
    await act(async () => setPageSize(50))
    expect(names()).toContain(first)
  })

  it('says that nothing is found, under the heads', async () => {
    await show(rowsOf(20))
    await type('xyz')
    expect(names()).toEqual([])
    expect(host.querySelector('thead')).not.toBeNull()
    expect(host.textContent).toContain('Nothing found')
    expect(host.querySelector('nav')).toBeNull()
  })

  it('clears the search on Escape before anything else hears it', async () => {
    await show(rowsOf(20))
    await type('r2')
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    const escape = () => act(async () => field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    await escape()
    expect(field()!.value).toBe('')
    expect(outer).not.toHaveBeenCalled()
    await escape()
    expect(outer).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', outer)
  })

  it('keeps the pinned row last on the last page, out of the count and of a search', async () => {
    await show([{ id: REST, figure: 1000 }, ...rowsOf(20)])
    expect(names()).not.toContain(REST)
    expect(host.querySelector('nav')!.textContent).toContain('1–16 of 20')
    await press(button('Last page')!)
    expect(names()).toEqual(['R4', 'R3', 'R2', 'R1', REST])
    await type('r')
    await press(button('Last page')!)
    expect(names()).not.toContain(REST)
  })

  it('gives a press anywhere on a row that opens something to the row’s own key (BTN-2793)', async () => {
    const opened: string[] = []
    const keyed: DataColumn<Row> = { ...columns[0]!, cell: (row) => createElement('button', { ...pressKey, type: 'button', onClick: () => opened.push(row.id) }, row.id) }
    function Opens() {
      return useDataTable({ rows: rowsOf(2), columns: [keyed, columns[1]!], rowKey: (row) => row.id, initial: { column: 'figure', down: true }, opens: (row) => row.id === 'R2' }).table
    }
    await act(async () => root.render(createElement(Opens)))
    const [first, second] = [...host.querySelectorAll('tbody tr')]
    await press(first!.querySelectorAll('td')[1]!)
    await press(second!.querySelectorAll('td')[1]!)
    expect(opened).toEqual(['R2'])
    expect(first!.hasAttribute('tabindex')).toBe(false)
  })

  it('gives a column of row actions no head to sort by (BTN-2794)', async () => {
    const acts: DataColumn<Row> = { key: 'acts', label: 'Actions', actions: true, value: () => null, cell: (row) => createElement('button', { type: 'button' }, `menu ${row.id}`) }
    await act(async () => root.render(createElement(Harness, { rows: rowsOf(2), shown: [...columns, acts] })))
    const last = host.querySelector('thead th:last-child')!
    expect(last.querySelector('button.data-table__sort')).toBeNull()
    expect(last.getAttribute('aria-sort')).toBeNull()
    expect(host.querySelectorAll('tbody tr td:last-child button')).toHaveLength(2)
  })

  it('measures a column by every row, not by the shown ones', async () => {
    await show(rowsOf(43))
    const room = host.querySelector('thead th:nth-child(2) .data-table__room')!
    expect(room.children).toHaveLength(43)
    await type('r4')
    expect(room.children).toHaveLength(43)
  })
})
