import { memo, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { localized, t } from '../i18n/index.js'
import { setLimitsGone, useHeaderFiveHour } from '../layout/limitsFix.js'
import { useVisible } from '../layout/useVisible.js'
import { stillMotion } from '../ui/landing.js'
import {
  actEnd,
  type Chat,
  chatAt,
  type ChatLine,
  chatStartsOf,
  chatTime,
  CHATS,
  drawMeme,
  type HarborMeme,
  limitsFixReset,
  limitsGone,
  type Meme,
  type MemeSet,
  type Motion,
  playMotion,
  PLAYS,
  selectionAt,
} from '../ui/memes.js'
import { TypedLine } from '../ui/Typed.js'
import { shownAt, typedAt, typingTime } from '../ui/typing.js'
import { VOYAGE_TICK_MS, VOYAGE_WIDTH, voyageFrame } from '../ui/voyage.js'
import { underWindow } from '../ui/windowStack.js'
import { localDate } from './LaunchChart.js'
import './voyage.css'

const PEAK_DAY = localized((language) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long' }))
const IDLE_PACE = { charMs: 40, pauseMs: 1500 }
/** How long a line stays typed before it is erased for the next one: a general line always, the others at least. */
const HOLD_MS = 7000
const FORWARD: Motion = { sea: 1, cloud: 1 }

type Said = ReturnType<typeof chatAt>
const NOTHING: Said = { said: [], selected: 0 }

interface Props {
  /** The box whose width inside its padding the picture fills. */
  room: RefObject<HTMLElement | null>
  /** The project whose page it is on; `null` — no project is picked. */
  project: string | null
  /** What is true now; asked only when a line is drawn. */
  read: () => MemeSet
  /** The moments as they stand, where a line follows them as they change: the drive then stays until they do. */
  cue?: string | undefined
  /** The line is a button that draws the next one, and its place is held for the longest story. */
  pressed?: boolean
  /** Lays the line out under the picture. */
  children?: (tale: ReactNode) => ReactNode
}

/**
 * The boat and the lines under it, for the project page's side column and the screen with no project. The limits chat
 * takes the header's limits away for a while; they come back as it says so or as this is unmounted.
 */
export function Voyage({ room, project, read, cue, pressed = false, children = (tale) => tale }: Props) {
  const five = useHeaderFiveHour(project)
  const draw = (previous?: Meme) => {
    // Shown whole at once with reduced motion, the chat would have nothing to take away.
    const limitsReset = stillMotion() ? null : limitsFixReset(five, new Date())
    return drawMeme(read(), t.project.idle.memes.length, Math.random, previous, limitsReset)
  }
  const [meme, setMeme] = useState<Meme>(() => draw())
  const parts = memeParts(meme)
  const chat = 'chat' in meme ? chatLines(meme.chat, meme.reset) : null
  const starts = chat !== null && 'chat' in meme ? chatStartsOf(meme.chat, chat, IDLE_PACE) : []
  const play = 'play' in meme ? t.project.idle.plays[meme.play] : null
  const [shown, setShown] = useState(() => (stillMotion() ? Infinity : 0))
  const [said, setSaid] = useState<Said>(NOTHING)
  const [tick, setTick] = useState({ sea: 0, cloud: 0 })
  const motion = useRef(FORWARD)
  const visible = useVisible()
  const picture = useRef<HTMLPreElement>(null)
  const columns = useColumns(room, picture)
  // When the line started, when it starts being erased (ms after the start), and the moments it was drawn on.
  const line = useRef({ start: performance.now(), eraseAt: null as number | null, cue })
  const latest = useRef({ meme, parts, chat, starts, cue, draw })
  latest.current = { meme, parts, chat, starts, cue, draw }

  // A general line, a moment's line and a chat go on their own; with a `cue` the drive stays until the moments change, and
  // so does a moment's line with reduced motion. A play piles up act by act; the picture keeps the pile for good.
  useEffect(() => {
    if ('line' in meme || 'play' in meme || 'chat' in meme || 'harbor' in meme || line.current.cue === cue) return
    if (stillMotion()) {
      line.current = { start: performance.now(), eraseAt: null, cue }
      setMeme(draw(meme))
      return
    }
    // The moments change as the page loads too, so a line drawn before that still gets its hold.
    line.current.eraseAt ??= Math.max(performance.now() - line.current.start, typingTime(parts, IDLE_PACE) + HOLD_MS)
  }, [cue])

  useEffect(() => {
    if (stillMotion()) return
    let seenAt = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const passed = now - seenAt
      seenAt = now
      // Under a modal window the line stands where it was, as every endless animation does (`windowStack.ts`).
      if (room.current !== null && underWindow(room.current)) {
        line.current.start += passed
        frame = requestAnimationFrame(step)
        return
      }
      const { meme, parts, chat, starts, cue, draw } = latest.current
      const elapsed = now - line.current.start
      setLimitsGone('chat' in meme && meme.chat === 'limits' && limitsGone(starts, elapsed))
      const next = (meme: Meme) => {
        line.current = { start: now, eraseAt: null, cue }
        setMeme(meme)
      }
      let lines: Said
      if ('play' in meme) {
        const acts = t.project.idle.plays[meme.play].length
        const last = meme.act === acts - 1
        motion.current = playMotion(meme.play, meme.act, acts, elapsed, parts, IDLE_PACE)
        const end = last && meme.play === 'picture' ? null : actEnd(parts, IDLE_PACE, { last, holdMs: HOLD_MS })
        const selected = last ? selectionAt(acts, elapsed, end) : 0
        const count = typedAt(parts, elapsed, IDLE_PACE)
        const said = Array.from({ length: acts }, (_, act) => (selected === null || act > meme.act ? -1 : act < meme.act ? Infinity : count))
        lines = { said, selected: selected ?? 0 }
        if (!last && elapsed > end!) next({ play: meme.play, act: meme.act + 1 })
        else if (selected === null) next(draw(meme))
      } else {
        const held = (chat ? chatTime(chat, IDLE_PACE, starts) : typingTime(parts, IDLE_PACE)) + HOLD_MS
        const eraseAt = 'drive' in meme && cue !== undefined ? line.current.eraseAt : held
        motion.current = FORWARD
        const count = shownAt(parts, elapsed, IDLE_PACE, eraseAt)
        lines = chat ? chatAt(chat, elapsed, IDLE_PACE, eraseAt, starts) : NOTHING
        const gone = chat ? lines.said.every((shown) => shown < 0) : count === 0
        if (eraseAt !== null && elapsed > eraseAt && gone) next(draw(meme))
        setShown(count)
      }
      setSaid((current) => (current.said.join() === lines.said.join() && current.selected === lines.selected ? current : lines))
      frame = requestAnimationFrame(step)
    })
    return () => {
      cancelAnimationFrame(frame)
      setLimitsGone(false)
    }
  }, [])

  useEffect(() => {
    if (stillMotion() || !visible) return
    const timer = setInterval(() => {
      if (room.current !== null && underWindow(room.current)) return
      const { sea, cloud } = motion.current
      if (sea !== 0 || cloud !== 0) setTick((current) => ({ sea: current.sea + sea, cloud: current.cloud + cloud }))
    }, VOYAGE_TICK_MS)
    return () => clearInterval(timer)
  }, [visible])

  const another = () => {
    line.current = { start: performance.now(), eraseAt: null, cue }
    setMeme(draw(meme))
    setShown(stillMotion() ? Infinity : 0)
    setSaid(NOTHING)
  }

  const tale = chat ? (
    <ChatLines chat={chat} said={stillMotion() ? chatAt(chat, Infinity, IDLE_PACE, null) : said} />
  ) : play ? (
    <PlayActs acts={play} said={stillMotion() ? whole(play) : said} />
  ) : (
    <TypedLine text={parts.join('')} shown={shown} className="idle__meme" />
  )

  return (
    <>
      <pre className="idle__voyage" aria-hidden="true" ref={picture}>
        {voyageFrame(tick.sea, 'drive' in meme, tick.cloud, columns)}
      </pre>
      {children(
        pressed ? (
          <button type="button" className="idle__press" title={t.home.another} onClick={another}>
            {tale}
            <LongestTale />
          </button>
        ) : (
          tale
        ),
      )}
    </>
  )
}

