import { describe, expect, it } from 'vitest'
import { boxOf, broughtCookies, coverOf, cssCursor, hubClosed, markAt, marksOf, MouseRoute, originsOf, scaled, signOutOf, siteKeys, siteMayUse, toForget } from './tab-rules.js'

describe('what the page asks to sign out', () => {
  it('takes named sites or all but the kept ones, and nothing else', () => {
    expect(signOutOf({ sites: ['example.com'] })).toEqual({ sites: ['example.com'] })
    expect(signOutOf({ keep: [] })).toEqual({ keep: [] })
    // A broken ask must not turn into "sign out of everything".
    expect([undefined, null, {}, 'example.com', { sites: 'example.com' }, { keep: [1] }, { keep: null }].map(signOutOf)).toEqual(Array(7).fill(undefined))
  })
})

const place = { x: 400, y: 100, width: 400, height: 400 }
const tip = { x: 500, y: 90, width: 100, height: 40 }

describe('who gets the mouse over the hub page', () => {
  it('is the page while no tab is on view, or all of its place is the page’s', () => {
    expect(new MouseRoute().take('down', { x: 450, y: 150 }, null, null)).toBe('page')
    expect(new MouseRoute().take('down', { x: 450, y: 150 }, place, { boxes: null })).toBe('page')
  })

  it('is the tab inside its place, outside every box of the page', () => {
    const route = new MouseRoute()
    expect(route.take('move', { x: 450, y: 150 }, place, { boxes: [tip] })).toBe('tab')
    expect(route.take('move', { x: 550, y: 110 }, place, { boxes: [tip] })).toBe('page')
    expect(route.take('move', { x: 399, y: 150 }, place, { boxes: [tip] })).toBe('page')
    expect(route.take('move', { x: 800, y: 150 }, place, { boxes: [tip] })).toBe('page')
  })

  it('stays with who got the press until every button is let go', () => {
    const route = new MouseRoute()
    expect(route.take('down', { x: 450, y: 150 }, place, { boxes: [tip] })).toBe('tab')
    expect(route.take('move', { x: 10, y: 10 }, place, { boxes: [tip] })).toBe('tab')
    expect(route.take('down', { x: 10, y: 10 }, place, { boxes: [tip] })).toBe('tab')
    expect(route.take('up', { x: 10, y: 10 }, place, { boxes: [tip] })).toBe('tab')
    expect(route.take('up', { x: 10, y: 10 }, place, { boxes: [tip] })).toBe('tab')
    expect(route.take('move', { x: 10, y: 10 }, place, { boxes: [tip] })).toBe('page')
  })

  it('forgets a press when the tab goes from under it', () => {
    const route = new MouseRoute()
    route.take('down', { x: 450, y: 150 }, place, { boxes: [] })
    route.clear()
    expect(route.take('move', { x: 10, y: 10 }, place, { boxes: [] })).toBe('page')
  })
})

describe('scaled', () => {
  it('puts a box of the zoomed page on whole pixels, its far edges rounded by themselves', () => {
    expect(scaled({ x: 10.4, y: 20.4, width: 100.4, height: 50 }, 1.25)).toEqual({ x: 13, y: 26, width: 126, height: 62 })
  })
})

describe('markAt', () => {
  const spots = [
    { id: 'a', box: { x: 10, y: 50, width: 90, height: 20 }, seen: true },
    { id: 'b', box: { x: 200, y: 0, width: 300, height: 20 }, seen: true },
    { id: 'c', box: { x: 300, y: 300, width: 10, height: 10 }, seen: false },
    { id: 'd', box: null, seen: false },
  ]
  const size = { width: 400, height: 400 }

  it('is the circle on the top right corner of a place in sight', () => {
    expect(markAt(spots, size, { x: 108, y: 44 })).toBe('a')
    expect(markAt(spots, size, { x: 90, y: 66 })).toBe(null)
    expect(markAt(spots, size, { x: 310, y: 300 })).toBe(null)
  })

  it('is held inside the page', () => {
    expect(markAt(spots, size, { x: 388, y: 12 })).toBe('b')
  })

  it('is the last drawn of two on one place', () => {
    expect(markAt([spots[0]!, { ...spots[0]!, id: 'z' }], size, { x: 100, y: 50 })).toBe('z')
  })
})

