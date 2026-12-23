import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fileInside, withFiles } from './folder.js'

describe('the files of a session\'s folder', () => {
  let top: string
  let folder: string

  beforeEach(() => {
    top = realpathSync.native(mkdtempSync(join(tmpdir(), 'even-keel-folder-')))
    folder = join(top, 'work')
    mkdirSync(join(folder, 'docs'), { recursive: true })
    mkdirSync(join(top, 'work-2'))
    writeFileSync(join(folder, 'docs', 'a.txt'), 'abc')
    writeFileSync(join(folder, '..notes.txt'), 'n')
    writeFileSync(join(top, 'secret.txt'), 'x')
    writeFileSync(join(top, 'work-2', 'b.txt'), 'x')
  })
  afterEach(() => rmSync(top, { recursive: true, force: true }))

  it('finds a file by a path from the folder and by a whole one', async () => {
    const found = { path: join(folder, 'docs', 'a.txt'), size: 3 }
    expect(await fileInside(folder, 'docs/a.txt')).toEqual(found)
    expect(await fileInside(folder, join(folder, 'docs', 'a.txt'))).toEqual(found)
    expect(await fileInside(folder, 'docs/../docs/a.txt')).toEqual(found)
    expect(await fileInside(folder, '..notes.txt')).toEqual({ path: join(folder, '..notes.txt'), size: 1 })
  })

  it.each(['../secret.txt', 'docs/../../secret.txt', '../work-2/b.txt', '../no-such.txt'])('refuses %s, whether or not it exists', async (named) => {
    expect(await fileInside(folder, named)).toBe('outside')
    expect(await fileInside(folder, join(folder, named))).toBe('outside')
  })

  it('refuses a link that leads out of the folder and follows one that stays in it', async () => {
    // A junction needs no rights on Windows; elsewhere the type is ignored.
    symlinkSync(join(top, 'work-2'), join(folder, 'out'), 'junction')
    symlinkSync(join(folder, 'docs'), join(folder, 'in'), 'junction')
    expect(await fileInside(folder, 'out/b.txt')).toBe('outside')
    expect(await fileInside(folder, 'in/a.txt')).toEqual({ path: join(folder, 'docs', 'a.txt'), size: 3 })
  })

  it('works in a folder that is a link itself', async () => {
    symlinkSync(folder, join(top, 'link'), 'junction')
    const found = { path: join(folder, 'docs', 'a.txt'), size: 3 }
    expect(await fileInside(join(top, 'link'), 'docs/a.txt')).toEqual(found)
    expect(await fileInside(join(top, 'link'), join(folder, 'docs', 'a.txt'))).toEqual(found)
  })

  it.each(['no-such.txt', 'docs', '.', 'docs/a.txt\0.png'])('takes %j for no file', async (named) => {
    expect(await fileInside(folder, named)).toBe('gone')
  })

  it('puts real paths into the steps, or refuses them all', async () => {
    const click = { do: 'click', on: 'e1' } as const
    expect(await withFiles([click, { do: 'attach', on: 'e2', files: ['docs/a.txt'] }], folder)).toEqual([click, { do: 'attach', on: 'e2', files: [join(folder, 'docs', 'a.txt')] }])
    await expect(withFiles([click, { do: 'attach', on: 'e2', files: ['../secret.txt'] }], folder)).rejects.toThrow("../secret.txt is outside this session's folder, and only its files are attached; nothing was done")
    await expect(withFiles([{ do: 'attach', on: 'e2', files: ['x'] }], folder)).rejects.toThrow('there is no file x; nothing was done')
    await expect(withFiles([{ do: 'attach', on: 'e2', files: ['docs/a.txt'] }], undefined)).rejects.toThrow('has no folder')
    expect(await withFiles([click], undefined)).toEqual([click])
  })
})
