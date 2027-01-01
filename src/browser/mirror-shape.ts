/**
 * The mirror of a live tab (BTN-2369, `docs/browser/mirror.md`): the page's markup and its changes in the stead of
 * pictures, on every leg the same. The page's client reads it too, so nothing of Node here.
 */
import type { Box } from './place.js'

/**
 * What the viewers of a tab want of it: `full` — the mirror whole once more, for one who joins or fell behind; `dark` —
 * the theme of the page they look on, the one of who came or switched last (BTN-2441), none — the tab keeps its own;
 * `video` — the picture is wanted as video (BTN-2480), of `density` pixels to one of the page, `alone` — nobody needs
 * pictures beside it. A tab that has no video goes by `picture` alone. `sound` — somebody has the tab's sound on
 * (BTN-2481), whatever they see it by.
 */
export interface Cast {
  picture: boolean
  mirror: boolean
  full?: boolean
  dark?: boolean
  video?: VideoWish
  sound?: true
}

export interface VideoWish {
  density: number
  alone: boolean
}

export const PICTURE: Cast = { picture: true, mirror: false }

/** A part of the page the markup does not hold: a canvas, a video, a frame of another site. `box` is what is seen of it. */
export interface PicturedBox {
  /** The element's id in the mirror. */
  id: number
  box: Box
  /** Where `box` starts inside the element. */
  dx: number
  dy: number
  /** The text fields in a frame of another site, for a phone's keyboard (BTN-2819). */
  fields?: FramedField[]
}

/** A text field, or its label, inside a frame of another site: `box` is in the frame's own view. */
export interface FramedField {
  box: Box
  /** The keyboard the field asks for (`inputmode`); empty — the usual one. */
  mode: string
}

export interface MirrorHead {
  /** The document it is of: another one starts from its `full` batch. */
  doc: string
  /** The whole document, alone in its batch; a viewer that already follows the document skips it. */
  full: boolean
  /** The page's visible part, its CSS pixels. */
  width: number
  height: number
  /** The page sees a dark system: the person's own browser may be of the other scheme. */
  dark: boolean
  /** The machine takes a `check` of the mirror: an older one would take it for a key. */
  checks?: boolean
}

export interface MirrorBatch extends MirrorHead {
  /** The recorder's events, a JSON array, as `deflate` of the zlib format. */
  body: Uint8Array
}

/** A picture, a style sheet or a font of the page, as its browser has it. */
export interface PageAsset {
  type: string
  body: Uint8Array
}

/** The tags of the events Even Keel adds to the recorder's own. */
export const CARET = 'even-keel.caret'
export const FOCUS = 'even-keel.focus'
export const POPOVER = 'even-keel.popover'
export const ROOM = 'even-keel.room'
export const DEFINED = 'even-keel.defined'
export const FILLED = 'even-keel.filled'
export const FULLSCREEN = 'even-keel.fullscreen'
export const STATE = 'even-keel.state'

/** On what the mirror shows as on the full screen: it is not there, so the page's `:fullscreen` rules read this. */
export const FILLS_SCREEN = 'data-even-keel-fullscreen'

/** A selector's only: a value of this word ends in `;` or `}` before any `{`. */
const FULLSCREEN_SELECTOR = /(?<!display-mode):(?:-webkit-full-screen|fullscreen)(?![\w-])(?=[^;}]*\{)/gi

/** Every element the page holds on the full screen, the outer first: a frame and what is in it. */
export interface Fullscreen {
  ids: number[]
}

/** The mirror's link keeps its \`href\` as written, for the rules that read it; the whole address is here. */
export const ADDRESS = 'data-even-keel-href'

/** A popover opened or closed: its markup is the same either way. */
export interface Popover {
  id: number
  open: boolean
}

/** What a script's finished animation holds an element at, computed, keyed as keyframes are; none — it holds it no more. */
export interface Filled {
  id: number
  pseudo: string
  values: Record<string, string>
}

