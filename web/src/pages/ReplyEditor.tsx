import { useContext, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { formatClock } from '../format.js'
import { formatCombo, isMac } from '../hotkeys/combo.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { CheckIcon, SendIcon, TrashIcon } from '../ui/icons.js'
import { fromLayerAbove } from '../ui/layers.js'
import { Tipped } from '../ui/Tipped.js'
import { ChatFeed } from './chatFeed.js'
import { sendsReply } from './chatKeys.js'
import { ChatPlacesLink } from './chatPlaces.js'
import { DictateButton, type DictateHandle } from './DictateButton.js'
import { ChatSource, FileSource } from './QuoteFrom.js'
import { isBeside, isPlace } from './replyBlocks.js'
import { useFieldGlide } from './useFieldGlide.js'
import { useObjectUrl } from './useObjectUrl.js'
import type { RepliesState } from './useReplies.js'
import './replyBlocks.css'

/** A line of the field, px, where the browser tells none. */
const LINE = 22

interface Props {
  /** The chat's project, for its names in dictation. */
  project?: string
  replies: RepliesState
  /** Why the message cannot go now; the reply is kept all the same. */
  reason: string | null
}

/**
 * The window a reply is written in, at its quote in the feed (BTN-2218); over the message box when the feed has no such
 * place. It does not live by the selection, which its field takes away with the focus, and stays while the feed scrolls.
 * It hangs by its edge at the quote and only the other one moves as the text grows (BTN-2277). A remark to a place of a
 * page (BTN-2222) or of a picture (BTN-2388) and a reply to the text of a file (BTN-2385) are written at their place, over
 * the tab beside the chat.
 * A press outside, the focus gone elsewhere and Escape close it with the text kept. Keyed by the block.
 */
export function ReplyEditor({ project, replies, reason }: Props) {
  const { writing, blocks } = replies
  const element = useRef<HTMLDivElement>(null)
  const slot = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const list = useContext(ChatFeed)?.list
  const coarsePointer = useCoarsePointer()
  const repliesRef = useRef(replies)
  repliesRef.current = replies
  const places = useContext(ChatPlacesLink)
  const [lost, setLost] = useState<ReturnType<RepliesState['lost']>>(null)
  const placed = useRef(() => {})

  useLayoutEffect(() => {
    const node = element.current!
    const field = area.current!
    node.showPopover()
    const place = () => {
      setLost(repliesRef.current.lost())
      const look = getComputedStyle(field)
      const padding = (parseFloat(look.paddingTop) || 0) + (parseFloat(look.paddingBottom) || 0)
      // Not from `offsetHeight`: two heights rounded apart differ by a pixel as the field glides, and the side may turn on it.
      const frame = Math.round(node.getBoundingClientRect().height - slot.current!.getBoundingClientRect().height + padding)
      const { left, side, edge, rows } = repliesRef.current.spot({ width: node.offsetWidth, frame, line: parseFloat(look.lineHeight) || LINE })
      node.dataset.side = side
      node.style.left = `${left}px`
      node.style.top = side === 'below' ? `${edge}px` : 'auto'
      node.style.bottom = side === 'above' ? `${document.documentElement.clientHeight - edge}px` : 'auto'
      node.style.setProperty('--reply-rows', String(rows))
    }
    placed.current = place
    place()
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
    let frame = 0
    const moved = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(place)
    }
    document.addEventListener('scroll', moved, true)
    window.addEventListener('resize', moved)
    // Still before the paint of the change it tells of; a frame later the window would be seen in its old place.
    const sizes = new ResizeObserver(place)
    if (list?.current) sizes.observe(list.current)
    const off = places?.subscribe(moved)
    return () => {
      off?.()
      cancelAnimationFrame(frame)
      sizes.disconnect()
      document.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', moved)
      if (node.matches(':popover-open')) node.hidePopover()
    }
  }, [])

  // The picture of a lost place makes the window taller.
  useLayoutEffect(() => placed.current(), [lost])

  const shot = writing !== null && isPlace(writing.block) && lost !== null ? writing.block.shot : undefined
  const shotUrl = useObjectUrl(shot)

  const glide = useFieldGlide(slot)

  /** The field's text as the dictation knows it: the field itself is not drawn from it. */
  const [text, setText] = useState(writing?.reply ?? '')
  const dictation = useRef<DictateHandle>(null)
  // One function for the window's life: another one would be another draft to the dictation.
  const write = useRef((value: string) => {
    if (area.current === null) return
    area.current.value = value
    repliesRef.current.type(value)
    // At once, for the caret the dictation puts back.
    flushSync(() => setText(value))
    glide()
  }).current
  // Words said into this reply before it was closed and opened again.
  useLayoutEffect(() => {
    if (writing === null || area.current!.value === writing.reply) return
    area.current!.value = writing.reply
    setText(writing.reply)
    glide()
  }, [writing])

  /** The window itself, and the blocks and the marks on a page, whose press opens another reply or closes this one by itself. */
  const own = (target: EventTarget | null) =>
    target instanceof Element && (element.current?.contains(target) === true || target.closest('.chat__reply-list, .live-mark') !== null)
  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (!own(event.target) && !fromLayerAbove(element.current, event.target)) repliesRef.current.close()
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [])

  if (writing === null) return null
  const kept = blocks.some((each) => each.id === writing.block.id)
  const words = t.session.chat.selection
  const { block } = writing
  const beside = isBeside(block)
  const moment = block.kind === 'media' ? block.on.at : undefined
  const { window: label, placeholder } = block.kind === 'media' ? words.media : block.kind === 'place' ? words.place : block.kind === 'file' ? { ...words, window: words.file.window } : words
  const from = block.kind === 'text' && block.place?.by !== undefined ? { by: block.place.by, at: block.place.at } : null
  const keys = (label: string, combo: string): ReactNode => (
    <>
      <span>{label}</span>
      <kbd className="tip__keys">{formatCombo(combo, isMac(navigator))}</kbd>
    </>
  )
  const keyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    replies.escape()
  }
  /** The last words of a dictation come into the reply before it goes anywhere. */
  const said = (then: () => void) => {
    if (dictation.current?.finish(then) !== true) then()
  }
  const add = () => said(() => repliesRef.current.add())
  const send = () => said(() => repliesRef.current.send())
  const dialog = (
    <div
      ref={element}
      popover="manual"
      role="dialog"
      aria-label={label}
      className="reply-editor"
      onKeyDown={keyDown}
      onMouseDown={(event) => {
        // The caret stays in the field while a button is pressed: the words of the microphone go there.
        if (document.activeElement === area.current && event.target instanceof Element && event.target.closest('button')) event.preventDefault()
      }}
      onBlur={(event: FocusEvent) => {
        // No new owner of the focus — the browser's window lost it, or a press on plain text, which `pointerdown` tells.
        if (event.relatedTarget !== null && !own(event.relatedTarget) && !fromLayerAbove(element.current, event.relatedTarget)) replies.close()
      }}
    >
      {from !== null && <ChatSource source={from} />}
      {block.kind === 'file' && <FileSource quote={block.on} />}
      <div className="reply-editor__head">
        {replies.writingAt !== null && <span className="place-number">{replies.writingAt}</span>}
        <p className="reply-editor__quote">{block.quote}</p>
        {moment !== undefined && <span className="reply-editor__moment">{formatClock(moment * 1000)}</span>}
      </div>
      {beside && (lost === 'gone' || shot !== undefined) && (
        <div className="reply-editor__lost">
          {shot !== undefined && <img src={shotUrl} alt={words.place.shot} />}
          {lost === 'gone' && <p>{words[block.kind].lost}</p>}
        </div>
      )}
      <div ref={slot} className="reply-editor__field">
        <textarea
          ref={area}
          className="reply-editor__text"
          rows={1}
          // Not `value`: a render of the feed between a letter and its `input` event would write the text without it.
          defaultValue={block.reply}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(event) => {
            replies.type(event.target.value)
            setText(event.target.value)
            glide()
          }}
          onKeyDown={(event) => {
            const all = event.ctrlKey || event.metaKey
            if (!sendsReply(event.nativeEvent, coarsePointer && !all)) return
            event.preventDefault()
            if (all) send()
            else add()
          }}
        />
      </div>
      <div className="reply-editor__actions">
        <span className="reply-editor__dictate">
          <DictateButton
            handle={dictation}
            project={project}
            text={text}
            onText={write}
            sending={false}
            field={() => area.current}
            onLate={(said) => repliesRef.current.late(writing, said)}
          />
        </span>
        {kept && (
          <Tipped inline acts tip={words.remove}>
            <button type="button" className="icon-button" aria-label={words.remove} onClick={() => replies.drop(writing.block.id, true)}>
              <TrashIcon />
            </button>
          </Tipped>
        )}
        <Tipped inline acts tip={keys(kept ? words.save : words.add, 'Enter')}>
          <button type="button" className="icon-button" aria-label={kept ? words.save : words.add} onClick={add}>
            <CheckIcon />
          </button>
        </Tipped>
        <Tipped inline acts={reason === null} tip={reason ?? keys(words.send, 'Mod+Enter')}>
          <button
            type="button"
            className="chat__icon chat__send"
            aria-label={words.send}
            aria-disabled={reason === null ? undefined : true}
            onClick={() => reason === null && send()}
          >
            <SendIcon />
          </button>
        </Tipped>
      </div>
    </div>
  )
  // A chat folded to a bubble would keep the window of a remark hidden inside itself.
  return beside ? createPortal(dialog, replies.root()) : dialog
}
