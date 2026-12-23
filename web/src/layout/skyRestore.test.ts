import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startSky } from './skyDrawing.js'

type Listener = () => void

const heardWindows = vi.hoisted(() => new Set<() => void>())
vi.mock('../ui/windowStack.js', async (original) => ({
  ...(await original<typeof import('../ui/windowStack.js')>()),
  onWindowsChange: (listener: Listener) => {
    heardWindows.add(listener)
    return () => heardWindows.delete(listener)
  },
}))

class FakeCanvas {
  width = 0
  height = 0
  lost = false
  under = false
  closest() {
    return this.under ? { dataset: { endless: 'paused' } } : null
  }
  readonly listeners = new Map<string, Listener>()
  readonly calls: string[] = []
  private readonly context = new Proxy(
    { isContextLost: () => this.lost },
    {
      get: (target, name: string) => {
        if (name in target) return target[name as keyof typeof target]
        return () => {
          this.calls.push(name)
          return { addColorStop: () => {} }
        }
      },
      set: () => true,
    },
  )
  getContext() {
    return this.context
  }
  addEventListener(name: string, listener: Listener) {
    this.listeners.set(name, listener)
  }
  removeEventListener(name: string) {
    this.listeners.delete(name)
  }
}

describe('startSky after the page sat in the background', () => {
  let made: FakeCanvas[]
  let frames: FrameRequestCallback[]
  let documentListeners: Map<string, Listener>
  let fakeDocument: { hidden: boolean; createElement: () => FakeCanvas; addEventListener: (name: string, listener: Listener) => void; removeEventListener: (name: string) => void }
  let canvas: FakeCanvas
  let stop: () => void

  const header = {
    getBoundingClientRect: () => ({ left: 0, right: 800, width: 800, height: 52 }),
    querySelectorAll: () => [],
    querySelector: () => null,
  }

  const runFrame = () => {
    const queued = frames
    frames = []
    for (const callback of queued) callback(1000)
  }

  beforeEach(() => {
    made = []
    frames = []
    documentListeners = new Map()
    fakeDocument = {
      hidden: false,
      createElement: () => {
        const part = new FakeCanvas()
        made.push(part)
        return part
      },
      addEventListener: (name, listener) => documentListeners.set(name, listener),
      removeEventListener: (name) => documentListeners.delete(name),
    }
    vi.stubGlobal('document', fakeDocument)
    vi.stubGlobal('window', { devicePixelRatio: 2 })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('removeEventListener', () => {})
    canvas = new FakeCanvas()
    stop = startSky(canvas as unknown as HTMLCanvasElement, header as unknown as HTMLElement, () => {})
  })

  afterEach(() => {
    stop()
    vi.unstubAllGlobals()
  })

  const showAgain = () => {
    fakeDocument.hidden = true
    documentListeners.get('visibilitychange')!()
    fakeDocument.hidden = false
    documentListeners.get('visibilitychange')!()
  }

  it('draws the band and the crescent once while nothing happens', () => {
    expect(made).toHaveLength(2)
    runFrame()
    runFrame()
    expect(made).toHaveLength(2)
  })

  it('draws the band and the crescent anew when the tab is shown again', () => {
    showAgain()
    expect(made).toHaveLength(4)
  })

  it('stands under a modal window and goes on when the window closes', () => {
    canvas.under = true
    runFrame()
    expect(frames).toHaveLength(0)
    canvas.under = false
    for (const heard of heardWindows) heard()
    expect(frames).toHaveLength(1)
  })

  it('draws nothing anew while the tab is hidden', () => {
    fakeDocument.hidden = true
    documentListeners.get('visibilitychange')!()
    expect(made).toHaveLength(2)
  })

  it('draws them anew in the next frame when the browser took away one of their canvases', () => {
    made[1]!.lost = true
    runFrame()
    expect(made).toHaveLength(4)
    runFrame()
    expect(made).toHaveLength(4)
  })

  it('sets the scale again and redraws them when the main canvas gets its context back', () => {
    const scaled = canvas.calls.filter((name) => name === 'setTransform').length
    canvas.lost = true
    canvas.listeners.get('contextlost')?.()
    runFrame()
    canvas.lost = false
    canvas.listeners.get('contextrestored')!()
    expect(canvas.calls.filter((name) => name === 'setTransform')).toHaveLength(scaled + 1)
    expect(made).toHaveLength(4)
  })
})
