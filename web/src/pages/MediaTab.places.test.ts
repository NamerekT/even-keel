// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import * as context from '../live/context.js'
import { ChatMedia, imageFrom } from './chatMedia.js'
import { ChatPlaces, ChatPlacesLink, type MediaMark, type PlacesField } from './chatPlaces.js'
import type { ChatTab, TabMedia } from './chatTabs.js'
import { MediaTab } from './MediaTab.js'
import type { MediaBlock } from './replyBlocks.js'

vi.mock('./mediaCrop.js', async (real) => ({ ...(await real<object>()), cropOf: async (_: unknown, __: unknown, name: string) => new File(['x'], name) }))

const words = t.session.chat.live.point
/** The stage of the tab from the point 100, 50 of the screen; its picture is 800×600 and fills it at half its size. */
const STAGE = new DOMRect(100, 50, 400, 300)
const picture = (index: number): TabMedia => ({ kind: 'image', name: `shot-${index}.png`, ref: `s-1/tool:call/${index}`, from: imageFrom('s-1', 'call', index) })
const one: ChatTab = { kind: 'media', ref: picture(0).ref, title: 'shot-0.png', media: [picture(0)] }
let refs = 0
/** Of its own each time: the tab remembers the place in a group, and the moment of a video, by the ref. */
const group = (): ChatTab => ({ kind: 'media', ref: `group/${++refs}`, title: '3 pictures', media: [0, 1, 2].map(picture) })
const film = (): ChatTab => {
  const ref = `s-1/share:call/${++refs}`
  return { kind: 'media', ref, title: 'tour.webm', media: [{ kind: 'video', name: 'tour.webm', ref, from: `shared/s-1/call/${refs}/tour.webm` }] }
}
const mark = (id: string, n: number, { ref, name, kind }: TabMedia, at?: number): MediaMark => ({
  id, n, ref, words: `Remark of ${id}`,
  media: { kind, ref, name, size: { width: 800, height: 600 }, box: { x: 200, y: 100, width: 100, height: 50 }, ...(at !== undefined && { at }) },
})

let host: HTMLElement
let root: Root
let finger: boolean
let places: ChatPlaces
let field: { [K in 'start' | 'open' | 'point' | 'quote' | 'attach']: ReturnType<typeof vi.fn> }
const asked = vi.fn<typeof fetch>()

