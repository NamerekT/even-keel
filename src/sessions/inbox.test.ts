import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { freeName, inboxFile, inboxFileIn, inboxName, saveInbox } from './inbox.js'

const dirs: string[] = []
const workdir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('inboxName', () => {
  it('drops folders and reserved characters', () => {
    expect(inboxName('../../etc/passwd')).toBe('passwd')
    expect(inboxName('C:\\a\\b:c?.png')).toBe('b_c_.png')
    expect(inboxName(' .. ')).toBe('file')
  })

  it('keeps the extension of a long name', () => {
    const name = inboxName(`${'x'.repeat(300)}.png`)
    expect(name.length).toBeLessThanOrEqual(120)
    expect(name.endsWith('.png')).toBe(true)
  })
})

describe('freeName', () => {
  it('numbers a taken name before its extension', () => {
    const taken = new Set(['a.png', 'a (2).png'])
    expect(freeName('a.png', (name) => taken.has(name))).toBe('a (3).png')
    expect(freeName('b.png', (name) => taken.has(name))).toBe('b.png')
  })
})

describe('saveInbox', () => {
  it('writes the files into an inbox that ignores itself', async () => {
    const dir = workdir()
    const paths = await saveInbox(dir, [
      { name: 'a.txt', data: Buffer.from('one') },
      { name: 'a.txt', data: Buffer.from('two') },
    ])
    expect(paths).toEqual([join(dir, '.temp', 'inbox', 'a.txt'), join(dir, '.temp', 'inbox', 'a (2).txt')])
    expect(readFileSync(paths[1]!, 'utf8')).toBe('two')
    expect(readFileSync(join(dir, '.temp', 'inbox', '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('unpacks an archive into its own folder and keeps one that fails', async () => {
    const dir = workdir()
    const unpacked = await saveInbox(dir, [{ name: 'logs.zip', data: Buffer.from('zip') }], async () => {})
    expect(unpacked).toEqual([join(dir, '.temp', 'inbox', 'logs') + sep])
    expect(existsSync(join(dir, '.temp', 'inbox', 'logs.zip'))).toBe(false)

    const kept = await saveInbox(dir, [{ name: 'logs.zip', data: Buffer.from('zip') }], async () => {
      throw new Error('bad archive')
    })
    expect(kept).toEqual([join(dir, '.temp', 'inbox', 'logs.zip')])
    expect(existsSync(join(dir, '.temp', 'inbox', 'logs (2)'))).toBe(false)
  })
})

describe('inboxFile', () => {
  const sent = [
    'C:\\repos\\example\\.temp\\inbox\\order.png',
    '/home/john/example/.temp/inbox/shot.JPG',
    'C:\\repos\\example\\notes.png',
    'C:\\repos\\example\\.temp\\inbox\\log.txt',
    '/home/john/example/.temp/inbox/clip.MP4',
    '/home/john/example/demo.webm',
  ]

  it('finds a picture the session was sent in an inbox folder, by its name', () => {
    expect(inboxFile(sent, 'order.png')).toEqual({ path: sent[0], type: 'image/png' })
    expect(inboxFile(sent, 'shot.JPG')).toEqual({ path: sent[1], type: 'image/jpeg' })
  })

  it('finds a video the session was sent in an inbox folder (BTN-1704)', () => {
    expect(inboxFile(sent, 'clip.MP4')).toEqual({ path: sent[4], type: 'video/mp4' })
  })

  it('finds any other file sent, one of an unknown type as bytes to download (BTN-2217)', () => {
    const files = ['notes.md', 'page.html', 'data.xlsx', 'Makefile'].map((name) => `/home/john/example/.temp/inbox/${name}`)
    expect(inboxFile(sent, 'log.txt')).toEqual({ path: sent[3], type: 'text/plain; charset=utf-8' })
    expect(inboxFile(files, 'notes.md')).toEqual({ path: files[0], type: 'text/markdown; charset=utf-8' })
    for (const [index, name] of ['page.html', 'data.xlsx', 'Makefile'].entries()) {
      expect(inboxFile(files, name), name).toEqual({ path: files[index + 1], type: 'application/octet-stream' })
    }
  })

  it('refuses a file outside an inbox folder, one not sent and a folder', () => {
    expect(inboxFile(sent, 'notes.png')).toBeUndefined()
    expect(inboxFile(sent, 'other.png')).toBeUndefined()
    expect(inboxFile(['/home/john/example/src/log.txt', '/home/john/inbox/log.txt'], 'log.txt')).toBeUndefined()
    expect(inboxFile(['/home/john/example/.temp/inbox/logs/'], 'logs')).toBeUndefined()
    expect(inboxFile(['/home/john/example/.temp/inbox/logs/'], '')).toBeUndefined()
    expect(inboxFile(sent, 'demo.webm')).toBeUndefined()
  })
})

describe('inboxFileIn', () => {
  it('finds a picture in the inbox of the session folder before the transcript names it', () => {
    const dir = workdir()
    expect(inboxFileIn(dir, 'order.png')).toEqual({ path: join(dir, '.temp', 'inbox', 'order.png'), type: 'image/png' })
    expect(inboxFileIn(dir, 'clip.mov')).toEqual({ path: join(dir, '.temp', 'inbox', 'clip.mov'), type: 'video/quicktime' })
    expect(inboxFileIn(dir, 'log.txt')).toEqual({ path: join(dir, '.temp', 'inbox', 'log.txt'), type: 'text/plain; charset=utf-8' })
  })

  it('refuses a name with folders, a name inboxName would change, and no folder', () => {
    const dir = workdir()
    for (const name of ['../order.png', '..\\order.png', 'sub/order.png', 'C:\\order.png', '..', ' order.png', '']) {
      expect(inboxFileIn(dir, name), name).toBeUndefined()
    }
    expect(inboxFileIn(null, 'order.png')).toBeUndefined()
  })
})
