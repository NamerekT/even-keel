import { describe, expect, it } from 'vitest'
import { carriesFiles, clipboardPictures, distinctNames, pastedName, pickedFiles, takenFiles, type ClipboardEntry, type TransferItem } from './chatFiles.js'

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
    for (const name of ['screenshot.png', '20261129_123456.jpg', 'PXL_20261129_123456789.jpg', '2026.jpg']) {
      expect(pickedFiles([new File(['x'], name, { type: 'image/jpeg' })], NOW)[0]!.name).toBe(name)
    }
  })

  it('renames a shot Chrome on Android names by a long number (BTN-1909)', () => {
    const [photo] = pickedFiles([new File(['x'], '17959908401461786466319765353890.jpg', { type: 'image/jpeg' })], NOW)
    expect(photo!.name).toBe('photo-20261018-090507.jpg')
    expect(pickedFiles([new File(['x'], '1764421234567.JPG', { type: 'image/jpeg' })], NOW)[0]!.name).toBe('photo-20261018-090507.jpg')
    expect(pickedFiles([new File(['x'], '9f86d081884c7d659a2feaa0c55ad015.png', { type: 'image/png' })], NOW)[0]!.name).toBe('photo-20261018-090507.png')
  })
})

describe('distinctNames (BTN-1909)', () => {
  const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
  const names = (files: File[]) => files.map((file) => file.name)

  it('gives a second shot of the same second its own name next to the field’s files', () => {
    const first = pickedFiles([photo('17959908401461786466319765353890.jpg')], NOW)
    const second = pickedFiles([photo('28959908401461786466319765353891.jpg')], NOW)
    expect(names(distinctNames(second, names(first)))).toEqual(['photo-20261018-090507-2.jpg'])
    expect(names(distinctNames(second, ['photo-20261018-090507.jpg', 'photo-20261018-090507-2.jpg']))).toEqual(['photo-20261018-090507-3.jpg'])
  })

  it('numbers a batch against the field and itself', () => {
    const batch = [photo('photo-20261018-090507.jpg'), photo('photo-20261018-090507-2.jpg')]
    expect(names(distinctNames(batch, ['photo-20261018-090507.jpg']))).toEqual(['photo-20261018-090507-2.jpg', 'photo-20261018-090507-3.jpg'])
  })

  it('does the same for videos and pastes', () => {
    expect(names(distinctNames([photo('video-20261018-090507.mov')], ['video-20261018-090507.mov']))).toEqual(['video-20261018-090507-2.mov'])
    expect(names(distinctNames([photo('paste-20261018-090507.png'), photo('paste-20261018-090507.png')], []))).toEqual(['paste-20261018-090507.png', 'paste-20261018-090507-2.png'])
  })

  it('leaves a name a person gave alone, and the file object of a free name', () => {
    const own = photo('IMG_7840.png')
    const free = photo('photo-20261018-090508.jpg')
    const kept = distinctNames([own, free], ['IMG_7840.png', 'photo-20261018-090507.jpg'])
    expect(kept[0]).toBe(own)
    expect(kept[1]).toBe(free)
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

  it('gives the pictures of one paste different names', () => {
    const files = takenFiles([item(new File(['x'], 'image.png', { type: 'image/png' })), item(new File(['y'], 'image.png', { type: 'image/png' }))], NOW)
    expect(files.map((file) => file.name)).toEqual(['paste-20261018-090507.png', 'paste-20261018-090507-2.png'])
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

  it('numbers two pictures of one type', async () => {
    const read = await clipboardPictures(reading([entry({ 'image/png': 'a' }), entry({ 'image/png': 'b' })]), NOW)
    expect('files' in read && read.files.map((file) => file.name)).toEqual(['paste-20261018-090507.png', 'paste-20261018-090507-2.png'])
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
