// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import * as context from '../live/context.js'
import type { ChatTab, TabMedia, TabNews } from './chatTabs.js'
import { ChatMedia, imageFrom } from './chatMedia.js'
import { MediaTab } from './MediaTab.js'
import type { Media } from './MediaViewer.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const addresses = {
  imageUrl: (session: string, tool: string, index: number) => `/image/${session}/${tool}/${index}`,
  sentFileUrl: (session: string, name: string) => `/sent/${session}/${name}`,
  sharedUrl: (session: string, tool: string, index: number) => `/shared/${session}/${tool}/${index}`,
}
const picture = (index: number): TabMedia => ({ kind: 'image', name: `shot-${index}.png`, ref: `s-1/tool:call/${index}`, from: imageFrom('s-1', 'call', index) })
const one: ChatTab = { kind: 'media', ref: picture(0).ref, title: 'shot-0.png', media: [picture(0)] }
let groups = 0
/** A group of its own each time: the tab remembers the place in it by its ref. */
const group = (): ChatTab => ({ kind: 'media', ref: `group/${++groups}`, title: '3 pictures', media: [0, 1, 2].map(picture) })
const film: ChatTab = { kind: 'media', ref: 's-1/share:call/0', title: 'tour.webm', media: [{ kind: 'video', name: 'tour.webm', ref: 's-1/share:call/0', from: 'shared/s-1/call/0/tour.webm' }] }
const inFeed = ({ ref, from, ...item }: TabMedia, more: Partial<Media> = {}): Media => ({ ...item, url: `/live/${item.name}`, tab: { ref, from }, ...more })

let host: HTMLElement
let root: Root
const asked = vi.fn<typeof fetch>()
const onTell = vi.fn<(news: TabNews) => void>()
const onClose = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  for (const mock of [asked, onTell, onClose]) mock.mockReset()
  vi.stubGlobal('fetch', asked)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.spyOn(context, 'useLive').mockReturnValue(addresses as unknown as ReturnType<typeof context.useLive>)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const show = (tab: ChatTab, feed: Media[] | null = []) =>
  act(async () => root.render(createElement(ChatMedia.Provider, { value: feed }, createElement(MediaTab, { tab, onClose, onTell }))))
