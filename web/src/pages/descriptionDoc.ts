import { getSchema, type AnyExtension, type JSONContent } from '@tiptap/core'
import Code from '@tiptap/extension-code'
import CodeBlock from '@tiptap/extension-code-block'
import { OrderedList, TaskItem, TaskList } from '@tiptap/extension-list'
import Paragraph from '@tiptap/extension-paragraph'
import { renderTableToMarkdown, Table, TableKit } from '@tiptap/extension-table'
import { MarkdownManager } from '@tiptap/markdown'
import { DOMParser as SchemaParser } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { DescriptionPicture } from './descriptionPicture.js'
import { lossIn, readingOf, type PreviewLoss } from './descriptionLoss.js'

/** A fence one backtick longer than any run inside the code, so a block holding ``` survives (CommonMark, 4.5). */
export function fenceFor(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((run) => run[0].length))
  return '`'.repeat(Math.max(3, longest + 1))
}

/**
 * A table as `| a | b |`, not padded to its widest cell: an agent reads the description, and padding a long column costs
 * it hundreds of spaces a row. The rows come from `renderTableToMarkdown`, which escapes a pipe inside a cell.
 */
export function compactTable(markdown: string): string {
  // The empty line after the table stays: without it a list item that follows reads as one more row.
  return markdown
    .replace(/^\n+/, '')
    .split('\n')
    .map((line) => {
      if (!line.startsWith('| ') || !line.endsWith(' |')) return line
      const cells = line
        .slice(2, -2)
        .split(' | ')
        .map((cell) => cell.trim().replace(/^(:?)-{3,}(:?)$/, '$1---$2'))
      return `| ${cells.join(' | ')} |`
    })
    .join('\n')
}

/** The stock paragraph gives a picture alone in it as a block of its own; here a picture always stands in a line. */
const LineParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    if (token.tokens?.length === 1 && token.tokens[0]!.type === 'image') return helpers.createNode('paragraph', undefined, helpers.parseInline(token.tokens))
    return this.parent!(token, helpers)
  },
})

/** Read by marked's rule and, as a bullet list, item by item: the stock parser takes a tight item's text as letters, `**` and all. */
const CommonOrderedList = OrderedList.extend({
  markdownTokenizer: { name: 'orderedList', level: 'block', start: () => -1, tokenize: () => undefined },
  parseMarkdown: (token, helpers) => {
    if (token.type !== 'list' || !token.ordered) return []
    const start = Number(token.start ?? 1)
    return helpers.createNode('orderedList', start === 1 ? undefined : { start }, helpers.parseChildren(token.items ?? []))
  },
})

/**
 * What the visual editor holds. Inline code may sit inside bold or a link (`**see `x`**`), which the stock mark excludes;
 * underline has no Markdown and is left out. An ordered list is read by marked's own CommonMark list rule, as a bullet list
 * is: the stock tokenizer cuts a continuation line's indent short of the marker's `.`, so every block of an item after its
 * second gained a space on each save, and code inside an item was lost. `nameless` names a picture without a text.
 */
