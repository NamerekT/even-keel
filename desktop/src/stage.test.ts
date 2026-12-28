import type { BaseWindow, WebContentsView } from 'electron'
import { describe, expect, it } from 'vitest'
import type { SiteTab } from './site-tab.js'
import { Stage } from './stage.js'
import type { StillView } from './still.js'

const BOX = { x: 10, y: 10, width: 300, height: 200 }

/** A window as Electron has it: closed, it throws at every touch. */
class FakeWindow {
  closed = false
  views: unknown[] = []
  private readonly heard = new Map<string, (() => void)[]>()

  on(event: string, listener: () => void): void {
    this.heard.set(event, [...(this.heard.get(event) ?? []), listener])
  }

  get contentView() {
    this.touch()
    const without = (view: unknown) => this.views.filter((each) => each !== view)
    return {
      children: this.views,
      addChildView: (view: unknown, index?: number) => void (this.views = without(view).toSpliced(index ?? this.views.length, 0, view)),
      removeChildView: (view: unknown) => void (this.views = without(view)),
    }
  }

  getContentSize(): number[] {
    this.touch()
    return [800, 600]
  }

  isFocused(): boolean {
    this.touch()
    return true
  }

  setFullScreen(): void {
    this.touch()
  }

  close(): void {
    this.closed = true
    this.say('closed')
  }

  say(event: string): void {
    for (const each of this.heard.get(event) ?? []) each()
  }

  isVisible(): boolean {
    this.touch()
    return true
  }

  isMinimized(): boolean {
    this.touch()
    return false
  }

  private touch(): void {
    if (this.closed) throw new TypeError('Object has been destroyed')
  }
}

function setUp() {
  const window = new FakeWindow()
  const drawn: (string | null)[] = []
  const still = { view: { setBounds() {} }, draw: async (picture: unknown) => void drawn.push(picture as string | null), focused: () => false, end() {} }
  const stage = new Stage(window as unknown as BaseWindow, () => 36, () => window.setFullScreen(), () => still as unknown as StillView)
  const hub = { setBounds() {}, setBackgroundColor() {}, webContents: { getZoomFactor: () => 1, focus() {} } } as unknown as WebContentsView
  let shown: () => void = () => {}
  const site = {
    id: 'agent:p1/ABC-1/main',
    view: { getBounds: () => BOX },
    contents: { focus() {} },
    isClosed: false,
    rests: false,
    window: null,
    show() {},
    bounds() {},
    rest(on: boolean) { this.rests = on },
    snap: async () => 'seen',
    redrawn: () => new Promise<void>((done) => (shown = done)),
  }
  const tab = site as unknown as SiteTab
  stage.setHub(hub)
  stage.put(tab, BOX)
  /** The site has drawn itself anew, and what waited for it went on. */
  const restored = async () => {
    shown()
    await new Promise(setImmediate)
  }
  return { window, stage, hub, site, tab, still: still.view, drawn, restored }
}

describe('Stage', () => {
  it('takes a tab that closed itself out of the window', () => {
    const { window, stage, hub, site, tab } = setUp()
    expect(window.views).toEqual([hub, site.view])
    site.isClosed = true
    stage.take(tab)
    expect(window.views).toEqual([hub])
  })

  it('lets a tab go on elsewhere while the window shows nothing', () => {
    const { window, hub, site } = setUp()
    window.say('minimize')
    expect([window.views, site.rests]).toEqual([[hub], true])
    window.say('restore')
    expect([window.views, site.rests]).toEqual([[hub, site.view], false])
    window.say('hide')
    expect([window.views, site.rests]).toEqual([[hub], true])
    window.say('resize')
    window.say('show')
    expect([window.views, site.rests]).toEqual([[hub, site.view], false])
  })

  it('lays a still of the tab over it for a picture, and takes it away once the site is drawn anew', async () => {
    const { window, stage, hub, site, tab, still, drawn, restored } = setUp()
    const release = await stage.hold(tab)
    expect([window.views, drawn]).toEqual([[hub, site.view, still], ['seen']])
    release()
    expect(window.views).toEqual([hub, site.view, still])
    await restored()
    // Cleared first: a view added again shows its last frame until it draws the next one.
    expect([window.views, drawn]).toEqual([[hub, site.view], ['seen', null]])
  })

  it('keeps the still while another picture is being taken', async () => {
    const { window, stage, hub, site, tab, still, drawn, restored } = setUp()
    const first = await stage.hold(tab)
    first()
    const second = await stage.hold(tab)
    await restored()
    expect([window.views, drawn]).toEqual([[hub, site.view, still], ['seen']])
    second()
    await restored()
    expect(window.views).toEqual([hub, site.view])
  })

  it('keeps the still between the tab and the page that comes over it', async () => {
    const { window, stage, hub, site, tab, still } = setUp()
    await stage.hold(tab)
    stage.cover({ boxes: null })
    expect(window.views).toEqual([site.view, still, hub])
    stage.cover(null)
    expect(window.views).toEqual([hub, site.view, still])
  })

  it('takes the still away with a tab that goes off view, and lays none over one that is not seen', async () => {
    const { window, stage, hub, site, tab } = setUp()
    await stage.hold(tab)
    stage.take(tab)
    expect(window.views).toEqual([hub])
    await stage.hold(tab)
    expect(window.views).toEqual([hub])
    stage.put(tab, BOX)
    window.say('minimize')
    await stage.hold(tab)
    expect([window.views, site.rests]).toEqual([[hub], true])
  })

  it('leaves a closed window alone when its tab goes after it', () => {
    const { window, stage, site, tab } = setUp()
    stage.keys(tab, true)
    window.close()
    site.isClosed = true
    expect(() => stage.take(tab)).not.toThrow()
  })

  it('leaves a closed window alone when a tab on the full screen goes after it', () => {
    const { window, stage, site, tab } = setUp()
    stage.tabFullScreen(tab, true)
    window.close()
    site.isClosed = true
    expect(() => {
      stage.tabFullScreen(tab, false)
      stage.take(tab)
    }).not.toThrow()
  })
})
