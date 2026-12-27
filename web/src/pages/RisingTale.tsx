import { Fragment, memo, type Ref, type RefObject, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { t } from '../i18n/index.js'
import { motionMs, stillMotion } from '../ui/landing.js'
import { CHATS, PLAYS } from '../ui/memes.js'
import { letterAt, rowNeeded, splitLine } from '../ui/tale.js'
import { chatLines } from './useVoyage.js'

/** A line of the story: who says it, and whether a later one has started to come after it. */
export interface TaleLine {
  text: string
  voice: 'meme' | 'human' | 'agent'
  past?: boolean
}

/** A row of the story in px, the `line-height` of `.sea__voice`. */
const ROW = 24

interface Props {
  lines: TaleLine[]
  /** How many characters of each line are typed, -1 — the line has not started. */
  counts: number[]
  /** The story goes dim before the next one comes. */
  leaving: boolean
  /** Set while the rows above rise: the story's clock waits till then. */
  waitUntil: RefObject<number>
  title: string
  left: number | undefined
  top: number | undefined
  ref: Ref<HTMLButtonElement>
  onPress: () => void
}

interface Letter {
  span: HTMLElement
  /** The bottom of its row, from the top of the story. */
  bottom: number
}

/**
 * The start screen's line. All of it is laid out at once and typing only turns letters on. The row typed stands at the
 * bottom of a place held for the longest story: a new row is typed once those above have risen by it.
 */
export function RisingTale({ lines, counts, leaving, waitUntil, title, left, top, ref, onPress }: Props) {
  const button = useRef<HTMLButtonElement>(null)
  const voice = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => button.current!)
  const story = lines.map((line) => line.text).join('\n')
  // What is measured of the story laid out, and how far it has risen and shows.
  const print = useRef({ letters: [] as Letter[][], raised: 0, open: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined, counts })
  print.current.counts = counts

  const show = () => {
    const { letters, open, counts } = print.current
    letters.forEach((line, index) =>
      line.forEach(({ span, bottom }, at) => {
        const look = letterAt(at, counts[index] ?? -1, bottom, open)
        const className = look === 'shown' ? '' : look === 'caret' ? 'sea__rest sea__now' : 'sea__rest'
        if (span.className !== className) span.className = className
      }),
    )
  }

  /** Stands the story with the row ending `bottom` px down on the last row of its place. */
  const stand = (bottom: number) => {
    const box = button.current!
    box.style.setProperty('--up', `${box.offsetHeight - bottom}px`)
    box.style.setProperty('--said', `${bottom}px`)
  }

  /** Raises the story to the row the typing has come to; the row shows once the rows above have risen. */
  const advance = () => {
    const state = print.current
    const needed = rowNeeded(state.letters.map((line) => line.map((letter) => letter.bottom)), state.counts)
    if (needed !== null && needed > state.raised) {
      state.raised = needed
      stand(needed)
      if (stillMotion()) state.open = needed
      else {
        const rise = motionMs(button.current!, '--motion-appear', 200)
        waitUntil.current = performance.now() + rise
        clearTimeout(state.timer)
        state.timer = setTimeout(() => {
          state.open = needed
          show()
        }, rise)
      }
    }
    show()
  }

  /** Measures the story where it is and stands it at once, with nothing gliding: a new story, or another width. */
  const lay = () => {
    const box = voice.current
    if (box === null) return
    const state = print.current
    clearTimeout(state.timer)
    waitUntil.current = 0
    state.letters = [...box.querySelectorAll<HTMLElement>('p')].map((line) => {
      const top = line.getBoundingClientRect().top
      let bottom = 0
      return [...line.querySelectorAll<HTMLElement>('[data-letter]')].map((span) => {
        // The rows of a line are whole multiples from its top, whatever size its letters are.
        const row = Math.max(0, Math.floor((span.getBoundingClientRect().top - top + 4) / ROW))
        bottom = Math.max(bottom, line.offsetTop + (row + 1) * ROW)
        return { span, bottom }
      })
    })
    const reached = rowNeeded(state.letters.map((line) => line.map((letter) => letter.bottom)), state.counts)
    state.raised = state.open = reached ?? state.letters[0]?.[0]?.bottom ?? ROW
    box.classList.add('sea__voice--fresh')
    stand(state.raised)
    show()
    // The style is read before the class goes, so the place above is taken without a transition.
    void box.offsetHeight
    box.classList.remove('sea__voice--fresh')
  }

  useLayoutEffect(lay, [story])
  useLayoutEffect(advance, [counts.join()])
  const latestLay = useRef(lay)
  latestLay.current = lay
  useLayoutEffect(() => {
    let width = button.current!.offsetWidth
    const observer = new ResizeObserver(() => {
      if (button.current!.offsetWidth === width) return
      width = button.current!.offsetWidth
      latestLay.current()
    })
    observer.observe(button.current!)
    return () => {
      observer.disconnect()
      clearTimeout(print.current.timer)
    }
  }, [])

  const chat = lines.some((line) => line.voice !== 'meme')

  return (
    <button type="button" className="sea__tale" ref={button} title={title} onClick={onPress} style={{ left, top }}>
      <span className="sea__calm" />
      <span className="typed__all">{lines.map((line) => line.text).join(' ')}</span>
      <div key={story} ref={voice} className={`sea__voice${chat ? ' sea__voice--chat' : ''}${leaving ? ' sea__voice--over' : ''}`} aria-hidden="true">
        {lines.map((line, index) => (
          <Line key={index} {...line} />
        ))}
      </div>
      <LongestTale />
    </button>
  )
}

/** A line as spans, a letter each; a sentence goes to the next row whole where it can. */
const Line = memo(function Line({ text, voice, past = false }: TaleLine) {
  const { mark, sentences } = splitLine(text)
  const letters = (part: string) =>
    [...part].map((letter, at) => (
      <span key={at} className="sea__rest" data-letter="">
        {letter}
      </span>
    ))
  return (
    <p className={`sea__line sea__line--${voice}${past ? ' sea__line--past' : ''}`}>
      {mark !== '' && <span className="sea__mark">{letters(mark)}</span>}
      {sentences.map((sentence, index) => (
        <Fragment key={index}>
          {index > 0 && letters(' ')}
          <span className="sea__sentence">{letters(sentence)}</span>
        </Fragment>
      ))}
    </p>
  )
})

/** Every story laid out unseen in the line's own place, so the longest one, in this language, holds its height. */
const LongestTale = memo(function LongestTale() {
  const stories: TaleLine[][] = [
    ...PLAYS.map((play) => t.project.idle.plays[play].map((parts): TaleLine => ({ text: parts.join(''), voice: 'meme' }))),
    ...CHATS.map((chat) =>
      chatLines(chat, '12:00pm').map((line): TaleLine => ('human' in line ? { text: `> ${line.human}`, voice: 'human' } : { text: `● ${line.agent}`, voice: 'agent' })),
    ),
  ]
  return (
    <>
      {stories.map((lines, index) => (
        <div key={index} className={`sea__room${lines.some((line) => line.voice !== 'meme') ? ' sea__voice--chat' : ''}`} aria-hidden="true">
          {lines.map((line, at) => (
            <Line key={at} {...line} />
          ))}
        </div>
      ))}
    </>
  )
})
