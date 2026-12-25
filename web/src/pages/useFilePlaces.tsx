import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefCallback } from 'react'
import { flushSync } from 'react-dom'
import { linesOf } from '../../../src/sessions/quote-note.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { ChatPlacesLink, usePlacesField, type MarkSpot } from './chatPlaces.js'
import type { ChatTab } from './chatTabs.js'
import type { FileKind, FileLook } from './feedFiles.js'
import { findInFile, selectedInFile } from './fileQuote.js'
import { newBlockId, type FileBlock } from './replyBlocks.js'
import { SelectionReply, type Selected } from './SelectionReply.js'
import { textRects } from './selectionSpot.js'
import type { FileRead } from './useFileStart.js'

const ALL = 'file-quote'
const ACTIVE = 'file-quote-active'
/** Where a text scrolled to stands in the view, as a part of its height: the window of the reply has room over it. */
const SHOWN_AT = 0.4

const GONE: MarkSpot = { box: null, seen: false }
const AWAY: MarkSpot = { box: null, seen: false, away: true }

interface Options {
  tab: ChatTab
  /** The file the tab shows; `null` — none now: the page went from it. */
  file: { ref: string; name: string; kind: FileKind } | null
  read: FileRead
  look: FileLook
  onLook: (look: FileLook) => void
}

interface FilePlaces {
  /** The element that scrolls the text, which comes only after the loader. */
  box: RefCallback<HTMLElement>
  /** The menu at a selection, to be drawn beside it. */
  menu: ReactNode
}

/**
 * The text of the tab's file that a person selects and replies to (BTN-2385): the menu, the marks of the quotes and the
 * file's part of `ChatPlaces`, as `useLivePlaces` is for a page.
 */
export function useFilePlaces({ tab, file, read, look, onLook }: Options): FilePlaces {
  const places = useContext(ChatPlacesLink)
  const field = usePlacesField()
  const coarse = useCoarsePointer()
  const root = useRef<HTMLElement>(null)
  const [box, setBox] = useState<HTMLElement | null>(null)
  const attach = useCallback((node: HTMLElement | null) => {
    root.current = node
    setBox(node)
  }, [])
  const text = read.is === 'read' ? read.start.text : null
  /** Each quote's place in the text on view; `null` — looked for and not there. */
  const known = useRef(new Map<string, Range | null>())
  /** Asked to be shown in the look that is not on view yet. */
  const going = useRef<FileBlock | null>(null)

  const rangeOf = (block: FileBlock): Range | null => {
    if (box === null || block.on.look !== look) return null
    const last = known.current.get(block.id)
    if (last === null || last?.startContainer.isConnected) return last
    const found = findInFile(block.quote, block.on.start, box)
    known.current.set(block.id, found)
    return found
  }
  const scrollTo = (block: FileBlock) => {
    const range = rangeOf(block)
    const first = range === null ? undefined : textRects(range)[0]
    if (first === undefined || box === null) return
    const view = box.getBoundingClientRect()
    if (first.top < view.top || first.bottom > view.bottom) box.scrollTop += first.top - view.top - view.height * SHOWN_AT
    if (first.left < view.left || first.left > view.right) box.scrollLeft += first.left - view.left - view.width * SHOWN_AT
  }

  const latest = {
    over: () => file === null,
    where: (block: FileBlock): MarkSpot | undefined => {
      if (read.is === 'gone' || text === '') return GONE
      if (block.on.look !== look || read.is === 'error') return AWAY
      if (box === null) return undefined
      const range = rangeOf(block)
      const rects = range === null ? [] : textRects(range)
      const [first, last] = [rects[0], rects.at(-1)]
      if (range === null || first === undefined || last === undefined) return GONE
      const view = box.getBoundingClientRect()
      return { box: range.getBoundingClientRect(), rects, seen: last.bottom > view.top && first.top < view.bottom && first.left < view.right && first.right > view.left }
    },
    view: () => box?.getBoundingClientRect() ?? new DOMRect(),
    show: (block: FileBlock) => {
      if (block.on.look !== look) {
        going.current = block
        onLook(block.on.look)
        return
      }
      scrollTo(block)
      places?.moved()
    },
  }
  const now = useRef(latest)
  now.current = latest

  useLayoutEffect(() => {
    known.current.clear()
    const asked = going.current
    if (box === null || asked === null || asked.on.look !== look) return
    going.current = null
    scrollTo(asked)
  }, [box, text, look])

  // A page of the browser keeps its place while it is away from its file: a block then opens over the field.
  const ref = file?.ref ?? tab.file?.ref
  useLayoutEffect(() => {
    if (ref === undefined) return
    return places?.setFile({
      ref,
      over: () => now.current.over(),
      where: (block) => now.current.where(block),
      view: () => now.current.view(),
      show: (block) => now.current.show(block),
    })
  }, [places, ref])
  useLayoutEffect(() => places?.moved(), [places, box, text, read.is, look, file === null])
  useEffect(() => {
    if (box === null) return
    const sizes = new ResizeObserver(() => places?.moved())
    sizes.observe(box)
    return () => sizes.disconnect()
  }, [places, box])

  const quotes = coarse ? undefined : field?.quotes
  const active = field?.active ?? null
  useLayoutEffect(() => {
    if (!('highlights' in CSS)) return
    const own = (quotes ?? []).filter((each) => each.on.ref === ref)
    const marks = [
      { name: ALL, blocks: own.filter((each) => each.id !== active) },
      { name: ACTIVE, blocks: own.filter((each) => each.id === active) },
    ].flatMap(({ name, blocks }) => {
      const ranges = blocks.flatMap((each) => rangeOf(each) ?? [])
      return ranges.length === 0 ? [] : [{ name, mark: new Highlight(...ranges) }]
    })
    for (const { name, mark } of marks) CSS.highlights.set(name, mark)
    return () => {
      for (const { name, mark } of marks) if (CSS.highlights.get(name) === mark) CSS.highlights.delete(name)
    }
  }, [quotes, active, ref, box, text, look])

  const reply = ({ text: words, range }: Selected) => {
    if (file === null || box === null || places === null) return
    const found = selectedInFile(range, words, box, look, file.kind === 'markdown')
    if (found === null) return
    const { quote, ...lines } = found
    if (coarse) {
      // The chat under the panel takes no focus until the panel is gone.
      flushSync(() => places.uncover())
      places.field?.quote(quote, t.session.chat.selection.file.over(file.name, linesOf(lines)))
      return
    }
    const path = tab.path ?? tab.file?.path ?? file.name
    places.field?.start({ id: newBlockId(), kind: 'file', quote, reply: '', tab, on: { ref: file.ref, path, look, ...lines } })
  }

  return { box: attach, menu: box !== null && <SelectionReply root={root} target={() => (field === null ? undefined : reply)} /> }
}
