import { absolute, mirrorCss } from '../../../src/browser/mirror-shape.js'

/** The recorder's events as far as the mirror reads them: numbers of its own, `rrweb`'s `NodeType`, `EventType` and `IncrementalSource`. */
export const DOCUMENT = 0
const DOCTYPE = 1
export const FULL = 2
export const CHANGE = 3
export const META = 4
export const OWN = 5
export const Source = { mutation: 0, pointer: 2, scroll: 3, input: 5, media: 7, rules: 8, font: 10, declaration: 13, selection: 14, adopted: 15 } as const

export type Attributes = Record<string, unknown>
export interface Written {
  id: number
  type: number
  tagName?: string
  attributes?: Attributes
  textContent?: string
  childNodes?: Written[]
  /** It has a shadow root. */
  isShadowHost?: boolean
  /** It stands right in the shadow root of its parent. */
  isShadow?: boolean
  /** Of a document drawn in quirks mode, `BackCompat`; of no other. */
  compatMode?: string
}
interface Rules {
  replace?: string
  replaceSync?: string
}
export interface Recorded {
  type: number
  timestamp: number
  data: Rules & {
    href?: string
    node?: Written
    source?: number
    initialOffset?: { left: number; top: number }
    adds?: Array<{ parentId: number; node: Written }>
    attributes?: Array<{ id: number; attributes: Attributes }>
    texts?: Array<{ id: number; value: string | null }>
    set?: { value: string | null }
    styles?: Array<{ rules: Array<{ rule: string }> }>
    fontSource?: string
    buffer?: boolean
  }
}

interface Options {
  /** The page sees a dark system. */
  dark: boolean
  /** Where the page's picture, style or font is asked for. */
  assetOf: (url: string) => string
  /** The element of this id as it stands in the mirror, by its name in lower case. */
  tagOf: (id: number) => string | undefined
  /** The element the text of this id is in. */
  parentOf: (id: number) => string | undefined
}

const FRAMES = new Set(['iframe', 'frame', 'embed', 'object'])
const MEDIA = new Set(['audio', 'video'])
const LINKS: Record<string, readonly string[]> = { img: ['src'], input: ['src'], video: ['poster'], image: ['href', 'xlink:href'], feimage: ['href', 'xlink:href'], link: ['href'] }

/** What the mirror's element must not have: it would load, start or take the focus by itself. */
function isDropped(tag: string, name: string, attributes: Attributes): boolean {
  if (name.startsWith('on') || name === 'autofocus' || name === 'integrity' || name === 'crossorigin' || name === 'nonce') return true
  if (FRAMES.has(tag)) return name === 'src' || name === 'srcdoc' || name === 'sandbox' || name === 'data'
  if (MEDIA.has(tag)) return name === 'src' || name === 'autoplay' || name.startsWith('rr_media')
  // The page gives an empty picture in place of one it has not loaded.
  if (tag === 'img') return name === 'loading'
  if (tag === 'source') return name === 'src' || name === 'srcset'
  if (tag === 'script' || tag === 'noscript') return name === 'src'
  if (tag === 'meta') return name === 'http-equiv'
  // Even Keel draws the page's own suggestions.
  if (tag === 'input') return name === 'list'
  return tag === 'link' && name === 'href' && !/\bstylesheet\b/i.test(String(attributes.rel ?? 'stylesheet'))
}

/** Makes the recorded events fit for the mirror's frame, in place: every address leads to Even Keel, and nothing acts by itself. */
export function rewriter({ dark, assetOf, tagOf, parentOf }: Options): (event: Recorded) => void {
  let base: string | undefined
  const css = (text: string) => mirrorCss(text, { ...(base !== undefined && { base }), dark, assetOf })
  const link = (value: string) => {
    const url = absolute(value, base)
    return url === undefined ? value : assetOf(url)
  }
  const attributesOf = (tag: string, attributes: Attributes) => {
    for (const [name, value] of Object.entries(attributes)) {
      const lower = name.toLowerCase()
      if (value === null) continue
      if (isDropped(tag, lower, attributes)) delete attributes[name]
      else if (lower === 'popover') attributes[name] = 'manual'
      else if (name === 'style' && typeof value === 'object') {
        const style = value as Record<string, string | [string, string] | false>
        for (const [property, of] of Object.entries(style)) if (of !== false) style[property] = Array.isArray(of) ? [css(of[0]), of[1]] : css(of)
      } else if (typeof value !== 'string') continue
      else if (name === 'style' || name === '_cssText') attributes[name] = css(value)
      else if (lower === 'background' || LINKS[tag]?.includes(lower)) attributes[name] = link(value)
    }
    if (tag === 'meta' && /^color-scheme$/i.test(String(attributes.name)) && typeof attributes.content === 'string') {
      if (/light/i.test(attributes.content) && /dark/i.test(attributes.content)) attributes.content = dark ? 'dark' : 'light'
    }
  }
  /**
   * The library writes a doctype of quirks mode only into a document that has none of its own (its own it adds by the
   * DOM, which sets no mode), and for a root with `xmlns` one that does not give that mode.
   */
  const quirks = (document: Written) => {
    const rest = document.childNodes?.filter((each) => each.type !== DOCTYPE)
    // The library reads the first child of a quirks document: one with a doctype alone keeps it.
    if (!rest?.length) return
    document.childNodes = rest
    for (const each of rest) delete each.attributes?.xmlns
  }
  const walk = (node: Written, parent?: string) => {
    if (node.compatMode === 'BackCompat') quirks(node)
    const tag = node.tagName?.toLowerCase()
    if (tag !== undefined && node.attributes !== undefined) attributesOf(tag, node.attributes)
    if (parent === 'style' && node.textContent) node.textContent = css(node.textContent)
    for (const each of node.childNodes ?? []) walk(each, tag)
  }
  const rules = (list: ReadonlyArray<{ rule: string }> | undefined) => {
    for (const each of list ?? []) each.rule = css(each.rule)
  }
  return ({ type, data }) => {
    if (type === META) base = data.href
    if (type === FULL) walk(data.node!)
    if (type !== CHANGE) return
    if (data.source === Source.mutation) {
      for (const { parentId, node } of data.adds ?? []) walk(node, tagOf(parentId))
      for (const { id, attributes } of data.attributes ?? []) attributesOf(tagOf(id) ?? '', attributes)
      for (const text of data.texts ?? []) if (text.value && parentOf(text.id) === 'style') text.value = css(text.value)
    } else if (data.source === Source.rules) {
      rules(data.adds as unknown as Array<{ rule: string }>)
      if (data.replace !== undefined) data.replace = css(data.replace)
      if (data.replaceSync !== undefined) data.replaceSync = css(data.replaceSync)
    } else if (data.source === Source.declaration && data.set?.value) data.set.value = css(data.set.value)
    else if (data.source === Source.adopted) for (const { rules: list } of data.styles ?? []) rules(list)
    else if (data.source === Source.font && data.buffer !== true && data.fontSource !== undefined) data.fontSource = css(data.fontSource)
  }
}