const whole = (acts: readonly unknown[]): Said => ({ said: acts.map(() => Infinity), selected: 0 })

/** Every story laid out unseen in the line's own place, so the longest one holds its height at any width. */
const LongestTale = memo(function LongestTale() {
  return (
    <>
      {PLAYS.map((play) => (
        <div key={play} className="idle__room" aria-hidden="true">
          <PlayActs acts={t.project.idle.plays[play]} said={whole(t.project.idle.plays[play])} />
        </div>
      ))}
      {CHATS.map((chat) => (
        <div key={chat} className="idle__room" aria-hidden="true">
          <ChatLines chat={chatLines(chat, '12:00pm')} said={whole(chatLines(chat))} />
        </div>
      ))}
    </>
  )
})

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

/** A chat's lines; the limits chat names its reset in the last one. */
function chatLines(chat: Chat, reset = ''): ChatLine[] {
  const lines = t.project.idle.chats[chat]
  return typeof lines === 'function' ? lines(reset) : lines
}

function memeParts(meme: Meme): string[] {
  const { idle } = t.project
  if ('chat' in meme) return []
  if ('drive' in meme) return idle.drive
  if ('line' in meme) return idle.memes[meme.line]!
  if ('play' in meme) return idle.plays[meme.play][meme.act]!
  if ('harbor' in meme) return harborText(meme.harbor)
  const line = idle.moments[meme.moment]
  const [first, ...rest] = typeof line === 'function' ? line(meme.runs ?? 0) : line
  return meme.of === undefined ? [first!, ...rest] : [`${meme.of}: ${first}`, ...rest]
}

function harborText(meme: HarborMeme): string[] {
  const { memes } = t.home
  switch (meme.kind) {
    case 'self':
      return memes.self
    case 'peak':
      return memes.peak(PEAK_DAY().format(localDate(meme.day)), meme.count)
    case 'favorite':
      return memes.favorite(meme.label, meme.count, meme.total)
    case 'questions':
      return memes.questions(meme.count)
    case 'limit':
      return memes.limit(meme.percent)
  }
}