/** Everything a script alone has set on an element or a document; a field left out is as the markup has it. */
export interface ScriptState {
  id: number
  /** Its style sheet is disabled. */
  off?: true
  /** Those of the adopted sheets of its root that are disabled, by their place in the list. */
  adoptedOff?: number[]
  /** A half-ticked checkbox. */
  half?: true
  /** The custom states of a component that the page's styles ask for. */
  states?: string[]
  /** What the document's scripts registered with \`CSS.registerProperty\`. */
  properties?: Array<{ name: string; syntax?: string; inherits: boolean; initialValue?: string }>
}

/** What an element keeps free for its scroll bars, CSS pixels: the page's browser draws none, and the person's may keep another room or none. */
export interface Room {
  id: number
  left: number
  right: number
  /** The element's whole width, where the person's browser would come to another one by itself. */
  width?: number
}

/** Where the caret of a text field stands. */
export interface Caret {
  id: number
  start: number
  end: number
}

/** Where the mirror asks for the page's pictures, styles and fonts. */
export const TAB_ASSET = '/api/tab/asset'

/** The mirror frame's script, built beside the page's own files (`web/mirror-frame.plugin.ts`). */
export const FRAME_SCRIPT = '/mirror-frame.js'

/** The types an asset is given out as: it is answered from the address of Even Keel, so never a page or a script. */
export const isAssetType = (type: string): boolean => /^(image\/[\w.+-]+|font\/[\w.+-]+|text\/css|application\/(x-)?font-[\w.+-]+|application\/vnd\.ms-fontobject)$/.test(type)

const LINK = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)|@import\s+(?:"([^"]+)"|'([^']+)')/gi

/** What a page's browser answers of itself: a mouse that hovers, no wish for less motion. The person's own may be a phone. */
const DEVICE = /\(\s*(?:any-)?(hover|pointer|prefers-reduced-motion)\s*(?::\s*([\w-]+)\s*)?\)/gi
const HAS: Record<string, string> = { hover: 'hover', pointer: 'fine', 'prefers-reduced-motion': 'no-preference' }
const YES = '(min-width:0px)'
const NO = '(max-width:0px)'

/**
 * The page's style for the mirror: its links lead to `assetOf`, a relative one read from `base`, and the scheme and the
 * device it asks for are those of its own browser, whatever the person's.
 */
export function mirrorCss(css: string, { base, dark, assetOf }: { base?: string; dark: boolean; assetOf: (url: string) => string }): string {
  const scheme = dark ? 'dark' : 'light'
  return css
    .replace(FULLSCREEN_SELECTOR, `[${FILLS_SCREEN}]`)
    .replace(LINK, (whole: string, a?: string, b?: string, c?: string, d?: string, e?: string) => {
      const link = a ?? b ?? c ?? d ?? e ?? ''
      const to = absolute(link, base)
      if (to === undefined) return whole
      return `${/^@import/i.test(whole) ? '@import ' : ''}url("${assetOf(to)}")`
    })
    .replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_, asked: string) => (asked.toLowerCase() === scheme ? YES : NO))
    .replace(DEVICE, (_, what: string, asked?: string) => {
      const has = HAS[what.toLowerCase()]
      return asked === undefined ? (has === 'no-preference' ? NO : YES) : asked.toLowerCase() === has ? YES : NO
    })
    .replace(/(color-scheme\s*:\s*)((?:only\s+)?(?:light\s+dark|dark\s+light))/gi, `$1${scheme}`)
}

/** `undefined` — it is no address the machine would be asked for: one of the page itself, or its own data. */
export function absolute(link: string, base?: string): string | undefined {
  if (link === '' || link.startsWith('#') || /^data:/i.test(link)) return undefined
  try {
    const { protocol, href } = new URL(link, base)
    return protocol === 'http:' || protocol === 'https:' || protocol === 'blob:' || protocol === 'file:' ? href : undefined
  } catch {
    return undefined
  }
}
