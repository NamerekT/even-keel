import type { BaseWindow, WebContentsView } from 'electron'
import { describe, expect, it } from 'vitest'
import type { SiteTab } from './site-tab.js'
import { Stage } from './stage.js'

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
      addChildView: (view: unknown) => void (this.views = [...without(view), view]),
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
  const stage = new Stage(window as unknown as BaseWindow, () => 36, () => window.setFullScreen())
  const hub = { setBounds() {}, setBackgroundColor() {}, webContents: { getZoomFactor: () => 1, focus() {} } } as unknown as WebContentsView
  const site = { id: 'agent:p1/ABC-1/main', view: {}, isClosed: false, rests: false, window: null, show() {}, bounds() {}, rest(on: boolean) { this.rests = on } }
  const tab = site as unknown as SiteTab
  stage.setHub(hub)
  stage.put(tab, BOX)
  return { window, stage, hub, site, tab }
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
