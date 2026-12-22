import { useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { ChatFeed } from './chatFeed.js'
import type { CommandTextHandle } from './CommandText.js'
import { placeOf } from './quotePlace.js'
import { newBlockId, type ReplyBlock } from './replyBlocks.js'
import type { Selected } from './SelectionReply.js'
import { textRects, windowSpot } from './selectionSpot.js'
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

/**
 * The reply blocks over the field and the window one is written in (BTN-2218). Whatever closes the window keeps what was
 * typed; only the bin and the block's own ✕ drop it, and a new reply left with no words. The text goes to the draft as
 * the window closes, not at each letter, and only when it changed: a block that was sent meanwhile does not come back.
 */
export function useReplies(given: Replies | undefined, box: RefObject<HTMLElement | null>, command: RefObject<CommandTextHandle | null>) {
  const { blocks, onKeep, onDrop, handle } = given ?? NONE
  const feed = useContext(ChatFeed)
  const [writing, setWriting] = useState<Writing | null>(null)
  const [pointed, setPointed] = useState<string | null>(null)
  /** The same as `writing`, read by what runs between two renders. */
  const now = useRef<Writing | null>(null)
  const set = (next: Writing | null) => {
    now.current = next
    setWriting(next)
  }
  const blocksRef = useRef(blocks)
  blocksRef.current = blocks

  const active = writing?.block ?? blocks.find((each) => each.id === pointed) ?? null
  const { rangeOf, put } = useQuotes(box, blocks, active)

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
    save(asked)
    set(null)
  }

  useLayoutEffect(() => {
    // Another draft came under the open window: what it held went to its own.
    if (now.current !== null && now.current.keep !== onKeep) set(null)
    return () => save()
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
      const block: ReplyBlock = { id: newBlockId(), kind: 'text', quote: text, reply: '', ...(place && { place }) }
      put(block.id, range)
      set({ block, reply: '', saved: null, keep: onKeep })
    },
  }))

  const blockButton = (id: string) => box.current?.querySelector<HTMLElement>(`[data-reply="${CSS.escape(id)}"]`)

  return {
    blocks,
    writing,
    /** Why the window stands where it does: the quote's lines, the feed's visible part, the message box. */
    spot: (size: { width: number; height: number }) => {
      const range = now.current === null ? null : rangeOf(now.current.block)
      const field = box.current?.getBoundingClientRect() ?? new DOMRect()
      return windowSpot(range === null ? [] : textRects(range), size, feed?.list.current?.getBoundingClientRect() ?? field, field)
    },
    /** No render: the window's field holds its own text. */
    type: (reply: string) => {
      if (now.current !== null) now.current.reply = reply
    },
    point: setPointed,
    close,
    /** The block's press: its reply opens at the quote's place in the feed, or closes when it is the open one. */
    press: (block: ReplyBlock) => {
      const open = now.current?.block.id
      close()
      if (open === block.id) {
        if (document.activeElement !== blockButton(block.id)) command.current?.focus()
        return
      }
      const range = rangeOf(block, true)
      set({ block, reply: block.reply, saved: block.reply, keep: onKeep })
      if (range !== null && textRects(range).length > 0) feed?.reveal(() => range.getBoundingClientRect())
    },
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
