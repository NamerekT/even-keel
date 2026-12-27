import { EventEmitter } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Download, Page } from 'playwright-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DownloadRecords } from './download-records.js'
import type { Guard } from './gate.js'
import { TabFiles, type FileDeps } from './tab-files.js'

let root: string
let session: string
let folder: string
let records: DownloadRecords

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ek-tab-files-'))
  session = join(root, 'session')
  folder = join(root, 'Downloads')
  mkdirSync(session)
  mkdirSync(folder)
  records = new DownloadRecords(join(root, 'userData'))
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

/** What a person or the agent takes from a page, with the file of the browser's own folder. */
async function take(by: 'agent' | 'person', own?: FileDeps['own']): Promise<TabFiles> {
  const page = Object.assign(new EventEmitter(), { isClosed: () => false, url: () => 'https://example.com/' }) as unknown as Page
  const files = new TabFiles('main', page, {} as Guard, {
    folder: () => session,
    staging: join(root, 'staging'),
    downloads: { tooLarge: () => false, progress: () => undefined },
    limit: 100,
    downloadLimit: 100,
    records,
    whose: { project: 'p', chat: 'c' },
    by: () => by,
    keeps: true,
    ...(own !== undefined && { own }),
  })
  const temp = join(root, 'guid')
  writeFileSync(temp, 'bytes')
  const download = { suggestedFilename: () => 'report.csv', url: () => 'https://example.com/report.csv', path: async () => temp, delete: async () => {}, cancel: async () => {} } as unknown as Download
  ;(page as unknown as EventEmitter).emit('download', download)
  await files.downloaded(2_000)
  return files
}

const takes: FileDeps['own'] = async (_id, from, name) => {
  copyFileSync(from, join(folder, name))
  return { name, path: join(folder, name), size: 5 }
}

describe("the person's download in a tab of the app", () => {
  it('goes to their folder alone, and the session hears nothing', async () => {
    const files = await take('person', takes)
    const [row] = records.list()
    expect(row).toMatchObject({ state: 'ready', name: 'report.csv', size: 5, by: 'person' })
    expect(records.find(row!.id)).toMatchObject({ path: join(folder, 'report.csv'), own: true })
    expect(existsSync(join(session, '.temp'))).toBe(false)
    expect(files.told()).toEqual([])
  })

  it('is broken when it could not be written', async () => {
    await take('person', async () => Promise.reject(new Error('full')))
    expect(records.list()[0]).toMatchObject({ state: 'broken' })
  })

  it('leaves the agent its own as before', async () => {
    await take('agent', takes)
    expect(existsSync(join(session, '.temp', 'downloads', 'report.csv'))).toBe(true)
    expect(existsSync(join(folder, 'report.csv'))).toBe(false)
  })
})