export function descriptionExtensions(extra: AnyExtension[] = [], nameless = ''): AnyExtension[] {
  return [
    StarterKit.configure({ code: false, codeBlock: false, underline: false, orderedList: false, paragraph: false, link: { openOnClick: false, autolink: true, linkOnPaste: true } }),
    LineParagraph,
    CommonOrderedList,
    Code.extend({ excludes: '' }),
    CodeBlock.extend({
      renderMarkdown: (node: JSONContent, helpers: { renderChildren: (content: JSONContent[]) => string }) => {
        const body = node.content === undefined ? '' : helpers.renderChildren(node.content)
        const fence = fenceFor(body)
        return `${fence}${(node.attrs?.language as string | null | undefined) ?? ''}\n${body}\n${fence}`
      },
    }),
    TableKit.configure({ table: false }),
    Table.extend({
      renderMarkdown: (node: JSONContent, helpers: Parameters<typeof renderTableToMarkdown>[1]) => compactTable(renderTableToMarkdown(node, helpers)),
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    DescriptionPicture.configure({ nameless }),
    ...extra,
  ]
}

let shared: { manager: MarkdownManager; schema: ReturnType<typeof getSchema> } | null = null

function tools() {
  if (shared === null) {
    const extensions = descriptionExtensions()
    shared = { manager: new MarkdownManager({ extensions }), schema: getSchema(extensions) }
  }
  return shared
}

/**
 * A continuation line's indent is no part of the paragraph (CommonMark, 4.8), but the parser keeps it in the text, and the
 * editor would show it and write it back changed.
 */
function dropIndents(node: JSONContent): JSONContent {
  if (node.type === 'codeBlock') return node
  if (node.type === 'text' && node.text !== undefined && !node.marks?.some((mark) => mark.type === 'code')) {
    return { ...node, text: node.text.replace(/\n[ \t]+/g, '\n') }
  }
  return node.content === undefined ? node : { ...node, content: node.content.map(dropIndents) }
}

/** Marks over a picture have no place in the text: the serializer would close them after the space before it, broken. */
function plainPictures(node: JSONContent): JSONContent {
  if (node.type === 'picture') return { type: node.type, attrs: node.attrs }
  return node.content === undefined ? node : { ...node, content: node.content.map(plainPictures) }
}

/** The editor's document for a Markdown text. */
export function toDoc(markdown: string): JSONContent {
  return dropIndents(tools().manager.parse(markdown))
}

/**
 * A table's own trailing line (see `compactTable`) plus the gap between blocks leaves two empty lines after a table at the
 * top; one is dropped, outside fenced code, so a save does not add a line each time.
 */
function dropTableGaps(markdown: string): string {
  const lines = markdown.split('\n')
  const kept: string[] = []
  let fence: string | null = null
  for (const line of lines) {
    const mark = /^(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence === null && mark !== undefined) fence = mark
    else if (fence !== null && mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null
    const gap = fence === null && line === '' && kept.at(-1) === '' && /^\|.*\|$/.test(kept.at(-2) ?? '')
    if (!gap) kept.push(line)
  }
  return kept.join('\n')
}

/** The Markdown for the editor's document. */
export function toMarkdown(doc: JSONContent): string {
  return dropTableGaps(tools().manager.serialize(plainPictures(doc)))
}

/** What the visual editor writes: without the empty lines at the end its trailing paragraph leaves after a table or code. */
export function editorMarkdown(doc: JSONContent): string {
  return toMarkdown(doc).replace(/\n+$/, '')
}

/** The Markdown the visual editor would write back for this text, through the editor's own schema. Throws on what it refuses. */
export function roundTrip(markdown: string): string {
  const node = tools().schema.nodeFromJSON(toDoc(markdown))
  node.check()
  return toMarkdown(node.toJSON() as JSONContent)
}

/** Clipboard HTML as Markdown, read through the editor's schema: what it has no node for (a web page's picture, styling) drops out. */
export function htmlToMarkdown(html: string): string {
  const body = new window.DOMParser().parseFromString(html, 'text/html').body
  const node = SchemaParser.fromSchema(tools().schema).parse(body)
  return toMarkdown(dropIndents(node.toJSON() as JSONContent)).trim()
}

/** Why the visual editor cannot take this text without losing a part of it; `null` when it can. */
export function previewLoss(markdown: string): PreviewLoss | null {
  return previewCheck(markdown).loss
}

/** `previewLoss` with the editor's two writes it compared, `back` of the text and `again` of `back`, unless it refused the text. */
export function previewCheck(markdown: string): { loss: PreviewLoss | null; back?: string; again?: string } {
  if (markdown.trim() === '') return { loss: null }
  const before = readingOf(markdown)
  let back: string
  let again: string
  try {
    back = roundTrip(markdown)
    again = roundTrip(back)
  } catch {
    return { loss: lossIn(before) }
  }
  const written = readingOf(back).said
  // What the editor writes must read the same once more, or the next opening would lose what this one kept.
  const kept = written === before.said && readingOf(again).said === written
  return { loss: kept ? null : lossIn(before), back, again }
}

export type { PreviewLoss }
