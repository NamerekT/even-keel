import { describe, expect, it } from 'vitest'
import { NoticeError } from '../../../src/notice/notice.js'
import { encoded, inMemory, unreadable } from './fileCopy.js'

/** What a phone's picker hands over once its content URI is gone: the name and type are there, the bytes are not. */
function dead(name: string): File {
  const file = new File(['gone'], name, { type: 'image/png', lastModified: 7 })
  const fail = () => Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError'))
  Object.defineProperty(file, 'arrayBuffer', { value: fail })
  return file
}

describe('inMemory', () => {
  it('copies each file into memory with its name, type and time', async () => {
    const file = new File(['bytes'], 'shot.png', { type: 'image/png', lastModified: 42 })
    const { files, unread } = await inMemory([file])
    expect(unread).toEqual([])
    expect(files).toHaveLength(1)
    const [copy] = files
    expect(copy).not.toBe(file)
    expect([copy!.name, copy!.type, copy!.lastModified]).toEqual(['shot.png', 'image/png', 42])
    expect(await copy!.text()).toBe('bytes')
  })

  it('leaves out a file it cannot read and names it', async () => {
    const good = new File(['a'], 'a.txt')
    const { files, unread } = await inMemory([dead('shot.png'), good])
    expect(files.map((each) => each.name)).toEqual(['a.txt'])
    expect(unread).toEqual(['shot.png'])
  })
})

describe('unreadable', () => {
  it('names every file that could not be read', () => {
    expect(unreadable(['a.png', 'b.png'])).toEqual({ code: 'file.unreadable', params: { name: 'a.png, b.png' } })
  })
})

describe('encoded', () => {
  it('gives the bytes as base64', async () => {
    expect(await encoded(new File(['hi'], 'a.txt'))).toEqual({ name: 'a.txt', data: 'aGk=' })
  })

  it('turns a failed read into a notice that names the file', async () => {
    const error = await encoded(dead('shot.png')).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(NoticeError)
    expect((error as NoticeError).notice).toEqual({ code: 'file.gone', params: { name: 'shot.png' } })
  })
})
