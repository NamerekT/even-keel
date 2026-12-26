import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TabDownload } from '../browser/download-list.js'
import { DownloadBook, type DownloadBookDeps } from './download-book.js'

const file = (id: string, more: Partial<TabDownload> = {}): TabDownload => ({ id, project: 'p', chat: 'T-1', name: `${id}.txt`, site: 'example.com', by: 'agent', at: 1, size: 1, state: 'ready', ...more })
const ask = { q: '', from: 0, count: 10 }
const refused = (code: string) => expect.objectContaining({ notice: expect.objectContaining({ code }) })

describe('the downloads the hub knows', () => {
  let dir: string
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'ek-book-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  let online = true
  let told: TabDownload[] | undefined
  const deps: DownloadBookDeps = {
    machines: () => [['m1', told]],
    connected: () => online,
    appConnected: () => false,
    same: (device, viewer) => device === 'laptop' && viewer === 'phone',
  }
  beforeEach(() => {
    online = true
    told = [file('a'), file('other', { chat: 'T-2' })]
  })

  it('keeps the list of a machine that is away, over a restart, and gives none of its files', () => {
    const path = join(dir, 'book.json')
    const first = new DownloadBook(path, deps)
    first.settle()
    first.flush()
    online = false
    told = undefined
    const again = new DownloadBook(path, deps)
    expect(again.view('p', 'T-1', 'phone', ask).rows).toMatchObject([{ id: 'a', away: 'machine' }])
    expect(() => again.find('p', 'T-1', 'phone', 'a')).toThrow(refused('browser.fileMachineOffline'))
  })

  it('shows the files of an app to its person alone', () => {
    const book = new DownloadBook(undefined, deps)
    book.appTold('laptop', [file('mine', { at: 2 })])
    expect(book.view('p', 'T-1', 'phone', ask).rows.map((each) => [each.id, each.away])).toEqual([['mine', 'app'], ['a', undefined]])
    expect(book.view('p', 'T-1', 'stranger', ask).rows.map((each) => each.id)).toEqual(['a'])
    expect(() => book.find('p', 'T-1', 'stranger', 'mine')).toThrow(refused('browser.fileGone'))
  })
})
