import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { entries as readEntries, indexRows } from './unverified-entries.js'

const docs = new URL('../docs/', import.meta.url)
const read = (path: string): string => readFileSync(new URL(path, docs), 'utf8').replace(/\r\n/g, '\n')

const entries = () => readEntries(fileURLToPath(docs))

// Plain numbers are closed: parallel tasks took the same "next free" one (BTN-2581).
const LAST_NUMBER = 594
const NUMBER = /^(\d+)([a-z]*)(\d*)$/
const KEY = /^(BTN|EKR)-(\d+)([a-z]*)$/

const valid = (id: string): boolean => KEY.test(id) || (NUMBER.test(id) && Number(NUMBER.exec(id)![1]) <= LAST_NUMBER)
/** Numbers go first, then task keys. */
const order = (id: string): [string, number, string, number] => {
  const key = KEY.exec(id)
  if (key) return [key[1]!, Number(key[2]), key[3]!, -1]
  const parts = NUMBER.exec(id)!
  return ['', Number(parts[1]), parts[2]!, parts[3] === '' ? -1 : Number(parts[3])]
}
const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const compare = (a: string, b: string): number => {
  const [ap, an, al, ad] = order(a)
  const [bp, bn, bl, bd] = order(b)
  return text(ap, bp) || an - bn || text(al, bl) || ad - bd
}

describe('docs/unverified.md index', () => {
  const rows = indexRows(read('unverified.md'))

  it('puts every row into one of the three sections', () => {
    const allowed = ['Check first', 'Then', 'Waiting for the event / not checked by choice']
    expect(rows.filter((row) => !allowed.includes(row.section)).map((row) => row.id)).toEqual([])
    expect(rows.length).toBeGreaterThan(100)
  })

  it('uses unique IDs of the permanent form', () => {
    const ids = rows.map((row) => row.id)
    expect(ids.filter((id) => !valid(id))).toEqual([])
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
  })

  it('takes a new ID from the task key, not the next number', () => {
    expect(['0', '37h1', '594', 'BTN-2550', 'BTN-2550a', 'EKR-269'].filter((id) => !valid(id))).toEqual([])
    expect(['595', '595a', 'BTN-2550-2', 'TSK-1'].filter(valid)).toEqual([])
  })

  it('orders numbers before keys, keys by task and letter', () => {
    const ids = ['EKR-2', 'BTN-1000', 'BTN-999a', '594', 'BTN-999', '37h1', '1a']
    expect(ids.sort(compare)).toEqual(['1a', '37h1', '594', 'BTN-999', 'BTN-999a', 'BTN-1000', 'EKR-2'])
  })

  it('links every row to an existing entry heading', () => {
    const known = new Set(entries().map((entry) => `${entry.file}#${entry.anchor}`))
    expect(rows.filter((row) => !known.has(`${row.file}#${row.anchor}`)).map((row) => row.id)).toEqual([])
  })

  it('has exactly one row for every entry heading', () => {
    const count = new Map<string, number>()
    for (const row of rows) count.set(`${row.file}#${row.anchor}`, (count.get(`${row.file}#${row.anchor}`) ?? 0) + 1)
    const wrong = entries()
      .filter((entry) => count.get(`${entry.file}#${entry.anchor}`) !== 1)
      .map((entry) => `${entry.file}: ${entry.heading}`)
    expect(wrong).toEqual([])
  })

  it('keeps every section ordered by ID', () => {
    for (const section of new Set(rows.map((row) => row.section))) {
      const ids = rows.filter((row) => row.section === section).map((row) => row.id)
      expect(ids, section).toEqual([...ids].sort(compare))
    }
  })

  it('names a check task or a dash in the Task cell', () => {
    expect(rows.filter((row) => !/^(—|(BTN|EKR)-\d+)$/.test(row.task)).map((row) => row.id)).toEqual([])
  })
})
