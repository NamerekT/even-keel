import { type RefObject, useEffect, useRef, useState } from 'react'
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
  drawMeme,
  type HarborMeme,
  limitsFixReset,
  limitsGone,
  type Meme,
  type MemeSet,
  type Motion,
  playMotion,
  selectionAt,
} from '../ui/memes.js'
import { shownAt, typedAt, typingTime } from '../ui/typing.js'
import { VOYAGE_TICK_MS } from '../ui/voyage.js'
import { underWindow } from '../ui/windowStack.js'

const PEAK_DAY = localized((language) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long' }))
export const IDLE_PACE = { charMs: 40, pauseMs: 1500 }
/** How long a line stays typed before it is erased for the next one: a general line always, the others at least. */
const HOLD_MS = 7000
/** How long a fading line takes to go. */
const FADE_MS = 240
const FORWARD: Motion = { sea: 1, cloud: 1 }

/** How many characters of each line of a chat or a play show (-1 — not there) and how many of the last are selected. */
export type Said = ReturnType<typeof chatAt>
const NOTHING: Said = { said: [], selected: 0 }

export interface VoyageOptions {
  /** The box the boat is in: under a modal window it stands. */
  room: RefObject<HTMLElement | null>
  /** The project whose page it is on; `null` — no project is picked. */
  project: string | null
  /** What is true now; asked only when a line is drawn. */
  read: () => MemeSet
  /** The moments as they stand, where a line follows them as they change: the drive then stays until they do. */
  cue?: string | undefined
  /** A line goes dim and gives way instead of being erased. */
  fades?: boolean
  /** Until when, by `performance.now()`, the line's clock stands: its drawer is making room. */
  waitUntil?: RefObject<number>
}

/**
 * The boat's clock and its lines, for whoever draws them: what is said by now, the picture's ticks and the next line. The
 * limits chat takes the header's limits away for a while; they come back as it says so or as this is unmounted.
 */
export function useVoyage({ room, project, read, cue, fades = false, waitUntil }: VoyageOptions) {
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
  const [leaving, setLeaving] = useState(false)
  const [tick, setTick] = useState({ sea: 0, cloud: 0 })
  const motion = useRef(FORWARD)
  const visible = useVisible()
  // When the line started, when it starts being erased (ms after the start), and the moments it was drawn on.
  const line = useRef({ start: performance.now(), eraseAt: null as number | null, cue })
  const latest = useRef({ meme, parts, chat, starts, cue, draw })
  latest.current = { meme, parts, chat, starts, cue, draw }

  /** Puts `next` in the line's place, nothing of it typed yet. */
  const begin = (next: Meme) => {
    line.current = { start: performance.now(), eraseAt: null, cue: latest.current.cue }
    setMeme(next)
    setShown(stillMotion() ? Infinity : 0)
    setSaid(NOTHING)
    setLeaving(false)
  }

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
      // Under a modal window the line stands where it was, as every endless animation does (`windowStack.ts`); so does it
      // while its drawer makes room.
      if ((room.current !== null && underWindow(room.current)) || now < (waitUntil?.current ?? 0)) {
        line.current.start += passed
        frame = requestAnimationFrame(step)
        return
      }
      const { meme, parts, chat, starts, cue, draw } = latest.current
      const elapsed = now - line.current.start
      setLimitsGone('chat' in meme && meme.chat === 'limits' && limitsGone(starts, elapsed))
      /** A fading line goes dim from `end` on (`null` — never) and gives way once gone. */
      const fade = (end: number | null) => {
        if (end === null || elapsed < end) return
        setLeaving(true)
        if (elapsed >= end + FADE_MS) begin(draw(meme))
      }
      const say = (lines: Said) => setSaid((current) => (current.said.join() === lines.said.join() && current.selected === lines.selected ? current : lines))
      if ('play' in meme) {
        const acts = t.project.idle.plays[meme.play].length
        const last = meme.act === acts - 1
        motion.current = playMotion(meme.play, meme.act, acts, elapsed, parts, IDLE_PACE)
        const end = last && meme.play === 'picture' ? null : actEnd(parts, IDLE_PACE, { last, holdMs: HOLD_MS })
        const selected = last && !fades ? selectionAt(acts, elapsed, end) : 0
        const count = typedAt(parts, elapsed, IDLE_PACE)
        say({ said: Array.from({ length: acts }, (_, act) => (selected === null || act > meme.act ? -1 : act < meme.act ? Infinity : count)), selected: selected ?? 0 })
        if (!last && elapsed > end!) {
          line.current = { start: now, eraseAt: null, cue }
          setMeme({ play: meme.play, act: meme.act + 1 })
        } else if (fades) fade(end)
        else if (selected === null) begin(draw(meme))
      } else {
        const held = (chat ? chatTime(chat, IDLE_PACE, starts) : typingTime(parts, IDLE_PACE)) + HOLD_MS
        const eraseAt = 'drive' in meme && cue !== undefined ? line.current.eraseAt : held
        const erased = fades ? null : eraseAt
        motion.current = FORWARD
        const count = shownAt(parts, elapsed, IDLE_PACE, erased)
        const lines = chat ? chatAt(chat, elapsed, IDLE_PACE, erased, starts) : NOTHING
        setShown(count)
        say(lines)
        const gone = chat ? lines.said.every((shown) => shown < 0) : count === 0
        if (fades) fade(eraseAt)
        else if (eraseAt !== null && elapsed > eraseAt && gone) begin(draw(meme))
      }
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

  return {
    meme,
    /** A line's parts, typed one after another. */
    parts,
    chat,
    play,
    /** How many characters of a line that is neither a chat nor a play show. */
    shown,
    /** A chat's or a play's lines; with reduced motion, all of them. */
    said: stillMotion() ? whole(chat ?? play) : said,
    leaving,
    tick,
    drive: 'drive' in meme,
    another: () => begin(draw(meme)),
  }
}

export function whole(acts: readonly unknown[] | null): Said {
  return acts === null ? NOTHING : { said: acts.map(() => Infinity), selected: 0 }
}

/** A chat's lines; the limits chat names its reset in the last one. */
export function chatLines(chat: Chat, reset = ''): ChatLine[] {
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

function localDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year!, month! - 1, date)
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
