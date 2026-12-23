import type { Editor } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { toDoc } from './descriptionDoc.js'

/** Where the uploads of the visual editor stand: `mark` is the Markdown a file has while it uploads (`uploadMark`). */
export interface VisualFiles {
  /** The mark at the caret, which goes on after it. */
  place: (mark: string) => void
  /** The mark becomes `final`, or goes away with an empty one. */
  settle: (mark: string, final: string) => void
  /** Finishes the marks an undo or a paste brought back after their uploads had ended. */
  recall: () => void
}

/** The nodes `markdown` holds in its one line. */
const lineOf = (editor: Editor, markdown: string): Node[] =>
  (toDoc(markdown).content?.[0]?.content ?? []).map((node) => editor.schema.nodeFromJSON(node))

const sizeOf = (line: Node[]): number => line.reduce((size, node) => size + node.nodeSize, 0)

/**
 * Inside a line and in an empty one the mark joins the line; at a line's end, after a heading and after code it is a
 * paragraph of its own. What is selected stays, unlike in the Markdown field: a picture never replaces a text.
 */
function placed({ state, schema }: Editor, mark: Node[]): Transaction {
  const { tr } = state
  const selected = state.selection.$to
  const table = Array.from({ length: selected.depth + 1 }, (_, depth) => selected.node(depth).type.name).includes('table')
  // Picked cells, and the empty field nobody has tapped, whose caret stands outside its one paragraph.
  const near = TextSelection.near(selected, -1).$to
  const at = !selected.parent.isTextblock && (table || near.parent.content.size === 0) ? near : selected
  const { parent } = at
  const index = at.index()
  const inside = parent.type.name === 'paragraph' && (table || parent.content.size === 0 || at.parentOffset < parent.content.size)
  if (inside) {
    tr.insert(at.pos, mark)
    return tr.setSelection(TextSelection.create(tr.doc, at.pos + sizeOf(mark)))
  }
  const line = schema.nodes.paragraph!.create(null, mark)
  const pos = parent.isTextblock || !parent.canReplaceWith(index, index, line.type) ? at.after() : at.pos
  tr.insert(pos, line)
  return tr.setSelection(TextSelection.create(tr.doc, pos + line.nodeSize - 1))
}

/** A refused upload takes the line made for it along; the first line of its block stays, as a list item needs one. */
function removed(tr: Transaction, pos: number): void {
  const at = tr.doc.resolve(pos)
  const alone = at.parent.childCount === 1 && at.index(-1) > 0
  const [from, to] = alone ? [at.before(), at.after()] : [pos, pos + 1]
  const caret = tr.selection.from >= from && tr.selection.to <= to
  tr.delete(from, to)
  if (caret) tr.setSelection(TextSelection.near(tr.doc.resolve(from), -1))
}

export function visualFiles(editor: Editor): VisualFiles {
  const finals = new Map<string, string>()

  const finish = (marks: Map<string, string>) => {
    const found: { pos: number; final: string }[] = []
    editor.state.doc.descendants((node, pos) => {
      const final = node.type.name === 'picture' ? marks.get(node.attrs.source as string) : undefined
      if (final !== undefined) found.push({ pos, final })
    })
    if (found.length === 0) return
    // Out of the history: undoing takes the file out, not back to a mark nothing will finish.
    const tr = editor.state.tr.setMeta('addToHistory', false)
    // A step drops what the person switched on for the next letter, such as bold.
    let typing = editor.state.storedMarks
    for (const { pos, final } of found.reverse()) {
      const line = lineOf(editor, final)
      if (line.length === 0) removed(tr, pos)
      else if (line.length === 1 && line[0]!.type.name === 'picture') {
        for (const [name, value] of Object.entries(line[0]!.attrs)) tr.setNodeAttribute(pos, name, value)
      } else {
        tr.replaceWith(pos, pos + 1, line)
        // What is typed right after a link would join it.
        if (tr.selection.empty && tr.selection.from === pos + sizeOf(line)) typing = []
      }
    }
    editor.view.dispatch(tr.setStoredMarks(typing))
  }

  return {
    place: (mark) => editor.view.dispatch(placed(editor, lineOf(editor, mark)).scrollIntoView()),
    settle: (mark, final) => {
      finals.set(mark, final)
      finish(new Map([[mark, final]]))
    },
    recall: () => {
      if (finals.size > 0) finish(finals)
    },
  }
}
