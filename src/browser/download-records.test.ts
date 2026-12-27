import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { viewOf, type DownloadRow } from './download-list.js'
import { DownloadRecords, type DownloadRecord } from './download-records.js'

const row = (id: string, at: number, more: Partial<DownloadRow> = {}): DownloadRow => ({ id, project: 'p', chat: 'c', name: `${id}.txt`, site: 'example.com', by: 'agent', at, size: 10, state: 'ready', ...more })
const none = { cancel: () => {}, retry: async () => {} }

describe('the list of a chat', () => {
  const all = Array.from({ length: 12 }, (_, index) => row(`f${index}`, index))

  it('shows the five newest under the button, newest first', () => {
    const view = viewOf(all, { q: '', from: 0, count: 3 })
    expect(view.recent.map((each) => each.id)).toEqual(['f11', 'f10', 'f9', 'f8', 'f7'])
    expect([view.total, view.found, view.rows.length]).toEqual([12, 12, 3])
  })

  it('gives one page of those the search finds by name and site', () => {
    const view = viewOf([...all, row('other', 99, { site: 'docs.example.org' })], { q: 'EXAMPLE.ORG', from: 0, count: 10 })
    expect([view.found, view.total, view.rows.map((each) => each.id)]).toEqual([1, 13, ['other']])
  })

  it('tells the share of what is on its way and the newest finished file', () => {
    const view = viewOf([row('a', 1, { state: 'broken', by: 'person' }), row('b', 2, { state: 'coming', got: 5 })], { q: '', from: 0, count: 0 })
    expect([view.coming, view.news]).toEqual([50, { at: 1, failed: true, by: 'person' }])
  })
})

describe('the files of this computer', () => {
  let dir: string
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'ek-downloads-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const record = (records: DownloadRecords, id: string, more: Partial<DownloadRecord> = {}): void => records.add({ ...row(id, 1), ...more }, none)

  it('outlive the process, and what was coming did not come', () => {
    const first = new DownloadRecords(dir)
    record(first, 'a', { state: 'coming', url: 'https://example.com/a' })
    first.flush()
    expect(new DownloadRecords(dir).list()).toMatchObject([{ id: 'a', state: 'broken', url: 'https://example.com/a' }])
  })

  it('never tell a path, and tell a deleted file as such', () => {
    const records = new DownloadRecords(dir)
    const path = join(dir, 'a.txt')
    writeFileSync(path, 'x')
    record(records, 'a', { path, root: dir, url: 'https://example.com/a' })
    expect(records.list()).toEqual([row('a', 1)])
    rmSync(path)
    expect(records.list()[0]!.state).toBe('gone')
  })

  it('forget the oldest of a chat past the limit, with the copy kept for it', () => {
    const records = new DownloadRecords(dir, 2)
    mkdirSync(records.keptDir, { recursive: true })
    const kept = join(records.keptDir, 'a')
    writeFileSync(kept, 'x')
    record(records, 'a', { path: kept, root: records.keptDir })
    record(records, 'b')
    record(records, 'other', { chat: 'c2' })
    record(records, 'c')
    expect(records.list().map((each) => each.id)).toEqual(['b', 'other', 'c'])
    expect(existsSync(kept)).toBe(false)
  })

  it('never delete a file in the person\'s own folder', () => {
    const records = new DownloadRecords(dir, 1)
    const own = join(dir, 'Downloads.txt')
    writeFileSync(own, 'x')
    record(records, 'a', { path: own, root: dir, own: true })
    record(records, 'b')
    expect(records.find('a')).toBeUndefined()
    expect(existsSync(own)).toBe(true)
  })

  it('name the person\'s files that lie here, and tell no page of it', () => {
    const records = new DownloadRecords(dir)
    const path = join(dir, 'a.txt')
    writeFileSync(path, 'x')
    record(records, 'own', { path, root: dir, own: true })
    record(records, 'agents', { path, root: dir })
    record(records, 'coming', { own: true, state: 'coming' })
    record(records, 'gone', { path: join(dir, 'moved.txt'), root: dir, own: true })
    expect(records.here()).toEqual(['own'])
    expect(records.list()[0]).toEqual(row('own', 1))
  })
})
