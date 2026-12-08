import type { InlineCode, Link, Parent, Root, Text } from 'mdast'

// Slash-delimited paths and the query or fragment of an address can contain a whole task number too.
const taskNumber = /(?<![\p{L}\p{M}\p{N}_/\\?#@=&-]|\w\.)([A-Z][A-Z0-9_]*)-\d+(?![\p{L}\p{M}\p{N}_/\\@-]|\.\w)/gu
const wholeNumber = /^([A-Z][A-Z0-9_]*)-\d+$/

/** The property a link this plugin made carries into hast: an author's own link to the same key has none. */
export const TASK_REF = 'dataTaskRef'

const refLink = (id: string, child: Text | InlineCode): Link => ({ type: 'link', url: id, data: { hProperties: { [TASK_REF]: id } }, children: [child] })

export function taskRefParts(text: string, prefixes: ReadonlySet<string>): (Text | Link)[] {
  const parts: (Text | Link)[] = []
  let start = 0
  for (const match of text.matchAll(taskNumber)) {
    if (!prefixes.has(match[1]!)) continue
    const id = match[0]
    if (match.index > start) parts.push({ type: 'text', value: text.slice(start, match.index) })
    parts.push(refLink(id, { type: 'text', value: id }))
    start = match.index + id.length
  }
  if (start < text.length) parts.push({ type: 'text', value: text.slice(start) })
  return parts
}

/** `code` — an inline code that is a whole key (`` `ABC-12` ``) becomes a reference too, keeping its code look. */
export function remarkTaskRefs(prefixes: ReadonlySet<string>, options: { code?: boolean } = {}) {
  function visit(parent: Parent) {
    // Inline HTML tags are siblings of the Markdown between them until rehype-raw runs.
    let protectedDepth = 0
    parent.children = parent.children.flatMap((child) => {
      if (child.type === 'html') {
        if (/^<\/(a|code|pre)\s*>/i.test(child.value)) protectedDepth = Math.max(0, protectedDepth - 1)
        else if (/^<(a|code|pre)(?:\s[^<]*)?>$/i.test(child.value)) protectedDepth++
      } else if (!protectedDepth && child.type !== 'link' && child.type !== 'linkReference') {
        if (child.type === 'text') return taskRefParts(child.value, prefixes)
        if (child.type === 'inlineCode' && options.code === true) {
          const whole = wholeNumber.exec(child.value)
          if (whole !== null && prefixes.has(whole[1]!)) return [refLink(child.value, child)]
        }
        if ('children' in child) visit(child)
      }
      return [child]
    })
  }
  return (tree: Root) => visit(tree)
}
