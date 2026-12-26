// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('the view of a site (BTN-2480)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetModules()
  })

  it.each([
    ['http://localhost:4761/cart', 'localhost:4761'],
    ['https://shop.example.com/a?b', 'shop.example.com'],
    ['http://0f3a9c.localhost:4790/report.html', 'files'],
    ['http://77aa01.localhost:4790/other.html', 'files'],
    ['about:blank', ''],
    ['', ''],
  ])('keeps the choice of %s by "%s"', async (url, site) => {
    expect((await import('./tabViews.js')).siteOf(url)).toBe(site)
  })

  it('outlives the page, and forgets the oldest of too many', async () => {
    const { chooseView } = await import('./tabViews.js')
    for (let each = 0; each <= 200; each++) chooseView(`s${each}.example.com`, 'video')
    chooseView('s1.example.com', 'mirror')
    const kept = JSON.parse(localStorage.getItem('even-keel.tabViews')!) as Record<string, string>
    expect(Object.keys(kept)).toHaveLength(200)
    expect([kept['s0.example.com'], kept['s1.example.com'], Object.keys(kept).at(-1)]).toEqual([undefined, 'mirror', 's1.example.com'])
  })
})
