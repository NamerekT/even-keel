import { describe, expect, it } from 'vitest'
import { CHANGE, FULL, META, rewriter, Source, type Attributes, type Recorded, type Written } from './rewrite.js'

const at = (url: string) => `/asset?${url}`
const HERE = '/asset?https://example.com/shop/'

/** The page of the test: element 5 is an `img`, 6 a `style`, 7 the text in it, 8 a text elsewhere. */
function rewrite(dark = true) {
  const act = rewriter({ dark, assetOf: at, tagOf: (id) => ({ 5: 'img', 6: 'style' })[id], parentOf: (id) => (id === 7 ? 'style' : 'p') })
  act({ type: META, timestamp: 0, data: { href: 'https://example.com/shop/' } })
  return (type: number, data: Recorded['data']) => {
    act({ type, timestamp: 0, data })
    return data
  }
}
const written = (tagName: string, attributes: Attributes, childNodes: Written[] = []): Written => ({ id: 2, type: 2, tagName, attributes, childNodes })
const element = (tagName: string, attributes: Attributes) => rewrite()(FULL, { node: written('body', {}, [written(tagName, attributes)]) }).node!.childNodes![0]!.attributes

describe('the events of a page made fit for its mirror', () => {
  it.each<[string, string, Attributes, Attributes]>([
    ['a picture is asked for through Even Keel', 'img', { src: 'a.png', alt: 'a' }, { src: `${HERE}a.png`, alt: 'a' }],
    ['what the page has loaded does not wait for the scroll here too', 'img', { src: 'a.png', loading: 'lazy' }, { src: `${HERE}a.png` }],
    ['so is a style sheet', 'link', { rel: 'stylesheet', href: '/s.css', integrity: 'sha', crossorigin: '' }, { rel: 'stylesheet', href: '/asset?https://example.com/s.css' }],
    ['nothing else is fetched ahead', 'link', { rel: 'preload', href: '/x.js' }, { rel: 'preload' }],
    ['a link keeps its address: the person may copy it', 'a', { href: '/next', onclick: 'go()' }, { href: '/next' }],
    ['no handler comes along', 'BUTTON', { onclick: 'go()', ONFOCUS: 'go()', autofocus: '' }, {}],
    ['a frame loads nothing by itself', 'iframe', { src: 'https://example.com/ad', srcdoc: '<p>', sandbox: '', width: '10' }, { width: '10' }],
    ['a film is a picture of it', 'video', { src: 'a.mp4', autoplay: '', poster: 'a.jpg', rr_mediaState: 'played' }, { poster: `${HERE}a.jpg` }],
    ['a script has no address', 'script', { src: 'a.js' }, {}],
    ['a page does not send the mirror elsewhere', 'meta', { 'http-equiv': 'refresh', content: '0;url=/next' }, { content: '0;url=/next' }],
    ['the suggestions of a field are drawn by Even Keel', 'input', { list: 'cities', type: 'text' }, { type: 'text' }],
    ['a popover opens only as the page says', 'div', { popover: '' }, { popover: 'manual' }],
    ['a style in place has its pictures too', 'div', { style: 'background:url(a.png)' }, { style: `background:url("${HERE}a.png")` }],
    ['so has the text of a sheet', 'style', { _cssText: 'a{background:url(a.png)}' }, { _cssText: `a{background:url("${HERE}a.png")}` }],
    ['a drawing keeps the link to a part of itself', 'use', { href: '#icon' }, { href: '#icon' }],
  ])('%s', (_, tag, before, after) => expect(element(tag, before)).toEqual(after))

  it('makes the page of the scheme it sees', () => {
    const scheme = (dark: boolean) => rewrite(dark)(FULL, { node: written('meta', { name: 'color-scheme', content: 'light dark' }) }).node!.attributes!.content
    expect([scheme(true), scheme(false)]).toEqual(['dark', 'light'])
  })

  it('looks into what the page adds and changes later', () => {
    const act = rewrite()
    const { adds, attributes, texts } = act(CHANGE, {
      source: Source.mutation,
      adds: [{ parentId: 6, node: { id: 9, type: 3, textContent: 'a{background:url(b.png)}' } }, { parentId: 1, node: written('img', { src: 'b.png', onload: 'x()' }) }],
      attributes: [{ id: 5, attributes: { src: 'c.png', onerror: 'x()', alt: null } }, { id: 1, attributes: { style: { background: 'url(c.png)', color: false, width: ['1px', 'important'] } } }],
      texts: [{ id: 7, value: 'a{background:url(d.png)}' }, { id: 8, value: 'url(d.png)' }],
    })
    expect(adds!.map(({ node }) => node.textContent ?? node.attributes)).toEqual([`a{background:url("${HERE}b.png")}`, { src: `${HERE}b.png` }])
    expect(attributes!.map((each) => each.attributes)).toEqual([{ src: `${HERE}c.png`, alt: null }, { style: { background: `url("${HERE}c.png")`, color: false, width: ['1px', 'important'] } }])
    expect(texts!.map(({ value }) => value)).toEqual([`a{background:url("${HERE}d.png")}`, 'url(d.png)'])
  })

  it('looks into the rules and the fonts a script adds', () => {
    const act = rewrite()
    const url = `url("${HERE}a.png")`
    expect(act(CHANGE, { source: Source.rules, adds: [{ rule: 'a{b:url(a.png)}' }] as never, replace: 'url(a.png)', replaceSync: 'url(a.png)' })).toMatchObject({ adds: [{ rule: `a{b:${url}}` }], replace: url, replaceSync: url })
    expect(act(CHANGE, { source: Source.declaration, set: { value: 'url(a.png)' } }).set).toEqual({ value: url })
    expect(act(CHANGE, { source: Source.adopted, styles: [{ rules: [{ rule: 'url(a.png)' }] }] }).styles).toEqual([{ rules: [{ rule: url }] }])
    expect(act(CHANGE, { source: Source.font, fontSource: 'url(a.png)', buffer: false }).fontSource).toBe(url)
    expect(act(CHANGE, { source: Source.font, fontSource: '[1,2]', buffer: true }).fontSource).toBe('[1,2]')
  })
})
