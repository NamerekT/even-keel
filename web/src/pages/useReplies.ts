import { useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { SCROLL_HASH } from '../../../src/browser/place.js'
import { ChatFeed } from './chatFeed.js'
import { ChatPlacesLink, type FieldMark } from './chatPlaces.js'
import { quoteBlock } from './chatQuote.js'
import type { ChatTab } from './chatTabs.js'
import type { CommandTextHandle } from './CommandText.js'
import { dictated, placeAt } from './dictation.js'
import { canReopen } from './openedFiles.js'
import { placeOf } from './quotePlace.js'
import { isBeside, isPlace, newBlockId, numbersOf, type BesideBlock, type ReplyBlock, type TextBlock } from './replyBlocks.js'
import type { Selected } from './SelectionReply.js'
import { EDGE, textRects, windowSpot } from './selectionSpot.js'
import { useOpenTab } from './useChatPanel.js'
import { useQuotes } from './useQuotes.js'

/** What opens the window of a new reply: "Reply" at a selection of the feed. */
export interface RepliesHandle {
  open: (selected: Selected) => void
}

/** The reply blocks of the draft, as `useChatDraft` gives them. */
export interface Replies {
  blocks: ReplyBlock[]
  onKeep: (block: ReplyBlock) => void
  onDrop: (id: string) => void
  handle?: Ref<RepliesHandle>
}

/** The reply being written: `saved` — its text in the draft, `null` — it was never there; `keep` — that draft's own. */
interface Writing {
  block: ReplyBlock
  reply: string
  saved: string | null
  keep: Replies['onKeep']
}

const NONE: Replies = { blocks: [], onKeep: () => {}, onDrop: () => {} }

/** The tab a block's place is in, to open it again. */
const tabFor = (block: BesideBlock): ChatTab =>
  block.kind === 'file' ? block.tab : block.kind === 'media' ? { kind: 'media', ...block.tab } : { kind: 'page', ref: block.tab.ref, title: block.tab.title, url: block.on.url }

function withSaid(reply: string, said: string): string {
  const { before, words, after } = dictated(placeAt(reply, reply.length, reply.length), said)
  return before + words + after
}

/**
 * The reply blocks over the field and the window one is written in (BTN-2218). Whatever closes the window keeps what was
 * typed; only the bin and the block's own ✕ drop it, and a new reply left with no words. The text goes to the draft as
 * the window closes, not at each letter, and only when it changed: a block that was sent meanwhile does not come back.
 * A remark to a place of a page (BTN-2222) or of a picture (BTN-2388) and a reply to the text of a file (BTN-2385) are
 * blocks like the others: their place is known through `ChatPlaces`.
 */
export function useReplies(given: Replies | undefined, box: RefObject<HTMLElement | null>, command: RefObject<CommandTextHandle | null>, attach: (files: File[]) => void) {
  const { blocks, onKeep, onDrop, handle } = given ?? NONE
  const feed = useContext(ChatFeed)
  const places = useContext(ChatPlacesLink)
  const openTab = useOpenTab()
  const [writing, setWriting] = useState<Writing | null>(null)
  const [pointed, setPointed] = useState<string | null>(null)
  /** The same as `writing`, read by what runs between two renders. */
  const now = useRef<Writing | null>(null)
  /** Where the open window last saw the place it is written at. */
  const seenAt = useRef<DOMRect[] | null>(null)
  const set = (next: Writing | null) => {
    if (next?.block.id !== now.current?.block.id) seenAt.current = null
    now.current = next
    setWriting(next)
  }
  /**
   * The lines of the block's place the window stands at; `null` — there is none. A page on the same address that has lost
   * the place of a remark leaves the window where it was: it would jump under the person who types (BTN-2611).
   */
  const stands = (block: BesideBlock): DOMRect[] | null => {
    const at = places?.whereIs(block)
    if (at === undefined) return null
    if (at.box !== null) return (seenAt.current = at.rects ?? [at.box])
    const same = block.kind === 'place' && at.url?.replace(SCROLL_HASH, '') === block.on.anchor.url
    return same && places?.tabOf(block)?.over() === false ? seenAt.current : null
  }
  const blocksRef = useRef(blocks)
  blocksRef.current = blocks
  /** The draft on view, by its `onKeep`: only its blocks are in `blocksRef`. */
  const draft = useRef<Replies['onKeep'] | null>(null)

  const active = writing?.block ?? blocks.find((each) => each.id === pointed) ?? null
  const quotes = useMemo(() => blocks.filter((each) => each.kind === 'text'), [blocks])
  const { rangeOf, put } = useQuotes(box, quotes, active?.kind === 'text' ? active : null)
  /** The last way to a place: a later one, or a press elsewhere, calls it off. */
  const going = useRef(0)

  /** `asked` — by Enter or a button: a quote with no words under it is kept too. */
  const save = (asked = false) => {
    const last = now.current
    if (last === null) return
    const reply = last.reply.trim()
    const same = last.saved === null ? reply === '' : reply === last.saved
    if (same && !(asked && !blocksRef.current.some((each) => each.id === last.block.id))) return
    last.saved = reply
    last.keep({ ...last.block, reply })
  }
  const close = (asked = false) => {
    going.current += 1
    save(asked)
    set(null)
  }

  useLayoutEffect(() => {
    // Another draft came under the open window: what it held went to its own.
    if (now.current !== null && now.current.keep !== onKeep) set(null)
    draft.current = onKeep
    return () => {
      draft.current = null
      going.current += 1
      save()
    }
  }, [onKeep])
  useEffect(() => {
    const leave = () => save()
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [])

  useImperativeHandle(handle, () => ({
    open: ({ text, range }) => {
      close()
      const list = feed?.list.current ?? null
      const place = list === null ? undefined : placeOf(range, list)
      const block: TextBlock = { id: newBlockId(), kind: 'text', quote: text, reply: '', ...(place && { place }) }
      put(block.id, range)
      set({ block, reply: '', saved: null, keep: onKeep })
    },
  }))

  const blockButton = (id: string) => box.current?.querySelector<HTMLElement>(`[data-reply="${CSS.escape(id)}"]`)
  const openAgain = (block: ReplyBlock) => set({ block, reply: block.reply, saved: block.reply, keep: onKeep })
  const toPlace = async (block: BesideBlock) => {
    const way = going.current
    const tab = tabFor(block)
    // A closed tab of a file from the device took the file with it.
    if (places !== null && places.whereIs(block)?.seen !== true && (places.tabOf(block) !== null || canReopen(tab))) {
      if (places.tabOf(block) === null) openTab(tab)
      await places.arrive(block)
      if (going.current !== way) return
    }
    openAgain(blocksRef.current.find((each) => each.id === block.id) ?? block)
  }
  const press = (block: ReplyBlock) => {
    const open = now.current?.block.id
    close()
    if (open === block.id) {
      if (document.activeElement !== blockButton(block.id)) command.current?.focus()
      return
    }
    if (isBeside(block)) return void toPlace(block)
    const range = rangeOf(block, true)
    openAgain(block)
    const show = (found: Range) => textRects(found).length > 0 && feed?.reveal(() => found.getBoundingClientRect())
    if (range !== null) show(range)
    // The quoted words may stand in a part of the chat not loaded yet (BTN-1920).
    else if (block.kind === 'text' && block.place !== undefined) {
      void feed?.reach?.(block.place.at).then(() => {
        const found = rangeOf(block, true)
        if (found !== null) show(found)
      })
    }
  }

  // The place written about has its number before it is in the draft.
  const all = writing === null || blocks.some((each) => each.id === writing.block.id) ? blocks : [...blocks, writing.block]
  const marks = useMemo(() => {
    const numbers = numbersOf(all)
    return all.filter(isPlace).map((each): FieldMark => {
      const mark = { id: each.id, ref: each.tab.ref, n: numbers.get(each.id)!, words: each.reply === '' ? each.quote : each.reply }
      return each.kind === 'media' ? { ...mark, media: each.on } : { ...mark, anchor: each.on.anchor }
    })
  }, [blocks, writing?.block])
  const files = useMemo(() => all.filter((each) => each.kind === 'file'), [blocks, writing?.block])
  const latest = { press, close, quote: (text: string, over?: string) => command.current?.quote([...(over === undefined ? [] : [over]), quoteBlock(text) ?? ''].join('\n')), attach }
  const latestRef = useRef(latest)
  latestRef.current = latest
  const listed = given !== undefined
  useLayoutEffect(() => {
    if (places === null || !listed) return
    return places.setField({
      marks,
      quotes: files,
      active: active?.id ?? null,
      start: (block) => {
        latestRef.current.close()
        set({ block, reply: '', saved: null, keep: onKeep })
      },
      open: (id) => {
        const block = now.current?.block.id === id ? now.current.block : blocksRef.current.find((each) => each.id === id)
        if (block !== undefined) latestRef.current.press(block)
      },
      point: setPointed,
      quote: (text, over) => latestRef.current.quote(text, over),
      attach: (files) => latestRef.current.attach(files),
    })
  }, [places, listed, marks, files, active?.id, onKeep])

  return {
    blocks,
    writing,
    /** The number of the place written about. */
    writingAt: marks.find((each) => each.id === writing?.block.id)?.n ?? null,
    /** The window the chat is in: a chat folded away takes nothing inside itself. */
    root: () => box.current?.closest('dialog') ?? document.body,
    /** Why the window stands where it does: the quote's lines or the place on the page, the visible part of the feed or of the page, the message box. */
    spot: (size: Parameters<typeof windowSpot>[1]) => {
      const block = now.current?.block
      const field = box.current?.getBoundingClientRect() ?? new DOMRect()
      if (block !== undefined && isBeside(block)) {
        const rects = stands(block)
        const view = (places?.tabOf(block) ?? places?.tab ?? places?.file)?.view() ?? null
        if (rects !== null && view !== null) return windowSpot(rects, size, view, field)
        // A chat folded away has no field on view.
        const hidden = view !== null && box.current?.closest('[inert]') != null
        return windowSpot([], size, field, hidden ? new DOMRect(view.left + EDGE, view.bottom, 0, 0) : field)
      }
      const range = block === undefined ? null : rangeOf(block)
      return windowSpot(range === null ? [] : textRects(range), size, feed?.list.current?.getBoundingClientRect() ?? field, field)
    },
    /** The place written about is not on view now: `gone` — from its page or with its file, `away` — it may still come. */
    lost: (): 'gone' | 'away' | null => {
      const block = now.current?.block
      if (block === undefined || !isBeside(block) || stands(block) !== null) return null
      const at = places?.whereIs(block)
      return block.kind !== 'place' && (at === undefined || at.away === true) ? 'away' : 'gone'
    },
    /** No render: the window's field holds its own text. */
    type: (reply: string) => {
      if (now.current !== null) now.current.reply = reply
    },
    /**
     * What was said into the window of `last` and came after it closed (BTN-2370): it goes to the end of that reply,
     * which may be open again. A reply dropped or sent meanwhile does not come back.
     */
    late: (last: Writing, said: string) => {
      const { id } = last.block
      const open = now.current
      if (open?.block.id === id) return set({ ...open, reply: withSaid(open.reply, said) })
      const kept = blocksRef.current.find((each) => each.id === id)
      if (last.keep === draft.current && last.saved !== null && kept === undefined) return
      last.keep({ ...last.block, reply: withSaid(kept?.reply ?? last.reply, said) })
    },
    point: setPointed,
    close,
    /** The block's press: its reply opens at the quote's place in the feed or on the page, or closes when it is the open one. */
    press,
    /** Drops the block; `keys` — from the keyboard, so the focus goes on to the block in its place, else to the field. */
    drop: (id: string, keys: boolean) => {
      const at = blocks.findIndex((each) => each.id === id)
      const next = blocks[at + 1] ?? blocks[at - 1]
      flushSync(() => {
        if (now.current?.block.id === id) set(null)
        onDrop(id)
        setPointed(null)
      })
      if (!keys) return
      const button = next && blockButton(next.id)
      if (button) button.focus()
      else command.current?.focus()
    },
    /** Escape: back to the block the window was opened from, else to the field. */
    escape: () => {
      const last = now.current
      const button = last?.saved === null ? null : last && blockButton(last.block.id)
      flushSync(() => close())
      if (button) button.focus()
      else command.current?.focus()
    },
    /** Enter and the check mark: the reply is a block, the field has the focus. */
    add: () => {
      flushSync(() => close(true))
      command.current?.focus()
    },
    /** Ctrl+Enter and the arrow: the reply is a block and the whole message goes, as the field's own Enter sends it. */
    send: () => {
      flushSync(() => close(true))
      command.current?.focus()
      box.current?.closest('form')?.requestSubmit()
    },
  }
}

export type RepliesState = ReturnType<typeof useReplies>
