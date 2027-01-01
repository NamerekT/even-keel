import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DownloadRecords } from '../../src/browser/download-records.js'
import type { AppDownloadNews } from '../../web/src/desktop/bridge.js'
import { PersonDownloads, type DownloadsSettings, type PageItem } from './downloads.js'

let root: string
let system: string
let other: string
let settings: DownloadsSettings
let said: AppDownloadNews[]
let shown: string[]
let records: DownloadRecords
let downloads: PersonDownloads

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ek-downloads-'))
  system = join(root, 'Downloads')
  other = join(root, 'other')
  mkdirSync(system)
  mkdirSync(other)
  settings = { downloadsFolder: null, downloadsAsked: false }
  said = []
  shown = []
  records = new DownloadRecords(join(root, 'userData'))
  downloads = new PersonDownloads({
    system: () => system,
    settings: {
      get current() {
        return settings
      },
      save: (change) => void (settings = { ...settings, ...change }),
    },
    reveal: (path) => void shown.push(path),
    changed: () => {},
    say: (news) => void said.push(news),
  })
  downloads.follow(records)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A file as the app's browser code leaves it for us. */
function taken(content = 'report'): string {
  const path = join(root, 'guid')
  writeFileSync(path, content)
  return path
}

/** A tab's download, with its record as the browser code keeps it. */
async function fromTab(id: string, name: string, content?: string) {
  records.add({ id, project: 'p', chat: 'c', name, site: 'example.com', by: 'person', at: 1, size: 0, state: 'coming' }, { cancel: () => {}, retry: async () => {} })
  const file = await downloads.take(id, taken(content), name)
  records.update(id, { state: 'ready', name: file.name, size: file.size, path: file.path, own: true })
  return file
}

/** A download of the hub's page, as Electron gives it. */
function fromPage(name: string, news: AppDownloadNews[] = []) {
  let path = ''
  let done: (state: 'completed' | 'cancelled' | 'interrupted') => void = () => {}
  const item: PageItem = {
    getFilename: () => name,
    setSavePath: (to) => void (path = to),
    cancel: () => done('cancelled'),
    once: (_event, listener) => void (done = (state) => listener({}, state)),
    on: () => {},
  }
  downloads.fromPage(item, (each) => void news.push(each))
  return {
    news,
    get path() {
      return path
    },
    finish: (content = 'page') => {
      writeFileSync(path, content)
      done('completed')
    },
    break: () => done('interrupted'),
  }
}

describe('a file of a tab', () => {
  it('lies in the system Downloads under its own name, over nothing', async () => {
    writeFileSync(join(system, 'report.csv'), 'mine')
    const file = await fromTab('a', 'report.csv', 'theirs')
    expect(file).toMatchObject({ name: 'report (2).csv', path: join(system, 'report (2).csv') })
    expect(readFileSync(join(system, 'report.csv'), 'utf8')).toBe('mine')
    expect(readFileSync(file.path, 'utf8')).toBe('theirs')
  })

  it('takes a safe name of what the site calls it', async () => {
    const file = await fromTab('a', '..\\..\\evil.txt')
    expect(file.path).toBe(join(system, 'evil.txt'))
  })

  it('lies in the folder the person chose', async () => {
    settings.downloadsFolder = other
    expect((await fromTab('a', 'x.txt')).path).toBe(join(other, 'x.txt'))
  })

  it('goes to the system Downloads when the chosen folder is gone, and says so', async () => {
    settings.downloadsFolder = join(root, 'gone')
    const file = await fromTab('a', 'x.txt')
    expect(file.path).toBe(join(system, 'x.txt'))
    expect(said).toEqual([{ id: 'a', name: 'x.txt', from: 'tab', what: 'saved', missing: true }])
    expect(downloads.state()).toMatchObject({ missing: true, system: false, folder: join(root, 'gone') })
  })

  it('tells nothing when all is well: the list itself shows it', async () => {
    await fromTab('a', 'x.txt')
    expect(said).toEqual([])
  })

  it('says in words that it was not saved, and throws', async () => {
    await expect(downloads.take('a', join(root, 'nothing'), 'x.txt')).rejects.toThrow()
    expect(said).toEqual([{ id: 'a', name: 'x.txt', from: 'tab', what: 'failed', missing: false }])
    expect(readdirSync(system)).toEqual([])
  })
})

