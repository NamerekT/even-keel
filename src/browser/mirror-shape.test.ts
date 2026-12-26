import { describe, expect, it } from 'vitest'
import { absolute, isAssetType, mirrorCss } from './mirror-shape.js'

const assetOf = (url: string) => `/asset?${url}`
const css = (text: string, { base = 'https://example.com/css/site.css', dark = true } = {}) => mirrorCss(text, { base, dark, assetOf })

describe('the style of a mirrored page', () => {
  it.each([
    ['url(pic.png)', 'url("/asset?https://example.com/css/pic.png")'],
    [`url( '../pic one.png' )`, 'url("/asset?https://example.com/pic%20one.png")'],
    ['url("//cdn.example.com/f.woff2") format("woff2")', 'url("/asset?https://cdn.example.com/f.woff2") format("woff2")'],
    ['@import "base.css" screen;', '@import url("/asset?https://example.com/css/base.css") screen;'],
    ['@import url(base.css);', '@import url("/asset?https://example.com/css/base.css");'],
  ])('asks Even Keel for %s', (text, there) => expect(css(text)).toBe(there))

  it.each(['url(#grad)', 'url(data:image/png;base64,AAAA)', 'url("")', 'url(about:blank)', 'url(javascript:alert(1))'])('leaves %s as it is', (text) => expect(css(text)).toBe(text))

  it('is of the scheme the page sees, whatever the person has', () => {
    const text = '@media (prefers-color-scheme: dark){a{}} @media (prefers-color-scheme:light){b{}} :root{color-scheme: light dark}'
    expect(css(text)).toBe('@media (min-width:0px){a{}} @media (max-width:0px){b{}} :root{color-scheme: dark}')
    expect(css(text, { dark: false })).toBe('@media (max-width:0px){a{}} @media (min-width:0px){b{}} :root{color-scheme: light}')
  })

  it('is for the mouse of the page, not for the phone of the person', () => {
    expect(css('@media (hover){} @media (hover:none){} @media (any-pointer: coarse){} @media (pointer:fine){}')).toBe('@media (min-width:0px){} @media (max-width:0px){} @media (max-width:0px){} @media (min-width:0px){}')
    expect(css('@media (prefers-reduced-motion){} @media (prefers-reduced-motion: no-preference){}')).toBe('@media (max-width:0px){} @media (min-width:0px){}')
  })
})

it("reads the page's full screen by the mirror's mark, and leaves what only looks like its selector", () => {
  expect(css('.a:fullscreen,.b:-webkit-full-screen .c{d:e}')).toBe('.a[data-even-keel-fullscreen],.b[data-even-keel-fullscreen] .c{d:e}')
  const kept = '@media (display-mode:fullscreen){a{grid-area:fullscreen}}'
  expect(css(kept)).toBe(kept)
})

it('reads an address of the page, and none of what is not asked for over the net', () => {
  expect(absolute('a.png', 'http://localhost:4761/shop/')).toBe('http://localhost:4761/shop/a.png')
  for (const link of ['', '#a', 'data:,x', 'mailto:someone@example.com', 'a.png']) expect(absolute(link)).toBeUndefined()
})

it('gives out pictures, styles and fonts, never a page or a script', () => {
  for (const type of ['image/svg+xml', 'image/png', 'font/woff2', 'text/css', 'application/font-woff', 'application/x-font-ttf']) expect(isAssetType(type)).toBe(true)
  for (const type of ['text/html', 'text/javascript', 'application/json', 'text/css; x', 'application/xhtml+xml', '']) expect(isAssetType(type)).toBe(false)
})
