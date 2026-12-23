// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import type { Media } from './MediaViewer.js'
import { SentFiles } from './SentFiles.js'
import { InboxThumb, ThumbStack } from './Thumbs.js'
import type { TranscriptMedia } from './transcriptMedia.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const items: Media[] = Array.from({ length: 12 }, (_, index) => ({ kind: 'image', name: `shot-${index}.png`, url: `/shots/${index}.png` }))

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
})

async function stack(places: number[], onOpen: (place: number) => void = () => {}) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(ThumbStack, { places, items, onOpen })))
  return host
}

const layers = (host: HTMLElement) => [...host.querySelectorAll<HTMLImageElement>('.thumb-stack__layer img')].map((img) => img.getAttribute('src'))

async function fail(host: HTMLElement, src: string) {
  const img = host.querySelector<HTMLImageElement>(`img[src="${src}"]`)!
  await act(async () => img.dispatchEvent(new Event('error')))
}

describe('the stack of a folded group', () => {
  it('draws the first picture on top and at most two under it, however many there are', async () => {
    const host = await stack([3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(host.querySelectorAll('button')).toHaveLength(1)
    expect(layers(host)).toEqual(['/shots/3.png', '/shots/4.png', '/shots/5.png'])
  })

  it('opens the viewer on the first picture and tells the screen reader how many there are, with no count drawn', async () => {
    const onOpen = vi.fn()
    const host = await stack([2, 5, 7, 9], onOpen)
    const button = host.querySelector<HTMLButtonElement>('.thumb-stack')!
    expect(button.getAttribute('aria-label')).toBe(t.session.chat.openPictures('shot-2.png', 4))
    expect(button.textContent).toBe('')
    await act(async () => button.click())
    expect(onOpen).toHaveBeenCalledWith(2)
  })

  it('draws two layers for two pictures', async () => {
    expect(layers(await stack([0, 1]))).toEqual(['/shots/0.png', '/shots/1.png'])
  })

  it('is a plain thumbnail for one picture and nothing for none', async () => {
    const one = await stack([4])
    expect(one.querySelector('.thumb-stack')).toBeNull()
    expect(one.querySelectorAll('.thumb img')).toHaveLength(1)
    await act(async () => root.unmount())
    expect((await stack([])).innerHTML).toBe('')
  })

  it('leaves out a picture that does not load and takes the next one in', async () => {
    const host = await stack([0, 1, 2, 3, 4])
    await fail(host, '/shots/0.png')
    expect(layers(host)).toEqual(['/shots/1.png', '/shots/2.png', '/shots/3.png'])
    expect(host.querySelector('.thumb-stack')!.getAttribute('aria-label')).toBe(t.session.chat.openPictures('shot-1.png', 4))
  })

  it('opens on the first picture that loaded', async () => {
    const onOpen = vi.fn()
    const host = await stack([0, 1, 2], onOpen)
    await fail(host, '/shots/0.png')
    await act(async () => host.querySelector<HTMLButtonElement>('.thumb-stack')!.click())
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it('turns into one thumbnail when one picture is left, and goes when none is', async () => {
    const host = await stack([0, 1])
    await fail(host, '/shots/0.png')
    expect(host.querySelector('.thumb-stack')).toBeNull()
    expect(host.querySelectorAll('.thumb img')).toHaveLength(1)
    await fail(host, '/shots/1.png')
    expect(host.innerHTML).toBe('')
  })
})

async function inbox(item: Media) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(InboxThumb, { item, onOpen: () => {} })))
  return host
}

describe('a picture the user sent', () => {
  it('shows at once from the chosen file while the transcript has not got the reply', async () => {
    const host = await inbox({ kind: 'image', name: 'order.png', url: 'blob:order' })
    expect(host.querySelector('.thumb img')?.getAttribute('src')).toBe('blob:order')
    expect(host.textContent).not.toContain('📎')
  })

  it('is an empty tile with its name under it until the service has given a picture the browser does not hold', async () => {
    const host = await inbox({ kind: 'image', name: 'order.png', url: '/files/order.png', inbox: true })
    const tile = host.querySelector('button.thumb')!
    expect(tile.querySelector('img')!.classList.contains('thumb__wait')).toBe(true)
    expect(host.textContent).toBe('order.png')
    await load(host, '/files/order.png')
    expect(host.querySelector('button.thumb')).toBe(tile)
    expect(tile.querySelector('img')!.classList.contains('thumb__wait')).toBe(false)
  })

  it('is a crossed-out tile once the last attempt has failed, not before', async () => {
    vi.useFakeTimers()
    try {
      const host = await inbox({ kind: 'image', name: 'order.png', url: '/files/order.png', inbox: true })
      for (const delay of [1000, 2000, 4000, 8000, 16000, 32000, 60000]) {
        await act(async () => host.querySelector('img')!.dispatchEvent(new Event('error')))
        expect(host.querySelector('.thumb--gone')).toBeNull()
        await act(async () => vi.advanceTimersByTime(delay))
      }
      await act(async () => host.querySelector('img')!.dispatchEvent(new Event('error')))
      expect(host.querySelector('button')).toBeNull()
      expect(host.querySelector('.thumb--gone')).not.toBeNull()
      expect(host.querySelector('.thumb-name--gone')?.textContent).toBe('order.png')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the picture on screen when its address turns, until the next one has loaded (BTN-1390)', async () => {
    const chosen: Media = { kind: 'image', name: 'order.png', url: 'blob:order' }
    const host = await inbox(chosen)
    await load(host, 'blob:order')
    const observer = new MutationObserver(() => {})
    observer.observe(host, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true })
    await act(async () => root.render(createElement(InboxThumb, { item: { ...chosen, url: '/files/order.png', inbox: true }, onOpen: () => {} })))
    expect(shown(host)).toEqual(['blob:order'])
    expect(host.querySelectorAll('img')).toHaveLength(2)
    await load(host, '/files/order.png')
    expect(shown(host)).toEqual(['/files/order.png'])
    const records = observer.takeRecords()
    observer.disconnect()
    expect(records.some((record) => record.oldValue?.includes('thumb--file') || [...record.addedNodes].some((node) => node instanceof Element && node.matches('.thumb--file, :has(.thumb--file)')))).toBe(false)
  })

  it('keeps the loaded picture for good when its next address fails', async () => {
    const service: Media = { kind: 'image', name: 'order.png', url: '/files/order.png', inbox: true }
    const host = await inbox(service)
    await load(host, '/files/order.png')
    await act(async () => root.render(createElement(InboxThumb, { item: { kind: 'image', name: 'order.png', url: '/read/order.png' }, onOpen: () => {} })))
    await fail(host, '/read/order.png')
    expect(shown(host)).toEqual(['/files/order.png'])
    expect(host.querySelectorAll('img')).toHaveLength(1)
  })

  it('is a crossed-out tile when a picture the browser held does not load and nothing was on screen', async () => {
    const host = await inbox({ kind: 'image', name: 'order.png', url: 'blob:order' })
    await fail(host, 'blob:order')
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('.thumb--gone')).not.toBeNull()
    expect(host.querySelector('.thumb-name--gone')?.textContent).toBe('order.png')
  })
})