const does = (step: () => unknown) => act(async () => void (await step()))
const find = <T extends Element>(selector: string) => host.querySelector<T>(selector)
const button = (name: string) => find<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const press = (name: string) => does(() => button(name).click())
const on = () => button(words.area).getAttribute('aria-pressed') === 'true'
const isOff = () => button(words.area).getAttribute('aria-disabled') === 'true'
const pointer = (type: string, x: number, y: number) => does(() => find('.viewer__stage')!.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse' })))
const draw = async (from: [number, number], to: [number, number]) => {
  await pointer('pointerdown', ...from)
  await pointer('pointermove', ...to)
  await pointer('pointerup', ...to)
}
const tell = (type: string, selector = 'img') => does(() => find(selector)!.dispatchEvent(new Event(type)))
const circles = () => [...host.querySelectorAll<HTMLElement>('.live-mark')].map((each) => [each.textContent, each.style.left, each.style.top])
let leave: () => void
const give = (marks: MediaMark[] = []) => does(() => void (leave = places.setField({ marks, active: null, ...field } as unknown as PlacesField)))
const started = () => field.start.mock.calls.at(-1)![0] as MediaBlock

const show = (tab: ChatTab) =>
  act(async () => root.render(createElement(ChatPlacesLink.Provider, { value: places }, createElement(ChatMedia.Provider, { value: [] }, createElement(MediaTab, { key: tab.ref, tab, onClose: () => {}, onTell: () => {} })))))
const showLoaded = async (tab: ChatTab) => {
  await show(tab)
  await tell('load')
}

/** The video of the tab with its clock in the test's hands. */
async function loadFilm(tab: ChatTab) {
  await show(tab)
  const video = find<HTMLVideoElement>('video')!
  const now = { at: 0, paused: true, seeking: false }
  Object.defineProperties(video, {
    videoWidth: { value: 800 },
    videoHeight: { value: 600 },
    duration: { value: 12 },
    readyState: { value: 4 },
    paused: { get: () => now.paused },
    seeking: { get: () => now.seeking },
    currentTime: { get: () => now.at, set: (to: number) => { now.at = to; video.dispatchEvent(new Event('seeked')) } },
  })
  video.pause = vi.fn(() => { now.paused = true; video.dispatchEvent(new Event('pause')) })
  await tell('loadedmetadata', 'video')
  return { video, now }
}

beforeEach(() => {
  // A playing video asks for a frame after each frame.
  vi.useFakeTimers()
  finger = false
  places = new ChatPlaces()
  field = { start: vi.fn(), open: vi.fn(), point: vi.fn(), quote: vi.fn(), attach: vi.fn() }
  asked.mockReset()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', asked)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: finger && query.includes('coarse'), addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(context, 'useLive').mockReturnValue({
    imageUrl: (session: string, tool: string, index: number) => `/image/${session}/${tool}/${index}`,
    sharedUrl: (session: string, tool: string, index: number) => `/shared/${session}/${tool}/${index}`,
  } as unknown as ReturnType<typeof context.useLive>)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(STAGE)
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(600)
  HTMLElement.prototype.setPointerCapture = () => {}
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the button of an area (BTN-2388)', () => {
  it('is greyed while the picture loads and with no message field, with the reason', async () => {
    await show(one)
    await give()
    expect(isOff()).toBe(true)
    await tell('load')
    expect(isOff()).toBe(false)
    await press(words.area)
    expect(on()).toBe(true)
    await does(() => leave())
    expect([isOff(), on()]).toEqual([true, false])
    expect(host.textContent).toContain(words.noField)
  })

  it('is greyed for a file that is gone', async () => {
    asked.mockResolvedValue(new Response(null, { status: 404 }))
    await show(group())
    await give()
    await tell('error')
    expect(host.textContent).toContain(t.session.chat.share.goneTip)
    expect(button(words.area)?.getAttribute('aria-disabled') ?? 'true').toBe('true')
  })

  it('goes out by Escape, which closes nothing else, and with its tab', async () => {
    await showLoaded(one)
    await give()
    await press(words.area)
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await does(() => document.body.dispatchEvent(event))
    expect([on(), event.defaultPrevented]).toEqual([false, true])
    await press(words.area)
    await showLoaded(group())
    expect(on()).toBe(false)
  })

  it('is switched by the key of an area, and has none for an element (BTN-2701)', async () => {
    await showLoaded(one)
    await give()
    const alt = async (code: string) => {
      const event = new KeyboardEvent('keydown', { key: 'a', code, altKey: true, bubbles: true, cancelable: true })
      await does(() => document.body.dispatchEvent(event))
      return event.defaultPrevented
    }
    expect([await alt('KeyA'), on()]).toEqual([true, true])
    expect([await alt('KeyA'), on()]).toEqual([true, false])
    expect([await alt('KeyE'), on()]).toEqual([false, false])
  })
})

