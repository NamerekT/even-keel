import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { NoticeError } from '../notice/notice.js'
import { openDatabase } from '../storage/database.js'
import { BuiltinFiles, readLimited, sniffedType } from './files.js'
import { BuiltinStore, type TaskKey } from './store.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const DAY = 24 * 60 * 60 * 1000
// Each test runs a few PGlite queries: under the full `npm test` on Windows the default 5 s ran out (BTN-1916).
const SLOW = 30_000

let db: PGlite
let store: BuiltinStore
let dir: string
let files: BuiltinFiles
let task: TaskKey
let logged: string[]

const failure = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    return error instanceof NoticeError ? error.notice : error
  }
  throw new Error('no failure')
}

async function* chunks(...parts: Buffer[]) {
  for (const part of parts) yield new Uint8Array(part)
}

const text = async (body: AsyncIterable<Uint8Array>) => {
  const parts: Buffer[] = []
  for await (const part of body) parts.push(Buffer.from(part))
  return Buffer.concat(parts)
}

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_task_labels, builtin_relations, builtin_comments, builtin_files')
  store = new BuiltinStore(db, ({ number }) => `ABC-${number}`)
  dir = join(mkdtempSync(join(tmpdir(), 'ek-files-')), 'files')
  logged = []
  files = new BuiltinFiles(store, dir, (line) => logged.push(line))
  task = { project: ABC, number: await store.create({ project: ABC, title: 'Parse the example input' }) }
}, SLOW)