const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)
const src = () => find('img')?.getAttribute('src')
const tell = (type: string, selector = 'img') => act(async () => find(selector)!.dispatchEvent(new Event(type)))
const press = (key: string) => act(async () => find('.media-tab')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
const click = (label: string) => act(async () => find(`[aria-label="${label}"]`)!.click())
const answers = (...statuses: number[]) => {
  for (const status of statuses) asked.mockResolvedValueOnce(new Response(status === 404 ? null : 'x', { status }))
}
const text = () => host.textContent

describe('a picture beside the chat (BTN-2387)', () => {
  it('stands in for the picture and keeps its buttons off until it has loaded', async () => {
    await show(one)
    expect(src()).toBe('/image/s-1/call/0')
    expect(find('.skeleton__block')).not.toBeNull()
    expect(find(`[aria-label="${t.card.viewer.zoom}"]`)?.getAttribute('aria-disabled')).toBe('true')
    await tell('load')
    expect(find('.skeleton__block')).toBeNull()
    expect(find('img')?.className).toContain('viewer__media')
    expect(find(`[aria-label="${t.card.viewer.zoom}"]`)?.hasAttribute('aria-disabled')).toBe(false)
    expect(find('a')?.getAttribute('href')).toBe('/image/s-1/call/0')
  })

  it("takes the feed's address and tells the strip of a changed name", async () => {
    await show(one, [inFeed(picture(0), { name: 'night/shot-0.png' })])
    expect(src()).toBe('/live/shot-0.png')
    expect(onTell).toHaveBeenCalledExactlyOnceWith({ title: 'night/shot-0.png', media: [{ ...picture(0), name: 'night/shot-0.png' }] })
  })

  it('keeps the picture on screen while its next address loads, and when that one fails', async () => {
    await show(one, [inFeed(picture(0), { url: 'blob:sent' })])
    await tell('load')
    await show(one, [inFeed(picture(0))])
    expect([...host.querySelectorAll('img')].map((img) => [img.getAttribute('src'), img.classList.contains('viewer__next')])).toEqual([['blob:sent', false], ['/live/shot-0.png', true]])
    await tell('error', 'img.viewer__next')
    expect(src()).toBe('blob:sent')
    expect(asked).not.toHaveBeenCalled()
  })

  it('says that the file is gone, and closes', async () => {
    answers(404)
    await show(one)
    await tell('error')
    expect(text()).toContain(t.session.chat.share.goneTip)
    await act(async () => [...host.querySelectorAll('button')].find((each) => each.textContent === t.session.chat.beside.closeTab)!.click())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('asks of a failed picture only once the feed is read: its address may turn', async () => {
    await show(one, null)
    await tell('error')
    expect(asked).not.toHaveBeenCalled()
    answers(404)
    await show(one, [])
    expect(asked).toHaveBeenCalledOnce()
  })

  it('waits for a file just sent, which the service may not have yet', async () => {
    answers(404, 200)
    await show(one, [inFeed(picture(0), { inbox: true })])
    await tell('error')
    expect(find('.skeleton__block')).not.toBeNull()
    await act(async () => vi.advanceTimersByTime(1000))
    expect(src()).toBe('/live/shot-0.png?retry=1')
  })

  it('tells a file the browser cannot show from a gone one, and still opens the original', async () => {
    answers(200, 200)
    await show(one)
    await tell('error')
    expect(src()).toContain('retry=1')
    await tell('error')
    expect(text()).toContain(t.session.chat.beside.media.unshowable)
    expect(find('.tab-frame__actions a')?.getAttribute('href')).toBe('/image/s-1/call/0')
  })

  it('offers to read again after a broken link', async () => {
    asked.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await show(one)
    await tell('error')
    expect(find('.tab-frame__band')).not.toBeNull()
    await act(async () => find<HTMLButtonElement>('.tab-frame__band button')!.click())
    expect(src()).toContain('retry=1')
  })
})

describe('a group in one tab (BTN-2387)', () => {
  it('has arrows, a counter and the name of the picture, and goes along by the keys', async () => {
    await show(group())
    expect(text()).toContain('1 / 3')
    expect(find(`[aria-label="${t.card.viewer.prev}"]`)?.getAttribute('aria-disabled')).toBe('true')
    await click(t.card.viewer.next)
    expect(text()).toContain('shot-1.png')
    await press('ArrowRight')
    await press('ArrowRight')
    expect(text()).toContain('3 / 3')
    await press('ArrowLeft')
    expect(text()).toContain('2 / 3')
  })

  it('goes on past a picture that is gone', async () => {
    answers(404)
    await show(group())
    await tell('error')
    expect(text()).toContain(t.session.chat.share.goneTip)
    await click(t.card.viewer.next)
    expect(src()).toBe('/image/s-1/call/1')
  })

  it('stands on the same picture when its tab comes back', async () => {
    const tab = group()
    await show(tab)
    await press('ArrowRight')
    await act(async () => root.render(null))
    await show(tab)
    expect(text()).toContain('2 / 3')
  })

  it('has no arrows for one picture', async () => {
    await show(one)
    expect(find(`[aria-label="${t.card.viewer.next}"]`)).toBeNull()
  })
})

describe('a video beside the chat (BTN-2387)', () => {
  const words = t.session.chat.beside.media

  it('has its controls in a row under the frame, not over it, and no zoom', async () => {
    await show(film)
    const video = find<HTMLVideoElement>('video')!
    expect([video.controls, video.autoplay]).toEqual([false, false])
    expect(find('.tab-frame__body')!.contains(find('input[type=range]'))).toBe(false)
    expect(find(`[aria-label="${t.card.viewer.zoom}"]`)).toBeNull()
  })

  it('plays and stops by the button, the space bar and a press on the frame', async () => {
    await show(film)
    const video = find<HTMLVideoElement>('video')!
    let paused = true
    Object.defineProperty(video, 'paused', { get: () => paused })
    video.play = vi.fn(async () => { paused = false; video.dispatchEvent(new Event('play')) })
    video.pause = vi.fn(() => { paused = true; video.dispatchEvent(new Event('pause')) })
    await tell('loadedmetadata', 'video')
    await click(words.play)
    expect(find(`[aria-label="${words.pause}"]`)).not.toBeNull()
    await press(' ')
    expect(video.pause).toHaveBeenCalledOnce()
    await act(async () => video.click())
    expect(video.play).toHaveBeenCalledTimes(2)
  })

  it('finds the length of a recording that does not tell it, and comes back to its start', async () => {
    await show(film)
    const video = find<HTMLVideoElement>('video')!
    let duration = Infinity
    const went: number[] = []
    Object.defineProperty(video, 'duration', { get: () => duration })
    Object.defineProperty(video, 'currentTime', { get: () => went.at(-1) ?? 0, set: (to: number) => void went.push(to) })
    await tell('loadedmetadata', 'video')
    expect(went[0]).toBeGreaterThan(1e6)
    duration = 12
    await tell('durationchange', 'video')
    expect(went.at(-1)).toBeLessThan(1)
    expect(find('.film__time')?.textContent).toBe('0:00 / 0:12')
  })

  it('comes back to the moment it was left at, though the browser tells its length before anything else (BTN-2388)', async () => {
    const at = async () => {
      const video = find<HTMLVideoElement>('video')!
      let now = 0
      Object.defineProperty(video, 'duration', { get: () => 12 })
      Object.defineProperty(video, 'currentTime', { get: () => now, set: (to: number) => void (now = to) })
      await tell('durationchange', 'video')
      await tell('loadedmetadata', 'video')
      return video
    }
    await show(film)
    const video = await at()
    video.currentTime = 7
    await tell('seeked', 'video')
    await act(async () => root.render(null))
    await show(film)
    expect((await at()).currentTime).toBe(7)
  })
})
