import { mergeAttributes, Node, type JSONContent } from '@tiptap/core'
import type { MarkdownToken } from '@tiptap/core'
import { decodeHtmlEntities } from '@tiptap/core'
import { pictureSize, rememberPicture } from './pictureSizes.js'

/** The picture's node: `source` is its Markdown as typed, which is what goes back into the text. */
export interface PictureAttrs {
  source: string
  src: string
  alt: string
}

/** The words of an alternative text: Markdown inside it is read and only its letters stay (CommonMark, 6.4). */
const words = (tokens: MarkdownToken[]): string =>
  tokens
    .map((token) => {
      if (token.tokens !== undefined && token.tokens.length > 0) return words(token.tokens)
      return token.type === 'text' ? decodeHtmlEntities(token.text ?? '') : (token.text ?? '')
    })
    .join('')

/** `![alt][name]` as an inline picture: the editor keeps no definitions. */
const inlined = (token: MarkdownToken): string => {
  const text = (token.raw ?? '').replace(/^!\[/, '').replace(/\](\[[^\]]*\])?$/, '')
  const title = token.title ? ` "${String(token.title).replace(/["\\]/g, '\\$&')}"` : ''
  return `![${text}](<${token.href ?? ''}>${title})`
}

const sourceOf = (token: MarkdownToken): string => (token.raw?.endsWith(')') ? token.raw : inlined(token))

/** An attachment of a task: the only address the page loads a picture from, as in the card's view. */
export const isTaskFile = (src: string): boolean => /^\/api\/tasks\/[\w-]+\/files\/[\w-]+$/.test(src)

const SVG = 'http://www.w3.org/2000/svg'

function pictureIcon(): SVGElement {
  const icon = document.createElementNS(SVG, 'svg')
  for (const [name, value] of Object.entries({ width: '16', height: '16', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) {
    icon.setAttribute(name, value)
  }
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', 'M3.5 2.5h9a1 1 0 011 1v9a1 1 0 01-1 1h-9a1 1 0 01-1-1v-9a1 1 0 011-1zM3 11.5l3-3 2.5 2.5 1.5-1.5 3 3M10.25 5.75h.01')
  icon.append(path)
  return icon
}

/**
 * What stands in the text for a picture: the picture itself and its name. The style sheet shows the picture alone, and
 * on a phone its thumbnail beside the name; the name alone is for a file still uploading, one that did not load, and
 * an address the page does not load.
 */
function drawPicture(dom: HTMLElement, { src, alt }: PictureAttrs, nameless: string): void {
  const name = document.createElement('span')
  name.className = 'description__picture-name'
  const label = document.createElement('span')
  label.textContent = alt.trim() === '' ? nameless : alt
  name.append(pictureIcon(), label)
  dom.replaceChildren(name)
  dom.classList.toggle('description__picture--named', !isTaskFile(src))
  if (!isTaskFile(src)) return

  const image = document.createElement('img')
  const measure = (width: number, height: number) => {
    image.width = width
    image.height = height
    image.style.setProperty('--natural-width', `${width}px`)
    image.style.setProperty('--ratio', String(width / height))
  }
  const known = pictureSize(src)
  if (known !== undefined) measure(known.width, known.height)
  image.className = 'markdown__picture markdown__picture--loading'
  image.alt = alt
  image.loading = 'lazy'
  // The node is dragged, not the file: a browser's own drag of a picture carries a file, and the editor would take it.
  image.draggable = false
  image.onload = () => {
    image.classList.remove('markdown__picture--loading')
    rememberPicture(src, image)
    const size = pictureSize(src)
    if (size !== undefined) measure(size.width, size.height)
  }
  image.onerror = () => {
    image.remove()
    dom.classList.add('description__picture--named')
  }
  image.src = src
  dom.prepend(image)
}

/**
 * A picture in the visual editor (BTN-2254), inside a line as Markdown has it. Clipboard HTML makes one only when the
 * editor itself wrote it (`data-source`): a picture of a web page has no file here, so it drops out as before.
 */
export const DescriptionPicture = Node.create<{ nameless: string }>({
  name: 'picture',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  addOptions: () => ({ nameless: '' }),
  addAttributes: () => ({
    source: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('data-source'), renderHTML: ({ source }) => ({ 'data-source': source as string }) },
    src: { default: '' },
    alt: { default: '' },
  }),
  parseHTML: () => [{ tag: 'img[data-source]' }],
  renderHTML: ({ HTMLAttributes }) => ['img', mergeAttributes(HTMLAttributes)],
  renderText: ({ node }) => node.attrs.source as string,
  markdownTokenName: 'image',
  parseMarkdown: (token, helpers) => helpers.createNode('picture', { source: sourceOf(token), src: token.href ?? '', alt: words(token.tokens ?? []) }),
  renderMarkdown: (node: JSONContent) => (node.attrs as PictureAttrs).source,
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span')
      dom.className = 'description__picture'
      let shown = node.attrs as PictureAttrs
      drawPicture(dom, shown, this.options.nameless)
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false
          const attrs = next.attrs as PictureAttrs
          if (attrs.src !== shown.src || attrs.alt !== shown.alt) drawPicture(dom, attrs, this.options.nameless)
          shown = attrs
          return true
        },
      }
    }
  },
})