describe('a file the user sent that is no picture or video (BTN-2215)', () => {
  const none: TranscriptMedia = { items: [], keys: [], byTool: new Map(), byFile: new Map(), byShare: new Map() }
  const tiles = async (...files: string[]) => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(createElement(SentFiles, { files, media: none, onOpen: () => {} })))
    return [...host.querySelectorAll<HTMLElement>('.bubble__files li')]
  }
  const face = (tile: HTMLElement) => tile.querySelector('.thumb--file')!
  const icon = (tile: HTMLElement) => face(tile).querySelector('svg')!.innerHTML

  it('is a tile with its extension and its name under it, with nothing to press', async () => {
    const [zip] = await tiles('C:\\work\\.temp\\inbox\\logs.zip')
    expect(face(zip!).textContent).toBe('ZIP')
    expect(zip!.querySelector('.thumb-name')?.textContent).toBe('logs.zip')
    expect(zip!.querySelector('a, button')).toBeNull()
    expect(zip!.textContent).not.toContain('📎')
  })

  it('is the icon alone for a file with no extension and for a folder, each its own', async () => {
    const [plain, folder, dotted] = await tiles('/work/.temp/inbox/Makefile', '/work/.temp/inbox/logs/', 'C:\\work\\.temp\\inbox\\logs-1.2\\')
    expect(face(plain!).textContent).toBe('')
    expect(face(folder!).textContent).toBe('')
    expect(face(dotted!).textContent).toBe('')
    expect(folder!.querySelector('.thumb-name')?.textContent).toBe('logs')
    expect(dotted!.querySelector('.thumb-name')?.textContent).toBe('logs-1.2')
    expect(icon(dotted!)).toBe(icon(folder!))
    expect(icon(folder!)).not.toBe(icon(plain!))
  })

  it('has an icon of its own for an archive and a table, the document for the rest', async () => {
    const [zip, table, text, pdf] = await tiles('a.zip', 'b.xlsx', 'c.txt', 'd.pdf')
    expect(new Set([zip, table, text].map((tile) => icon(tile!))).size).toBe(3)
    expect(icon(pdf!)).toBe(icon(text!))
  })
})