describe('the question of the folder', () => {
  it('stands after the first download, not before', async () => {
    expect(downloads.state().ask).toBe(false)
    await fromTab('a', 'x.txt')
    expect(downloads.state()).toMatchObject({ ask: true, folder: system, system: true })
  })

  it('is answered by keeping the folder, and never asked again', async () => {
    await fromTab('a', 'x.txt')
    downloads.stay()
    expect(downloads.state().ask).toBe(false)
    await fromTab('b', 'y.txt')
    expect(downloads.state().ask).toBe(false)
  })

  it('moves the waiting files to the folder chosen, over nothing', async () => {
    writeFileSync(join(other, 'x.txt'), 'mine')
    const first = await fromTab('a', 'x.txt', 'one')
    const second = await fromTab('b', 'y.txt', 'two')
    await downloads.choose(async () => other)
    expect(existsSync(first.path)).toBe(false)
    expect(existsSync(second.path)).toBe(false)
    expect(records.find('a')).toMatchObject({ path: join(other, 'x (2).txt'), name: 'x (2).txt' })
    expect(readFileSync(join(other, 'x (2).txt'), 'utf8')).toBe('one')
    expect(readFileSync(join(other, 'x.txt'), 'utf8')).toBe('mine')
    expect(records.find('b')).toMatchObject({ path: join(other, 'y.txt') })
    expect(settings).toMatchObject({ downloadsFolder: other, downloadsAsked: true })
    expect(downloads.state().ask).toBe(false)
  })

  it('stays when the dialog is closed without a folder', async () => {
    await fromTab('a', 'x.txt')
    await downloads.choose(async () => null)
    expect(downloads.state().ask).toBe(true)
    expect(settings.downloadsAsked).toBe(false)
  })

  it('keeps the file in place when the system Downloads is the folder chosen', async () => {
    const file = await fromTab('a', 'x.txt')
    await downloads.choose(async () => system)
    expect(existsSync(file.path)).toBe(true)
    expect(settings).toMatchObject({ downloadsFolder: null, downloadsAsked: true })
  })

  it('leaves a file the person has moved away alone', async () => {
    const file = await fromTab('a', 'x.txt')
    rmSync(file.path)
    await downloads.choose(async () => other)
    expect(readdirSync(other)).toEqual([])
    expect(said).toEqual([])
  })

  it('is not asked after a choice in the settings', async () => {
    await downloads.choose(async () => other)
    await fromTab('a', 'x.txt')
    expect(downloads.state().ask).toBe(false)
  })
})

describe('a file of the page', () => {
  it('lies in the folder without a dialog, and is told of', () => {
    const file = fromPage('notes.md')
    expect(file.path).toBe(join(system, 'notes.md'))
    file.finish()
    expect(file.news).toEqual([{ id: expect.any(String), name: 'notes.md', from: 'page', what: 'saved', missing: false }])
    expect(downloads.state().ask).toBe(true)
  })

  it('takes a number beside one still on its way', () => {
    const first = fromPage('a.txt')
    const second = fromPage('a.txt')
    expect(basename(first.path)).toBe('a.txt')
    expect(basename(second.path)).toBe('a (2).txt')
  })

  it('moves with the answer, and is shown where it lies', async () => {
    const file = fromPage('notes.md')
    file.finish()
    await downloads.choose(async () => other)
    expect(existsSync(join(other, 'notes.md'))).toBe(true)
    expect(downloads.show(file.news[0]!.id)).toBe(true)
    expect(shown).toEqual([join(other, 'notes.md')])
  })

  it('that comes after the answer moves too', async () => {
    const file = fromPage('slow.bin')
    await downloads.choose(async () => other)
    file.finish()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(existsSync(join(other, 'slow.bin'))).toBe(true)
    expect(existsSync(join(system, 'slow.bin'))).toBe(false)
  })

  it('says that it was not saved', () => {
    const file = fromPage('notes.md')
    file.break()
    expect(file.news).toMatchObject([{ name: 'notes.md', what: 'failed' }])
    expect(downloads.state().ask).toBe(false)
  })
})

describe('the files a press shows', () => {
  it('lists the person\'s files that lie here', async () => {
    const file = await fromTab('a', 'x.txt')
    records.add({ id: 'agent', project: 'p', chat: 'c', name: 'z', site: '', by: 'agent', at: 2, size: 1, state: 'ready', path: file.path }, { cancel: () => {}, retry: async () => {} })
    expect(downloads.state().here).toEqual(['a'])
    expect(downloads.show('a')).toBe(true)
    expect(shown).toEqual([file.path])
  })

  it('says a file moved away is not there, and drops it from the list', async () => {
    const file = await fromTab('a', 'x.txt')
    rmSync(file.path)
    expect(downloads.state().here).toEqual([])
    expect(downloads.show('a')).toBe(false)
    expect(shown).toEqual([])
  })

  it('shows nothing of an id it does not know', () => {
    expect(downloads.show('nope')).toBe(false)
  })

  it('names the file a drag takes by its id, and none that is not there', async () => {
    const file = await fromTab('a', 'x.txt')
    expect(downloads.fileOf('a')).toBe(file.path)
    expect(downloads.fileOf('nope')).toBeNull()
    rmSync(file.path)
    expect(downloads.fileOf('a')).toBeNull()
  })
})