describe('an area of a picture (BTN-2388)', () => {
  it("is framed in the file's own pixels, one a press of the button (BTN-2701)", async () => {
    await showLoaded(one)
    await give()
    await press(words.area)
    await draw([300, 150], [200, 100])
    const { id, quote, tab, on: area, shot } = started()
    expect(area).toEqual({ kind: 'image', ref: one.ref, name: 'shot-0.png', size: { width: 800, height: 600 }, box: { x: 200, y: 100, width: 200, height: 100 } })
    expect([quote, tab, shot?.name]).toEqual(['shot-0.png', { ref: one.ref, title: one.title, media: one.media }, `area-${id}.jpg`])
    expect(on()).toBe(false)
  })

  it('does not reach past the picture, and a slip of the press is none', async () => {
    await showLoaded(one)
    await give()
    await press(words.area)
    await draw([300, 200], [303, 260])
    expect(field.start).not.toHaveBeenCalled()
    expect(on()).toBe(true)
    await draw([300, 200], [900, 900])
    expect(started().on.box).toEqual({ x: 400, y: 300, width: 400, height: 300 })
  })

  it('takes the click that ends the frame: the picture stays as it was (BTN-2701)', async () => {
    await showLoaded(one)
    await give()
    const stage = () => find<HTMLElement>('.viewer__stage')!
    const click = () => does(() => stage().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 300, clientY: 150 })))
    // A press of the picture's own hands before the mode: a click after it would zoom.
    await pointer('pointerdown', 200, 100)
    await pointer('pointerup', 200, 100)
    await press(words.area)
    await draw([300, 150], [200, 100])
    const shown = find<HTMLImageElement>('img')!.style.transform
    await click()
    expect(find<HTMLImageElement>('img')!.style.transform).toBe(shown)
  })

  it('has no frame drawn while the mode is off', async () => {
    await showLoaded(one)
    await give()
    await draw([200, 100], [300, 150])
    expect(field.start).not.toHaveBeenCalled()
  })

  it('has its number at its corner, and goes with the picture as it is zoomed', async () => {
    await showLoaded(one)
    await give([mark('a', 2, picture(0)), mark('b', 3, picture(1))])
    expect(circles()).toEqual([['2', '150px', '50px']])
    // happy-dom's own `WheelEvent` has no place on the screen.
    const wheel = new MouseEvent('wheel', { bubbles: true, cancelable: true, clientX: 100, clientY: 50 })
    await does(() => find('.viewer__stage')!.dispatchEvent(Object.assign(wheel, { deltaY: -120, deltaMode: 0 })))
    const by = Math.exp(0.24)
    expect(parseFloat(circles()[0]![1]!)).toBeCloseTo(150 * by, 1)
    expect(parseFloat(circles()[0]![2]!)).toBeCloseTo(50 * by, 1)
    await press(words.mark(2, 'Remark of a'))
    expect(field.open).toHaveBeenCalledExactlyOnceWith('a')
  })

  it('keeps its place when the picture comes at another size', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1600)
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1200)
    await showLoaded(one)
    await give([mark('a', 1, picture(0))])
    expect(circles()).toEqual([['1', '150px', '50px']])
  })

  it('is found in a group by turning to its picture', async () => {
    await showLoaded(group())
    await give([mark('a', 1, picture(2))])
    expect(circles()).toEqual([])
    expect(places.tab!.where('a')).toEqual({ box: null, seen: false, away: true })
    await does(() => places.tab!.show('a'))
    expect(host.textContent).toContain('3 / 3')
    await tell('load')
    expect(places.tab!.where('a')).toEqual({ box: new DOMRect(200, 100, 50, 25), seen: true })
  })

  it('is gone with its file', async () => {
    asked.mockResolvedValue(new Response(null, { status: 404 }))
    await show(one)
    await give([mark('a', 1, picture(0))])
    await tell('error')
    expect(places.tab!.where('a')).toEqual({ box: null, seen: false })
  })

  it('goes into the field of a phone in words, with its piece, and the chat comes back over the panel', async () => {
    finger = true
    const uncover = vi.spyOn(places, 'uncover')
    await showLoaded(one)
    await give()
    await press(words.area)
    await draw([200, 100], [300, 150])
    expect(field.start).not.toHaveBeenCalled()
    expect(uncover).toHaveBeenCalledOnce()
    const [shot] = field.attach.mock.calls[0]![0] as File[]
    expect(field.quote).toHaveBeenCalledExactlyOnceWith([words.quote.picture('shot-0.png, 800×600'), words.quote.areaAt('200×100', '200,100'), words.quote.shot(shot!.name)].join('\n'))
    expect(on()).toBe(false)
  })
})

describe('an area of a video (BTN-2388)', () => {
  it('stops the video and remembers its moment', async () => {
    const tab = film()
    const { video, now } = await loadFilm(tab)
    await give()
    await press(words.area)
    now.at = 4.2
    now.paused = false
    await pointer('pointerdown', 200, 100)
    expect(video.pause).toHaveBeenCalledOnce()
    await pointer('pointerup', 300, 150)
    expect(started().on).toMatchObject({ kind: 'video', name: 'tour.webm', at: 4.2, box: { x: 200, y: 100, width: 200, height: 100 } })
    // The click that ends the frame does not play the video, the next one does.
    video.play = vi.fn(async () => {})
    await does(() => video.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(video.play).not.toHaveBeenCalled()
    await pointer('pointerdown', 200, 100)
    await does(() => video.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(video.play).toHaveBeenCalledOnce()
  })

  it('has its number at its moment alone, and comes back to it', async () => {
    const tab = film()
    const { video, now } = await loadFilm(tab)
    await give([mark('a', 1, tab.media![0]!, 4.2)])
    expect(circles()).toEqual([])
    now.paused = false
    await tell('play', 'video')
    await does(() => places.tab!.show('a'))
    expect([now.at, now.paused]).toEqual([4.2, true])
    expect(circles()).toEqual([['1', '150px', '50px']])
    await does(() => void (video.currentTime = 5))
    expect(circles()).toEqual([])
  })

  it('has no number while the video plays past its moment', async () => {
    const tab = film()
    const { now } = await loadFilm(tab)
    now.at = 4.2
    now.paused = false
    await give([mark('a', 1, tab.media![0]!, 4.2)])
    await tell('timeupdate', 'video')
    expect(circles()).toEqual([])
  })
})
