import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

/** What the visual editor would drop from a description: raw HTML, footnotes, a picture inside a link or styled text, or something else. */
export type PreviewLoss = 'html' | 'footnote' | 'image' | 'other'

interface MdNode {
  type: string
  children?: MdNode[]
  [key: string]: unknown
}

const parser = unified().use(remarkParse).use(remarkGfm)

const KIND: Record<string, PreviewLoss> = {
  html: 'html',
  footnoteReference: 'footnote',
  footnoteDefinition: 'footnote',
}

/** The editor sets no link and no style on a picture. */
const STYLED = new Set(['link', 'strong', 'emphasis', 'delete'])

/**
 * The text's tree as it reads, not as it is typed: positions, list looseness and the choice of markers (`*` or `-`,
 * `_` or `*`) are not kept by the tree; references are resolved to the links they name; neighbouring text is joined.
 */
function meaning(markdown: string): MdNode {
  const tree = parser.parse(markdown) as unknown as MdNode
  const definitions = new Map<string, { url: unknown; title: unknown }>()
  const collect = (node: MdNode) => {
    if (node.type === 'definition') definitions.set(String(node.identifier), { url: node.url, title: node.title ?? null })
    node.children?.forEach(collect)
  }
  collect(tree)
  const clean = (node: MdNode): MdNode | null => {
    if (node.type === 'definition') return null
    const out: MdNode = { type: node.type }
    // Sorted, so the trees compare as JSON whatever order the parser set the keys in.
    for (const [key, value] of Object.entries(node).sort(([a], [b]) => a.localeCompare(b))) {
      if (key === 'position' || key === 'spread' || key === 'children' || key === 'type') continue
      out[key] = value
    }
    if (node.type === 'linkReference') {
      const target = definitions.get(String(node.identifier))
      if (target !== undefined) return clean({ type: 'link', url: target.url, title: target.title, children: node.children })
    }
    if (node.type === 'imageReference') {
      const target = definitions.get(String(node.identifier))
      if (target !== undefined) return clean({ type: 'image', url: target.url, title: target.title, alt: node.alt })
    }
    if ((node.type === 'link' || node.type === 'image') && out.title === undefined) out.title = null
    if (node.children !== undefined) {
      const children: MdNode[] = []
      for (const child of node.children) {
        const kept = clean(child)
        if (kept === null) continue
        const last = children.at(-1)
        if (kept.type === 'text' && last?.type === 'text') last.value = String(last.value) + String(kept.value)
        else children.push(kept)
      }
      out.children = children
    }
    return out
  }
  return clean(tree)!
}

function kindsIn(node: MdNode, found: Set<PreviewLoss>, styled = false): Set<PreviewLoss> {
  const kind = KIND[node.type]
  if (kind !== undefined) found.add(kind)
  if (node.type === 'image' && styled) found.add('image')
  node.children?.forEach((child) => kindsIn(child, found, styled || STYLED.has(node.type)))
  return found
}

/** A text as it reads: its tree, and the tree's JSON two texts are compared by. Parsing is the check's cost, so it is read once. */
export interface Reading {
  tree: MdNode
  said: string
}

export function readingOf(markdown: string): Reading {
  const tree = meaning(markdown)
  return { tree, said: JSON.stringify(tree) }
}

/** The first kind of thing the editor does not hold that the text has, or `other`. */
export function lossIn({ tree }: Reading): PreviewLoss {
  const kinds = kindsIn(tree, new Set())
  for (const kind of ['html', 'footnote', 'image'] as const) if (kinds.has(kind)) return kind
  return 'other'
}
