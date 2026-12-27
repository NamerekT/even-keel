// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaViewer, splitName, type Media } from './MediaViewer.js'

let root: Root
const writeText = vi.fn(async () => {})

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  writeText.mockClear()
  vi.unstubAllGlobals()
})

async function view(host: HTMLElement, items: Media[], index = 0) {
  await act(async () => root.render(createElement(MediaViewer, { items, index, onIndex: () => {}, onClose: () => {} })))
}

const shown = (host: HTMLElement) => [...host.querySelectorAll<HTMLImageElement>('.viewer img:not(.viewer__next)')].map((img) => img.getAttribute('src'))
const load = (host: HTMLElement, src: string) => act(async () => host.querySelector(`img[src="${src}"]`)!.dispatchEvent(new Event('load')))

describe('the viewer', () => {
  it('keeps a picture on screen when its address turns, until the next one has loaded (BTN-1425)', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const sent: Media = { kind: 'image', name: 'order.png', url: '/files/order.png', inbox: true }
    await view(host, [sent])
    await load(host, '/files/order.png')
    await view(host, [{ kind: 'image', name: 'order.png', url: '/images/read/0' }])
    expect(shown(host)).toEqual(['/files/order.png'])
    expect(host.querySelector('img.viewer__next')?.getAttribute('src')).toBe('/images/read/0')
    await load(host, '/images/read/0')
    expect(shown(host)).toEqual(['/images/read/0'])
    expect(host.querySelectorAll('.viewer img')).toHaveLength(1)
  })

  it('shows a neighbour at once, without the last picture behind it', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const items: Media[] = [{ kind: 'image', name: 'a.png', url: '/a.png' }, { kind: 'image', name: 'b.png', url: '/b.png' }]
    await view(host, items)
    await load(host, '/a.png')
    await view(host, items, 1)
    expect(shown(host)).toEqual(['/b.png'])
  })
})

describe('from the viewer beside the chat (BTN-2387)', () => {
  const tab = { ref: 's-1/tool:call/0', from: 'image/s-1/call/0' }
  const items: Media[] = [{ kind: 'image', name: 'a.png', url: '/a.png' }, { kind: 'image', name: 'b.png', url: '/b.png', tab }]
  const beside = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button.viewer__open')

  it('takes the file on view, and only one a tab can open again', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const onBeside = vi.fn()
    const draw = (index: number) => act(async () => root.render(createElement(MediaViewer, { items, index, onIndex: () => {}, onClose: () => {}, onBeside })))
    await draw(0)
    expect(beside(host)).toBeNull()
    await draw(1)
    await act(async () => beside(host)!.click())
    expect(onBeside).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('has no such button where there is no side panel', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await view(host, items, 1)
    expect(beside(host)).toBeNull()
  })
})

describe('the viewer bar (BTN-1706)', () => {
  const three: Media[] = ['a.png', 'b.png', 'c.mp4'].map((name) => ({ kind: name.endsWith('.mp4') ? 'video' : 'image', name, url: `/${name}` }))
  const pill = (host: HTMLElement) => host.querySelector('.viewer__pill')
  const arrows = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('.viewer__pill button')].map((button) => button.disabled)

  it('has no pill for a single file, only the name and the open button', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await view(host, [three[0]!])
    expect(pill(host)).toBeNull()
    expect(host.querySelector('.viewer__name')?.textContent).toBe('a.png')
    expect(host.querySelector<HTMLAnchorElement>('a.viewer__open')?.getAttribute('href')).toBe('/a.png')
    expect(host.querySelectorAll('.viewer__nav')).toHaveLength(0)
  })

  it('keeps both arrows in the pill, the first one off on the first file', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await view(host, three)
    expect(pill(host)?.querySelector('.viewer__counter')?.textContent).toBe('1 / 3')
    expect(arrows(host)).toEqual([true, false])
  })

  it('turns the last arrow off on the last file', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await view(host, three, 2)
    expect(pill(host)?.querySelector('.viewer__counter')?.textContent).toBe('3 / 3')
    expect(arrows(host)).toEqual([false, true])
  })

  it('pages by the arrows of the pill', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const onIndex = vi.fn()
    await act(async () => root.render(createElement(MediaViewer, { items: three, index: 1, onIndex, onClose: () => {} })))
    const [back, on] = host.querySelectorAll<HTMLButtonElement>('.viewer__pill button')
    await act(async () => back!.click())
    await act(async () => on!.click())
    expect(onIndex.mock.calls).toEqual([[0], [2]])
  })

  it('keeps the extension whole and the full name in the tip', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const name = 'phone/2-composer-five-lines-while-scrolled-up.png'
    await view(host, [{ kind: 'image', name, url: '/long.png' }])
    expect(host.querySelector('.viewer__name')?.getAttribute('title')).toContain(name)
    expect(host.querySelector('.viewer__name-stem')?.textContent).toBe('phone/2-composer-five-lines-while-scrolled-up')
    expect(host.querySelector('.viewer__name-ext')?.textContent).toBe('.png')
  })
})

