/** What `DataTable` does with its rows before it cuts them into pages (BTN-2790). */

export interface TableSort {
  column: string
  down: boolean
}

/** The words of one part of the query are all wanted, a comma is "or"; a query with no word lets everything through. */
export function matchesSearch(text: string, query: string): boolean {
  const wanted = query
    .toLowerCase()
    .split(',')
    .map((part) => part.split(/\s+/).filter(Boolean))
    .filter((words) => words.length > 0)
  const lower = text.toLowerCase()
  return wanted.length === 0 || wanted.some((words) => words.every((word) => lower.includes(word)))
}

/** A row without a value (`null`) stands last in either direction; equal rows go by their key. */
export function sortRows<Row>(rows: readonly Row[], value: (row: Row) => string | number | null, down: boolean, keyOf: (row: Row) => string, language: string): Row[] {
  const order = (left: string | number, right: string | number) =>
    typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), language, { numeric: true })
  return [...rows].sort((a, b) => {
    const left = value(a)
    const right = value(b)
    const byValue = left === null || right === null ? Number(left === null) - Number(right === null) : (down ? -1 : 1) * order(left, right)
    return byValue || keyOf(a).localeCompare(keyOf(b), language, { numeric: true })
  })
}
