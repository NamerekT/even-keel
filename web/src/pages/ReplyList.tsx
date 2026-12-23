import { useLayoutEffect, useRef } from 'react'
import { t } from '../i18n/index.js'
import { ChatIcon, CloseIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { isPlace, numbersOf } from './replyBlocks.js'
import type { RepliesState } from './useReplies.js'
import { useFieldGlide } from './useFieldGlide.js'
import './replyBlocks.css'

interface Props {
  replies: RepliesState
  sending: boolean
}

/**
 * The replies gathered for the message, over its files (BTN-2218): each block shows its reply, or the quote alone, and
 * opens it for a change; ✕ drops it. A remark to a place of a page has the number of its mark there. The list scrolls inside past its height, so a low window keeps its feed.
 */
export function ReplyList({ replies, sending }: Props) {
  const { blocks, writing } = replies
  const numbers = numbersOf(blocks)
  const list = useRef<HTMLUListElement>(null)
  useFieldGlide(list, blocks.map((each) => `${each.id} ${each.reply}`).join('\n'))
  const count = useRef(blocks.length)
  useLayoutEffect(() => {
    if (blocks.length > count.current && list.current !== null) list.current.scrollTop = list.current.scrollHeight
    count.current = blocks.length
  }, [blocks.length])
  return (
    <ul
      ref={list}
      className="chat__reply-list"
      aria-label={t.session.chat.selection.list}
      onMouseDown={(event) => {
        // The window being written in keeps the focus: losing it closes the window, and the list would move under the press.
        if (writing !== null) event.preventDefault()
      }}
    >
      {blocks.map((block) => {
        const open = writing?.block.id === block.id
        const words = block.reply === '' ? block.quote : block.reply
        return (
          <li key={block.id} className={`chat__reply${open ? ' chat__reply--open' : ''}`} onMouseEnter={() => replies.point(block.id)} onMouseLeave={() => replies.point(null)}>
            <Tipped
              inline
              acts
              align="start"
              off={writing !== null}
              className="chat__reply-tip"
              tip={
                <>
                  <span className="chat__reply-quote">{block.quote}</span>
                  {block.reply !== '' && <span className="chat__kept">{block.reply}</span>}
                </>
              }
            >
              <button
                type="button"
                className="chat__reply-open"
                data-reply={block.id}
                aria-label={t.session.chat.selection.edit(words)}
                aria-haspopup="dialog"
                aria-expanded={open}
                disabled={sending}
                onFocus={() => replies.point(block.id)}
                onBlur={() => replies.point(null)}
                onClick={() => replies.press(block)}
              >
                {isPlace(block) ? <span className="place-number">{numbers.get(block.id)}</span> : <ChatIcon />}
                <span className="chat__reply-words">{words}</span>
              </button>
            </Tipped>
            <button
              type="button"
              className="icon-button icon-button--dense"
              aria-label={t.session.chat.selection.drop(words)}
              disabled={sending}
              onClick={(event) => replies.drop(block.id, event.detail === 0)}
            >
              <CloseIcon />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