describe('attachments', { timeout: SLOW }, () => {
  it('keeps the same bytes once on disk, and twice into one task gives the record it has', async () => {
    const other = { project: ABC, number: await store.create({ project: ABC, title: 'Accept the second input format' }) }
    const first = await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    const again = await files.add(task, { name: 'copy.png', type: 'image/png', bytes: PNG })
    const elsewhere = await files.add(other, { name: 'shot.png', type: 'image/png', bytes: PNG })
    expect(again).toEqual(first)
    expect(elsewhere.id).not.toBe(first.id)
    expect(first).toMatchObject({ name: 'screenshot.png', size: PNG.length, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(readdirSync(dir)).toEqual([first.sha256])
    expect((await files.list(task)).map((each) => [each.name, each.path, each.missing])).toEqual([['screenshot.png', join(dir, first.sha256), false]])
  })

  it('moves the task\'s version for a new record only', async () => {
    const before = (await store.get(task))!.version
    await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    expect((await store.get(task))!.version).toBe(before + 1)
  })

  it('serves a picture as itself and anything else as bytes, whatever the browser declared', async () => {
    const picture = await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    const drawing = await files.add(task, { name: 'drawing.svg', type: 'image/svg+xml', bytes: SVG })
    const page = await files.add(task, { name: 'picture.svg', type: 'image/svg+xml', bytes: Buffer.from('<!doctype html><script>alert(1)</script>') })
    const served = await files.read(task, picture.sha256)
    expect(served).toMatchObject({ type: 'image/png', size: PNG.length, name: 'screenshot.png' })
    expect(await text(served!.body)).toEqual(PNG)
    expect(await files.read(task, drawing.sha256)).toMatchObject({ type: 'image/svg+xml', name: 'drawing.svg' })
    expect(await files.read(task, page.sha256)).toMatchObject({ type: 'application/octet-stream', name: 'picture.svg' })
    expect(await files.read(task, '../../even-keel.log')).toBeUndefined()
    expect(await files.read(task, 'b'.repeat(64))).toBeUndefined()
  })

  it('serves the bytes of a removed record until the sweep, so an undone edit shows the picture again', async () => {
    const picture = await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    expect(await files.remove(task, picture.id)).toBe(true)
    expect(await files.list(task)).toEqual([])
    expect(await files.read(task, picture.sha256)).toMatchObject({ type: 'image/png', name: undefined })
  })

  describe('the size of a picture (BTN-2255)', () => {
    const drawing = (width: number, height: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`)
    const listed = async (of = task) => (await files.list(of)).map((each) => [each.name, each.picture])

    it('is kept with the upload, and a file without one is known to have none', async () => {
      await files.add(task, { name: 'a.svg', type: 'image/svg+xml', bytes: drawing(1600, 900) })
      await files.addBySession(task, [{ name: 'b.txt', type: 'text/plain', bytes: Buffer.from('log') }])
      expect((await store.files(task)).map((each) => [each.name, each.picture])).toEqual([['a.svg', { width: 1600, height: 900 }], ['b.txt', null]])
    })

    it('of a file from before is read at the first listing and kept for every task with it, moving no version', async () => {
      const other = { project: ABC, number: await store.create({ project: ABC, title: 'Accept the second input format' }) }
      const picture = await files.add(task, { name: 'a.svg', type: 'image/svg+xml', bytes: drawing(1600, 900) })
      await files.add(other, { name: 'b.svg', type: 'image/svg+xml', bytes: drawing(1600, 900) })
      await db.exec('update builtin_files set width = null, height = null')
      const before = (await store.get(task))!.version
      expect(await listed()).toEqual([['a.svg', { width: 1600, height: 900 }]])
      expect((await store.get(task))!.version).toBe(before)
      rmSync(join(dir, picture.sha256))
      expect(await listed(other)).toEqual([['b.svg', { width: 1600, height: 900 }]])
    })

    it('of a file gone from the disk stays unread', async () => {
      const picture = await files.add(task, { name: 'a.svg', type: 'image/svg+xml', bytes: drawing(1600, 900) })
      await db.exec('update builtin_files set width = null, height = null')
      rmSync(join(dir, picture.sha256))
      expect(await listed()).toEqual([['a.svg', undefined]])
    })
  })

  describe('the ceiling of what sessions put into a task (BTN-2205)', () => {
    const MB = 1024 * 1024
    const near = { name: 'big.mp4', type: 'video/mp4', size: 100 * MB - 20, sha256: 'c'.repeat(64) }
    const upload = (name: string, size: number, fill = name) => ({ name, type: 'text/plain', bytes: Buffer.alloc(size, fill) })
    const seed = () => store.addFiles(task, [near], 100 * MB)
    const names = async () => (await files.list(task)).map((each) => each.name)

    it('takes files up to the sum and refuses the one past it, all or none, leaving no bytes', async () => {
      await seed()
      await files.addBySession(task, [upload('a.txt', 15)])
      const before = (await store.get(task))!.version
      const refused = files.addBySession(task, [upload('b.txt', 3), upload('d.txt', 3)])
      await expect(refused).rejects.toThrow(/^the files are 6 B on top of the 100 MB already there, more than the 100 MB sessions may attach to one task\. Nothing was written\. Do not retry with the same file/)
      expect(await names()).toEqual(['big.mp4', 'a.txt'])
      expect(readdirSync(dir)).toHaveLength(1)
      expect((await store.get(task))!.version).toBe(before)
      await files.addBySession(task, [upload('b.txt', 5)])
    })

    it('counts the same file once, in one call and in the task already', async () => {
      await seed()
      const twice = await files.addBySession(task, [upload('a.txt', 15), upload('copy.txt', 15, 'a.txt')])
      expect(twice[1]).toEqual(twice[0])
      await files.addBySession(task, [upload('again.txt', 15, 'a.txt')])
      expect(await names()).toEqual(['big.mp4', 'a.txt'])
    })

    it('neither holds nor counts what the user adds, and a session naming such a file takes no room', async () => {
      await seed()
      await files.add(task, upload('user.txt', 500))
      await files.addBySession(task, [upload('same.txt', 500, 'user.txt'), upload('a.txt', 20)])
      expect(await names()).toEqual(['big.mp4', 'user.txt', 'a.txt'])
    })

    it('checks a task not created yet, and a removed file frees its room', async () => {
      await expect(files.checkSession(null, [upload('a.txt', 20)])).resolves.toBeUndefined()
      const [big] = await seed()
      await expect(files.checkSession(task, [upload('a.txt', 21)])).rejects.toThrow(/21 B on top/)
      await files.remove(task, big!.id)
      await files.addBySession(task, [upload('a.txt', 21)])
      expect(await names()).toEqual(['a.txt'])
    })
  })

  it('marks a record without its file missing and logs it', async () => {
    const picture = await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    rmSync(join(dir, picture.sha256))
    expect((await files.list(task, 'ABC-1')).map((each) => each.missing)).toEqual([true])
    expect(logged).toEqual([expect.stringContaining(`ABC-1: the attachment screenshot.png has no file ${picture.sha256}`)])
  })

  it('reads an upload up to the limit and refuses a bigger one', async () => {
    expect(await readLimited(chunks(PNG.subarray(0, 4), PNG.subarray(4)), PNG.length, 'screenshot.png')).toEqual(PNG)
    expect(await failure(readLimited(chunks(PNG, Buffer.from([1])), PNG.length, 'big.png'))).toEqual({
      code: 'builtin.fileTooLarge', params: { name: 'big.png', limit: PNG.length },
    })
  })

  // A browser reads no answer before it has sent the whole body (BTN-1534): the rest is read and thrown away.
  it('reads a body past the limit to its end before refusing it, and refuses a declared bigger one unread', async () => {
    let read = 0
    async function* counted(count: number) {
      for (let index = 0; index < count; index++) {
        read++
        yield PNG
      }
    }
    expect(await failure(readLimited(counted(5), PNG.length, 'big.png'))).toMatchObject({ code: 'builtin.fileTooLarge' })
    expect(read).toBe(5)
    read = 0
    expect(await failure(readLimited(counted(5), PNG.length, 'big.png', PNG.length * 5))).toMatchObject({ code: 'builtin.fileTooLarge' })
    expect(read).toBe(0)
    expect(await readLimited(counted(1), PNG.length, 'screenshot.png', PNG.length)).toEqual(PNG)
  })

  it('names a picture by its first bytes only', () => {
    expect(sniffedType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(sniffedType(Buffer.from('GIF89a'))).toBe('image/gif')
    expect(sniffedType(Buffer.from('RIFF\0\0\0\0WEBP'))).toBe('image/webp')
    expect(sniffedType(Buffer.from('BM\0\0'))).toBe('image/bmp')
    expect(sniffedType(SVG)).toBe('image/svg+xml')
    expect(sniffedType(Buffer.from('<html><body>hi</body></html>'))).toBe('application/octet-stream')
    expect(sniffedType(Buffer.from('<svgs>not a drawing</svgs>'))).toBe('application/octet-stream')
    expect(sniffedType(Buffer.from('plain text'))).toBe('application/octet-stream')
  })

  it('knows an SVG after a byte order mark, an XML declaration, comments and a doctype', () => {
    const animated = [
      '﻿<?xml version="1.0" encoding="UTF-8"?>',
      '<!-- Generator: an editor -->',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [ <!ENTITY ns "x"> ]>',
      '\n<svg',
      ' xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
      '<style>@keyframes spin { to { transform: rotate(360deg) } } circle { animation: spin 2s infinite }</style>',
      '<circle r="8"><animate attributeName="r" values="8;12;8" dur="1s" repeatCount="indefinite"/></circle></svg>',
    ].join('\n')
    expect(sniffedType(Buffer.from(animated))).toBe('image/svg+xml')
    expect(sniffedType(Buffer.from('<svg>'))).toBe('image/svg+xml')
    expect(sniffedType(Buffer.from('<?xml version="1.0"?><note/>'))).toBe('application/octet-stream')
  })

  it('sees past comments and a doctype in linear time, never backtracking over them', () => {
    const started = Date.now()
    expect(sniffedType(Buffer.from(`${'<!---->'.repeat(500)}x`))).toBe('application/octet-stream')
    expect(sniffedType(Buffer.from(`<!DOCTYPE svg [${']'.repeat(2000)}`))).toBe('application/octet-stream')
    expect(sniffedType(Buffer.from(`<!DOCTYPE svg${' '.repeat(4000)}`))).toBe('application/octet-stream')
    expect(Date.now() - started).toBeLessThan(500)
    expect(sniffedType(Buffer.from('<!-- a --- b ---><!DOCTYPE svg [ <!ENTITY e "x"> ] ><svg/>'))).toBe('image/svg+xml')
  })
})

describe('sweep', { timeout: SLOW }, () => {
  it('removes a file no record points at once it is a day old, and leaves the rest', async () => {
    const kept = await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    const dropped = await files.add(task, { name: 'drawing.svg', type: 'image/svg+xml', bytes: SVG })
    await files.remove(task, dropped.id)
    const fresh = 'c'.repeat(64)
    writeFileSync(join(dir, fresh), 'fresh')
    writeFileSync(join(dir, '.upload-1.tmp'), 'half')
    const old = new Date(Date.now() - DAY - 60_000)
    for (const name of [kept.sha256, dropped.sha256, '.upload-1.tmp']) utimesSync(join(dir, name), old, old)
    expect((await files.sweep(DAY)).sort()).toEqual([dropped.sha256, '.upload-1.tmp'].sort())
    expect(readdirSync(dir).sort()).toEqual([kept.sha256, fresh].sort())
  })

  it('keeps old bytes uploaded again, since the upload freshens them', async () => {
    const picture = await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    await files.remove(task, picture.id)
    const old = new Date(Date.now() - DAY - 60_000)
    utimesSync(join(dir, picture.sha256), old, old)
    await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    await store.removeFile(task, (await store.files(task))[0]!.id)
    expect(await files.sweep(DAY)).toEqual([])
    expect(existsSync(join(dir, picture.sha256))).toBe(true)
  })

  it('takes the attachments of a deleted task', async () => {
    const picture = await files.add(task, { name: 'screenshot.png', type: 'image/png', bytes: PNG })
    await store.remove(task)
    utimesSync(join(dir, picture.sha256), new Date(0), new Date(0))
    expect(await files.sweep(DAY)).toEqual([picture.sha256])
  })

  it('does nothing without the folder', async () => {
    expect(await files.sweep(DAY)).toEqual([])
  })
})