describe('the viewer dock (BTN-1713)', () => {
  const items: Media[] = [
    { kind: 'image', name: 'tall.png', url: '/tall.png' },
    { kind: 'video', name: 'clip.mp4', url: '/clip.mp4' },
  ]

  it.each([0, 1])('keeps the name, the pill and Open in a dock beside the stage, never under the file (file %i)', async (index) => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await view(host, items, index)
    const dock = host.querySelector('.viewer__dock')!
    expect(dock.closest('.viewer__stage')).toBeNull()
    expect(host.querySelector('.viewer__stage')?.contains(host.querySelector('.viewer__media'))).toBe(true)
    expect([...dock.children].map((child) => child.className)).toEqual(['viewer__name viewer__name--copy', 'viewer__controls turn-strip'])
    expect(dock.querySelector<HTMLAnchorElement>('a.viewer__open')?.getAttribute('href')).toBe(items[index]!.url)
  })
})

describe('the phone arrows (BTN-1721)', () => {
  it('draws the pill icons, not text glyphs that sit below the circle centre', async () => {
    const real = window.matchMedia
    vi.stubGlobal('matchMedia', (query: string) => (query === '(max-width: 760px)' ? { ...real(query), matches: true, addEventListener() {}, removeEventListener() {} } : real(query)))
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await view(host, ['a.png', 'b.png', 'c.png'].map((name) => ({ kind: 'image', name, url: `/${name}` })), 1)
    const arrows = [...host.querySelectorAll('.viewer__nav')]
    expect(arrows).toHaveLength(2)
    for (const arrow of arrows) {
      expect(arrow.querySelector('svg.icon')).not.toBeNull()
      expect(arrow.textContent?.trim()).toBe('')
    }
  })
})

