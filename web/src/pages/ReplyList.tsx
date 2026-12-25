import { useLayoutEffect, useRef } from 'react'
import { linesOf, nameOfPath } from '../../../src/sessions/quote-note.js'
import { formatClock } from '../format.js'
import { t } from '../i18n/index.js'
import { ChatIcon, CloseIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { ChatSource, FileSource } from './QuoteFrom.js'
import { isPlace, numbersOf } from './replyBlocks.js'
import type { RepliesState } from './useReplies.js'
import { useFieldGlide } from './useFieldGlide.js'
import { useObjectUrl } from './useObjectUrl.js'
import './replyBlocks.css'

interface Props {
  replies: RepliesState
  sending: boolean
}

/**
 * The replies gathered for the message, over its files (BTN-2218): each block shows its reply, or the quote alone, and
 * opens it for a change; ✕ drops it. A remark to a place of a page or of a picture has the number of its mark there, one
 * of a picture its piece too; a reply to the text of a file has the file's name and lines (BTN-2385). The list scrolls inside past its height, so a low window keeps its feed.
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
        const from = block.kind === 'text' && block.place?.by !== undefined ? { by: block.place.by, at: block.place.at } : null
        const named = block.kind === 'file' ? `${nameOfPath(block.on.path)}:${linesOf(block.on)}` : ''
        return (
          <li key={block.id} className={`chat__reply${block.kind === 'file' ? ' chat__reply--file' : ''}${open ? ' chat__reply--open' : ''}`} onMouseEnter={() => replies.point(block.id)} onMouseLeave={() => replies.point(null)}>
            <Tipped
              inline
              acts
              align="start"
              off={writing !== null}
              className="chat__reply-tip"
              tip={
                <>
                  {from !== null && <ChatSource source={from} />}
                  {block.kind === 'file' && <FileSource quote={block.on} />}
                  <span className="chat__reply-quote">
                    {block.quote}
                    {block.kind === 'media' && block.on.at !== undefined && <span className="reply-editor__moment">{formatClock(block.on.at * 1000)}</span>}
                  </span>
                  {block.reply !== '' && <span className="chat__kept">{block.reply}</span>}
                </>
              }
            >
              <button
                type="button"
                className="chat__reply-open"
                data-reply={block.id}
                aria-label={t.session.chat.selection.edit(`${named} ${words}`.trim())}
                aria-haspopup="dialog"
                aria-expanded={open}
                disabled={sending}
                onFocus={() => replies.point(block.id)}
                onBlur={() => replies.point(null)}
                onClick={() => replies.press(block)}
              >
                {block.kind === 'file' ? <FileSource quote={block.on} /> : isPlace(block) ? <span className="place-number">{numbers.get(block.id)}</span> : <ChatIcon />}
                {block.kind === 'media' && block.shot !== undefined && <Piece file={block.shot} />}
                {(block.kind !== 'file' || block.reply !== '') && <span className="chat__reply-words">{words}</span>}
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

function Piece({ file }: { file: File }) {
  return <img className="chat__reply-piece" src={useObjectUrl(file)} alt="" draggable={false} />
}
