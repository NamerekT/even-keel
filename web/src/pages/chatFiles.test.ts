import { describe, expect, it } from 'vitest'
import { carriesFiles, clipboardPictures, pastedName, pickedFiles, takenFiles, type ClipboardEntry, type TransferItem } from './chatFiles.js'

const NOW = new Date(2026, 9, 18, 9, 5, 7)

function item(file: File | null, kind = 'file', directory = false): TransferItem {
  return { kind, getAsFile: () => file, webkitGetAsEntry: () => (file === null ? null : { isDirectory: directory }) }
}

describe('pastedName', () => {
  it('names a pasted picture after the moment it was pasted', () => {
    expect(pastedName(new File(['x'], 'image.png', { type: 'image/png' }), NOW)).toBe('paste-20261018-090507.png')
  })

  it('takes the extension from the type', () => {
    expect(pastedName(new File(['x'], 'image.png', { type: 'image/jpeg' }), NOW)).toBe('paste-20261018-090507.jpg')
    expect(pastedName(new File(['x'], 'image.webp', { type: 'image/webp' }), NOW)).toBe('paste-20261018-090507.webp')
    expect(pastedName(new File(['x'], 'image.svg', { type: 'image/svg+xml' }), NOW)).toBe('paste-20261018-090507.svg')
  })

  it('keeps the name of a real file', () => {
    expect(pastedName(new File(['x'], 'screen.png', { type: 'image/png' }), NOW)).toBe('screen.png')
    expect(pastedName(new File(['x'], 'image.txt', { type: 'text/plain' }), NOW)).toBe('image.txt')
  })
})

describe('pickedFiles (BTN-1899)', () => {
  const ios = '81767637326__ABE1500F-18EC-4396-BAE3-3A4C34246A1B'

  it('gives a file a phone camera named by an id a short name after the moment it was picked', () => {
    const [video] = pickedFiles([new File(['x'], `${ios}.MOV`, { type: 'video/quicktime' })], NOW)
    expect(video!.name).toBe('video-20261018-090507.mov')
    expect(video!.type).toBe('video/quicktime')
    expect(pickedFiles([new File(['x'], 'ABE1500F-18EC-4396-BAE3-3A4C34246A1B.jpeg', { type: 'image/jpeg' })], NOW)[0]!.name).toBe('photo-20261018-090507.jpeg')
  })

  it('numbers the ones picked together, so they do not share a name', () => {
    const files = [`${ios}.MOV`, 'IMG_7831.png', `${ios.replace('ABE', 'CDE')}.MOV`].map((name) => new File(['x'], name, { type: name.endsWith('.png') ? 'image/png' : 'video/quicktime' }))
    expect(pickedFiles(files, NOW).map((file) => file.name)).toEqual(['video-20261018-090507.mov', 'IMG_7831.png', 'video-20261018-090507-2.mov'])
  })

  it('keeps a name a person can read, and the same file object for it', () => {
    const file = new File(['x'], 'IMG_7831.png', { type: 'image/png' })
    expect(pickedFiles([file], NOW)[0]).toBe(file)
    expect(pickedFiles([new File(['x'], 'notes-ABE1500F.txt')], NOW)[0]!.name).toBe('notes-ABE1500F.txt')
  })
})

describe('takenFiles', () => {
  it('takes the files and skips folders and other kinds', () => {
    const a = new File(['a'], 'a.txt')
    const b = new File(['b'], 'b.log')
    const folder = new File([], 'docs')
    const items = [item(a), item(null, 'string'), item(folder, 'file', true), item(b)]
    expect(takenFiles(items, NOW)).toEqual([a, b])
  })

  it('renames a pasted picture', () => {
    const [file] = takenFiles([item(new File(['x'], 'image.png', { type: 'image/png' }))], NOW)
    expect(file?.name).toBe('paste-20261018-090507.png')
    expect(file?.type).toBe('image/png')
  })

  it('keeps the name of a dropped picture', () => {
    const file = new File(['x'], 'image.png', { type: 'image/png' })
    expect(takenFiles([item(file)], null)).toEqual([file])
  })

  it('takes a file whose entry is unknown', () => {
    const a = new File(['a'], 'a.txt')
    expect(takenFiles([{ kind: 'file', getAsFile: () => a }], NOW)).toEqual([a])
  })

  it('gives nothing for a link', () => {
    expect(takenFiles([item(null, 'string'), item(null, 'string')], NOW)).toEqual([])
  })
})

describe('carriesFiles', () => {
  it('sees files among the types of a drag', () => {
    expect(carriesFiles(['Files'])).toBe(true)
    expect(carriesFiles(['text/uri-list', 'text/html'])).toBe(false)
  })
})

describe('clipboardPictures', () => {
  function entry(types: Record<string, string>): ClipboardEntry {
    return { types: Object.keys(types), getType: async (type) => new Blob([types[type]!], { type }) }
  }

  const reading = (items: ClipboardEntry[]) => ({ read: async () => items })

  it('takes the picture of each clipboard item, named as a pasted picture', async () => {
    const read = await clipboardPictures(reading([entry({ 'text/html': '<img>', 'image/png': 'png' }), entry({ 'image/jpeg': 'jpg' })]), NOW)
    expect('files' in read).toBe(true)
    if (!('files' in read)) return
    expect(read.files.map((file) => [file.name, file.type])).toEqual([
      ['paste-20261018-090507.png', 'image/png'],
      ['paste-20261018-090507.jpg', 'image/jpeg'],
    ])
    expect(await read.files[0]!.text()).toBe('png')
  })

  it('answers empty when the clipboard holds no picture', async () => {
    expect(await clipboardPictures(reading([entry({ 'text/plain': 'hello' })]), NOW)).toEqual({ problem: 'empty' })
    expect(await clipboardPictures(reading([]), NOW)).toEqual({ problem: 'empty' })
  })

  it('answers denied when the browser refuses the read', async () => {
    const refusing = { read: () => Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError')) }
    expect(await clipboardPictures(refusing, NOW)).toEqual({ problem: 'denied' })
  })

  it('asks the clipboard within the press itself, before anything awaits', () => {
    let asked = false
    void clipboardPictures({ read: async () => ((asked = true), []) }, NOW)
    expect(asked).toBe(true)
  })
})