describe('siteKeys', () => {
  const key = (over: object) => ({ type: 'keyDown', key: '', code: '', control: false, meta: false, alt: false, shift: false, ...over })

  it('takes the ways of the history, the reload, the tools and the way out from the site', () => {
    expect(siteKeys(key({ key: 'Escape', shift: true }), false)).toBe('leave')
    expect(siteKeys(key({ key: 'F5' }), false)).toBe('reload')
    expect(siteKeys(key({ key: 'к', code: 'KeyR', control: true }), false)).toBe('reload')
    expect(siteKeys(key({ key: 'ArrowLeft', alt: true }), false)).toBe('back')
    expect(siteKeys(key({ key: 'ArrowRight', alt: true }), false)).toBe('forward')
    expect(siteKeys(key({ code: 'KeyI', control: true, shift: true }), false)).toBe('tools')
  })

  it('leaves the rest to the site', () => {
    expect(siteKeys(key({ key: 'Escape' }), false)).toBe(null)
    expect(siteKeys(key({ code: 'KeyK', control: true }), false)).toBe(null)
    expect(siteKeys(key({ code: 'KeyW', control: true }), false)).toBe(null)
    expect(siteKeys(key({ type: 'keyUp', key: 'F5' }), false)).toBe(null)
  })

  it("hands the page's keys of pointing to it, by the key's place (BTN-2701)", () => {
    const own = { element: 'Alt+E', area: 'Alt+A' }
    // A Cyrillic letter, and a Mac's Option+E, which is a dead key there.
    expect(siteKeys(key({ key: 'у', code: 'KeyE', alt: true }), false, own)).toBe('element')
    expect(siteKeys(key({ key: 'Dead', code: 'KeyE', alt: true }), true, own)).toBe('element')
    expect(siteKeys(key({ code: 'KeyA', alt: true }), false, own)).toBe('area')
    // AltGr, the Euro of a German layout, is Ctrl+Alt.
    expect(siteKeys(key({ key: '€', code: 'KeyE', alt: true, control: true }), false, own)).toBe(null)
    expect(siteKeys(key({ code: 'KeyE', alt: true }), false)).toBe(null)
    expect(siteKeys(key({ code: 'KeyP', control: true }), false, { element: 'Mod+P' })).toBe('element')
  })

  it('goes by Cmd on a Mac, where Alt with an arrow moves the caret', () => {
    expect(siteKeys(key({ code: 'KeyR', meta: true }), true)).toBe('reload')
    expect(siteKeys(key({ code: 'KeyR', control: true }), true)).toBe(null)
    expect(siteKeys(key({ key: 'ArrowLeft', alt: true }), true)).toBe(null)
    expect(siteKeys(key({ code: 'BracketLeft', meta: true }), true)).toBe('back')
  })
})

describe('siteMayUse', () => {
  it('gives a site only what shows itself or asks for nothing', () => {
    expect(siteMayUse('fullscreen')).toBe(true)
    expect(siteMayUse('clipboard-sanitized-write')).toBe(true)
    for (const each of ['media', 'geolocation', 'notifications', 'clipboard-read', 'midi']) expect(siteMayUse(each)).toBe(false)
  })

  it('opens another program only for mail and a phone number', () => {
    expect(siteMayUse('openExternal', 'mailto:jane@example.com')).toBe(true)
    expect(siteMayUse('openExternal', 'tel:+15550100')).toBe(true)
    expect(siteMayUse('openExternal', 'ms-settings:display')).toBe(false)
    expect(siteMayUse('openExternal')).toBe(false)
  })
})

describe('what the page sends', () => {
  const box = { x: 1, y: 2, width: 3, height: 4 }

  it('is a box only when it is one', () => {
    expect(boxOf({ ...box, more: 1 })).toEqual(box)
    for (const raw of [null, undefined, 'box', { ...box, x: Number.NaN }, { ...box, width: -1 }, { x: 1, y: 2 }]) expect(boxOf(raw)).toBeNull()
  })

  it('covers the tab with nothing, with boxes, or whole', () => {
    expect(coverOf(null)).toBeNull()
    expect(coverOf({ boxes: null })).toEqual({ boxes: null })
    expect(coverOf({ boxes: [box, 'x'] })).toEqual({ boxes: [box] })
    expect(coverOf({})).toBeUndefined()
    expect(coverOf(undefined)).toBeUndefined()
  })

  it('draws only marks', () => {
    expect(marksOf([{ id: 'a', n: 1, active: true }, { id: '', n: 2 }, null, { id: 'b', n: 'x' }, { id: 'c', n: 3 }])).toEqual([{ id: 'a', n: 1, active: true }, { id: 'c', n: 3, active: false }])
    expect(marksOf('marks')).toEqual([])
  })
})

describe('the rest', () => {
  it('names the cursor as CSS does', () => {
    expect(cssCursor('pointer')).toBe('default')
    expect(cssCursor('hand')).toBe('pointer')
    expect(cssCursor('text')).toBe('text')
    expect(cssCursor('col-resize')).toBe('col-resize')
    expect(cssCursor('custom')).toBe('default')
  })

  it('closes the port of a hub on this machine under any name of it', () => {
    expect(hubClosed('http://localhost:4747')).toEqual({ ports: [4747], urls: ['http://localhost:4747'] })
    expect(hubClosed('http://127.0.0.1:4747')).toEqual({ ports: [4747], urls: ['http://127.0.0.1:4747'] })
    expect(hubClosed('https://hub.example.com')).toEqual({ ports: [], urls: ['https://hub.example.com'] })
    expect(hubClosed(null)).toEqual({ ports: [], urls: [] })
  })

  it('forgets the tabs hidden longest, never one on view', () => {
    const tabs = [
      { id: 'a', hidden: 5 },
      { id: 'b', hidden: null },
      { id: 'c', hidden: 1 },
      { id: 'd', hidden: 3 },
    ]
    expect(toForget(tabs, 2)).toEqual(['c', 'd'])
    expect(toForget(tabs, 4)).toEqual([])
    expect(toForget(tabs, 0)).toEqual(['c', 'd', 'a'])
  })

  it('brings the cookies only of the sites with no sign-in here, and names where their storage is', () => {
    const own = [{ domain: '.example.com' }, { domain: 'app.example.org' }]
    const old = [{ domain: 'accounts.example.com' }, { domain: '.example.org' }, { domain: 'notexample.com' }, { domain: '.shop.example.net' }, { domain: 'localhost' }, { domain: '127.0.0.1' }, {}]
    const brought = broughtCookies(own, old)
    expect(brought.map(({ domain }) => domain)).toEqual(['notexample.com', '.shop.example.net', 'localhost', '127.0.0.1'])
    expect(originsOf(brought)).toEqual(['https://notexample.com', 'https://www.notexample.com', 'https://shop.example.net'])
  })
})
