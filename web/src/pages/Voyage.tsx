import { type RefObject, useEffect, useRef, useState } from 'react'
import { TypedLine } from '../ui/Typed.js'
import type { ChatLine, MemeSet } from '../ui/memes.js'
import { VOYAGE_WIDTH, voyageFrame } from '../ui/voyage.js'
import { type Said, useVoyage } from './useVoyage.js'
import './voyage.css'

interface Props {
  /** The box whose width inside its padding the picture fills. */
  room: RefObject<HTMLElement | null>
  /** The project whose page it is on. */
  project: string
  /** What is true now; asked only when a line is drawn. */
  read: () => MemeSet
  /** The moments as they stand, where a line follows them as they change: the drive then stays until they do. */
  cue?: string | undefined
}

/** The boat and the lines under it, in the project page's side column; the start screen draws its own (`Sea.tsx`). */
export function Voyage({ room, project, read, cue }: Props) {
  const { parts, chat, play, shown, said, tick, drive } = useVoyage({ room, project, read, cue })
  const picture = useRef<HTMLPreElement>(null)
  const columns = useColumns(room, picture)

  return (
    <>
      <pre className="idle__voyage" aria-hidden="true" ref={picture}>
        {voyageFrame(tick.sea, drive, tick.cloud, columns)}
      </pre>
      {chat ? <ChatLines chat={chat} said={said} /> : play ? <PlayActs acts={play} said={said} /> : <TypedLine text={parts.join('')} shown={shown} className="idle__meme" />}
    </>
  )
}

/** How many columns of the picture fit across the room; measured on every resize, before the frame is painted. */
function useColumns(room: RefObject<HTMLElement | null>, picture: RefObject<HTMLPreElement | null>): number {
  const [columns, setColumns] = useState(VOYAGE_WIDTH.start)
  useEffect(() => {
    const panel = room.current
    const pre = picture.current
    const context = document.createElement('canvas').getContext('2d')
    if (!panel || !pre || !context) return
    const observer = new ResizeObserver(() => {
      context.font = getComputedStyle(pre).font
      const char = context.measureText('M'.repeat(100)).width / 100
      const style = getComputedStyle(panel)
      const inner = panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      if (char > 0) setColumns(Math.max(VOYAGE_WIDTH.min, Math.floor(inner / char)))
    })
    observer.observe(panel)
    return () => observer.disconnect()
  }, [])
  return columns
}

/** Every line is laid out from the start, so the panel keeps its height while they come; `said` as from `chatAt`. */
function ChatLines({ chat, said: { said, selected } }: { chat: ChatLine[]; said: Said }) {
  return (
    <div className="idle__chat">
      {chat.map((line, index) => {
        const count = said[index] ?? -1
        const className = `idle__said${'human' in line ? ' idle__said--human' : ''}${index >= chat.length - selected ? ' idle__said--selected' : ''}`
        return 'human' in line ? (
          <TypedLine key={index} text={`> ${line.human}`} shown={count < 0 ? -1 : Infinity} className={className} />
        ) : (
          <TypedLine key={index} text={`● ${line.agent}`} shown={count < 0 ? -1 : count + 2} className={className} />
        )
      })}
    </div>
  )
}

/** A play's acts, laid out from the start like a chat's lines; the acts before the newest typed one are muted. */
function PlayActs({ acts, said: { said, selected } }: { acts: readonly string[][]; said: Said }) {
  return (
    <div className="idle__chat">
      {acts.map((parts, index) => {
        const past = (said[index + 1] ?? -1) >= 0
        const className = `idle__meme${past ? ' idle__meme--past' : ''}${index >= acts.length - selected ? ' idle__said--selected' : ''}`
        return <TypedLine key={index} text={parts.join('')} shown={said[index] ?? -1} className={className} />
      })}
    </div>
  )
}