describe('a video the user sent (BTN-1704)', () => {
  const file = 'C:\\repos\\example\\.temp\\inbox\\clip.mp4'
  async function sentFiles(item: Media, onOpen: (place: number) => void = () => {}) {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const media = (shown: Media): TranscriptMedia => ({ items: [items[0]!, shown], keys: ['a', 'sent:clip.mp4'], byTool: new Map(), byFile: new Map([[file, 1]]), byShare: new Map() })
    const render = (shown: Media) => act(async () => root.render(createElement(SentFiles, { files: [file, 'C:\\notes.pdf'], media: media(shown), onOpen })))
    await render(item)
    return { host, render }
  }
  /** A thumbnail asks for its first frame by a media fragment: Safari on iOS draws none for `preload="metadata"` alone (BTN-1899). */
  const frame = (src: string) => `${src}#t=0.001`
  const video = (host: HTMLElement) => host.querySelector<HTMLVideoElement>('.thumb video:not(.thumb__next)')
  const metadata = (host: HTMLElement, src: string) => act(async () => host.querySelector(`video[src="${frame(src)}"]`)!.dispatchEvent(new Event('loadedmetadata')))
  const broke = (host: HTMLElement, src: string) => act(async () => host.querySelector(`video[src="${frame(src)}"]`)!.dispatchEvent(new Event('error')))

  it('is a preview with ▶ at once from the chosen file, which opens the viewer at its place', async () => {
    const onOpen = vi.fn()
    const { host } = await sentFiles({ kind: 'video', name: 'clip.mp4', url: 'blob:clip' }, onOpen)
    expect(video(host)?.getAttribute('src')).toBe(frame('blob:clip'))
    expect(video(host)?.muted).toBe(true)
    expect(host.querySelector('.thumb .chat__play')).not.toBeNull()
    expect(host.querySelector('.bubble__files li:first-child .thumb--file')).toBeNull()
    expect(host.querySelector('.bubble__files li:last-child .thumb--file')!.textContent).toBe('PDF')
    await act(async () => host.querySelector<HTMLButtonElement>('.thumb')!.click())
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it('keeps the same element when its message is delivered, so the frame does not load again', async () => {
    const chosen: Media = { kind: 'video', name: 'clip.mp4', url: 'blob:clip' }
    const { host, render } = await sentFiles(chosen)
    const before = video(host)
    await render({ ...chosen })
    expect(video(host)).toBe(before)
  })

  it('is an empty tile with ▶ until the service’s copy has loaded, then the preview', async () => {
    const { host } = await sentFiles({ kind: 'video', name: 'clip.mp4', url: '/files/clip.mp4', inbox: true })
    expect(host.querySelector('.bubble__files li:first-child')!.textContent).toBe('clip.mp4')
    expect(host.querySelector('.thumb .chat__play')).not.toBeNull()
    expect(video(host)?.classList.contains('thumb__wait')).toBe(true)
    await metadata(host, '/files/clip.mp4')
    expect(video(host)?.getAttribute('src')).toBe(frame('/files/clip.mp4'))
    expect(video(host)?.classList.contains('thumb__wait')).toBe(false)
  })

  it('asks the service again a while later: a new message may not be in the inbox yet', async () => {
    vi.useFakeTimers()
    try {
      const { host } = await sentFiles({ kind: 'video', name: 'clip.mp4', url: '/files/clip.mp4', inbox: true })
      await broke(host, '/files/clip.mp4')
      await act(async () => vi.advanceTimersByTime(1000))
      expect(host.querySelector('video')?.getAttribute('src')).toBe(frame('/files/clip.mp4?retry=1'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('is a crossed-out tile with no player when the file is gone and nothing was on screen', async () => {
    const { host } = await sentFiles({ kind: 'video', name: 'clip.mp4', url: 'blob:clip' })
    await broke(host, 'blob:clip')
    expect(host.querySelector('video')).toBeNull()
    expect(host.querySelector('.bubble__files li:first-child .thumb--gone')).not.toBeNull()
    expect(host.querySelector('.thumb-name--gone')?.textContent).toBe('clip.mp4')
  })

  it('keeps a preview already on screen when its file goes', async () => {
    const { host } = await sentFiles({ kind: 'video', name: 'clip.mp4', url: '/files/clip.mp4', inbox: true })
    await metadata(host, '/files/clip.mp4')
    await broke(host, '/files/clip.mp4')
    expect(video(host)?.getAttribute('src')).toBe(frame('/files/clip.mp4'))
    expect(host.querySelector('.thumb--gone')).toBeNull()
  })
})

/** The addresses of the pictures a sent one's button draws, leaving out the next one loading unseen. */
const shown = (host: HTMLElement) => [...host.querySelectorAll('.thumb img:not(.thumb__next)')].map((img) => img.getAttribute('src'))

async function load(host: HTMLElement, src: string) {
  await act(async () => host.querySelector(`img[src="${src}"]`)!.dispatchEvent(new Event('load')))
}