describe('the zoom (EKR-213)', () => {
  const pictures: Media[] = ['a.png', 'b.png', 'c.png'].map((name) => ({ kind: 'image', name, url: `/${name}` }))
  const onIndex = vi.fn()
  const onClose = vi.fn()
  let host: HTMLElement
  let time = 0

  // A 1000×600 stage and a 3200×2400 file in it: whole it is 800×600, 100 px from the left.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 600))
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(3200)
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(2400)
    onIndex.mockClear()
    onClose.mockClear()
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => vi.restoreAllMocks())

  const show = (items = pictures, index = 1) => act(async () => root.render(createElement(MediaViewer, { items, index, onIndex, onClose })))
  const stage = () => host.querySelector<HTMLElement>('.viewer__stage')!
  const picture = () => host.querySelector<HTMLElement>('.viewer__media')!
  const transform = () => picture().style.transform
  const button = () => host.querySelector<HTMLButtonElement>('.viewer__zoom')!
  const key = (name: string) => act(async () => void host.querySelector('.viewer__close')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })))

  const pointer = (type: string, target: Element, x: number, y: number, touch: boolean, pointerId = 1) => {
    const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId, pointerType: touch ? 'touch' : 'mouse' })
    Object.defineProperty(event, 'timeStamp', { value: time })
    target.dispatchEvent(event)
  }
  /** The browser sends what follows the press to the stage, which holds the pointer. */
  const press = (target: Element, from: [number, number], to = from, touch = false) =>
    act(async () => {
      time += 100
      pointer('pointerdown', target, ...from, touch)
      if (to !== from) pointer('pointermove', stage(), ...to, touch)
      pointer('pointerup', stage(), ...to, touch)
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: to[0], clientY: to[1], button: 0 })
      Object.defineProperty(click, 'timeStamp', { value: time })
      stage().dispatchEvent(click)
    })

  it('zooms by a click into its place and back by the second one', async () => {
    await show()
    await press(picture(), [500, 300])
    expect(transform()).toBe('translate(-1200px, -900px) scale(4)')
    await press(picture(), [500, 300])
    expect(transform()).toBe('')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('zooms by the button and back', async () => {
    await show()
    expect(button().textContent).toBe('Zoom in')
    await act(async () => button().click())
    expect(transform()).toContain('scale(4)')
    expect(button().textContent).toBe('Fit')
    await act(async () => button().click())
    expect(transform()).toBe('')
  })

  it('zooms by the wheel around the cursor and keeps the page under it still', async () => {
    await show()
    const wheel = new WheelEvent('wheel', { deltaY: -100, clientX: 500, clientY: 300, bubbles: true, cancelable: true })
    await act(async () => void picture().dispatchEvent(wheel))
    expect(transform()).toContain(`scale(${Math.exp(0.2)})`)
    expect(wheel.defaultPrevented).toBe(true)
    const beside = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    host.querySelector('.viewer__dock')!.dispatchEvent(beside)
    expect(beside.defaultPrevented).toBe(true)
  })

  it('moves a zoomed picture by a drag, whose end is no click', async () => {
    await show()
    await press(picture(), [500, 300])
    await press(picture(), [500, 300], [560, 280])
    expect(transform()).toBe('translate(-1140px, -920px) scale(4)')
    expect(onIndex).not.toHaveBeenCalled()
  })

  it('zooms and pans by the keys, and pages by the arrows only while the picture is whole', async () => {
    await show()
    await key('+')
    expect(transform()).toContain('scale(1.5)')
    await key('ArrowLeft')
    expect(onIndex).not.toHaveBeenCalled()
    await key('0')
    expect(transform()).toBe('')
    await key('ArrowLeft')
    expect(onIndex.mock.calls).toEqual([[0]])
  })

  it('closes by the empty place only while the picture is whole', async () => {
    await show()
    await press(picture(), [500, 300])
    await press(stage(), [20, 20])
    expect(transform()).toBe('')
    expect(onClose).not.toHaveBeenCalled()
    await press(stage(), [20, 20], [80, 20])
    expect(onClose).not.toHaveBeenCalled()
    await press(stage(), [20, 20])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('zooms by a double tap, not by one', async () => {
    await show()
    await press(picture(), [500, 300], undefined, true)
    expect(transform()).toBe('')
    await press(picture(), [505, 300], undefined, true)
    expect(transform()).toContain('scale(4)')
    time += 1000
    await press(picture(), [500, 300], undefined, true)
    await press(picture(), [500, 300], undefined, true)
    expect(transform()).toBe('')
  })

  it('zooms by a pinch around the fingers', async () => {
    await show()
    await act(async () => {
      pointer('pointerdown', picture(), 450, 300, true, 1)
      pointer('pointerdown', picture(), 550, 300, true, 2)
      pointer('pointermove', stage(), 400, 300, true, 1)
      pointer('pointermove', stage(), 600, 300, true, 2)
      pointer('pointerup', stage(), 400, 300, true, 1)
      pointer('pointerup', stage(), 600, 300, true, 2)
    })
    expect(transform()).toMatch(/scale\((2|1\.99\d*|2\.00\d*)\)/)
    expect(onIndex).not.toHaveBeenCalled()
  })

  it('pages by a swipe only while the picture is whole', async () => {
    await show()
    await press(picture(), [500, 300], [400, 310], true)
    expect(onIndex.mock.calls).toEqual([[2]])
    onIndex.mockClear()
    await act(async () => button().click())
    await press(picture(), [500, 300], [400, 310], true)
    expect(onIndex).not.toHaveBeenCalled()
  })

  it('shows the next picture whole', async () => {
    await show()
    await act(async () => button().click())
    await act(async () => host.querySelectorAll<HTMLButtonElement>('.viewer__step')[1]!.click())
    await show(pictures, 2)
    expect(shown(host)).toEqual(['/c.png'])
    expect(transform()).toBe('')
  })

  it('keeps the zoom as the same picture turns its address and its place in the list (BTN-1425, BTN-1904)', async () => {
    await show()
    await load(host, '/b.png')
    await act(async () => button().click())
    const zoomed = transform()
    const turned: Media[] = [{ kind: 'image', name: 'b.png', url: '/images/read/0' }]
    await show(turned, 0)
    expect(shown(host)).toEqual(['/b.png'])
    expect(transform()).toBe(zoomed)
    await load(host, '/images/read/0')
    expect(shown(host)).toEqual(['/images/read/0'])
    expect(transform()).toBe(zoomed)
  })

  it('leaves a video alone: no button, no zoom, the empty place closes', async () => {
    await show([{ kind: 'video', name: 'clip.mp4', url: '/clip.mp4' }], 0)
    expect(host.querySelector('.viewer__zoom')).toBeNull()
    await key('+')
    await press(picture(), [500, 300])
    expect(transform()).toBe('')
    await press(stage(), [20, 20])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not zoom a picture that has not loaded', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0)
    await show()
    await act(async () => button().click())
    expect(transform()).toBe('')
  })
})

describe('splitName', () => {
  it('splits the extension after the last folder only', () => {
    expect(splitName('a/b.c/readme')).toEqual(['a/b.c/readme', ''])
    expect(splitName('shots/.env')).toEqual(['shots/.env', ''])
    expect(splitName('clip.final.mp4')).toEqual(['clip.final', '.mp4'])
  })
})

describe('the viewer dock (BTN-2082)', () => {
  const two: Media[] = [{ kind: 'image', name: 'dir/a.png', url: '/a.png' }, { kind: 'image', name: 'b.png', url: '/b.png' }]
  const press = (element: Element) => act(async () => {
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
  })

  it('copies the whole file name on a press of the plaque', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await view(host, two)
    await act(async () => host.querySelector<HTMLElement>('.viewer__name')!.click())
    expect(writeText).toHaveBeenCalledWith('dir/a.png')
    expect(host.querySelector('.viewer__name-copied')).not.toBeNull()
  })

  it('closes on the empty dock around the controls, not on the name, the pill or Open', async () => {
    const onClose = vi.fn()
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root.render(createElement(MediaViewer, { items: two, index: 0, onIndex: () => {}, onClose })))
    for (const inside of ['.viewer__name', '.viewer__pill', '.viewer__step', '.viewer__open']) await press(host.querySelector(inside)!)
    expect(onClose).not.toHaveBeenCalled()
    await press(host.querySelector('.viewer__controls')!)
    await press(host.querySelector('.viewer__dock')!)
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})