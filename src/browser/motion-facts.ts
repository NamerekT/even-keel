import type { Seen, SeenAnimation } from './motion-page.js'

/** A frame late by less than this is not seen by a person, and a busy machine makes such ones by itself. */
const LONG_FRAME_MS = 50
/** Short skips are named once they are this share of the frames. */
const SKIPPED_SHARE = 0.2
const SLOW_START_MS = 100
const SHOWN = 5
/** Moments closer than this look the same. */
const APART_MS = 12

export interface Gap {
  /** From the start of the movement. */
  at: number
  ms: number
  missed: number
  script?: string
}

export interface MotionFacts {
  /** From the input or the first movement to the end of the last one, within what was watched. */
  span: number
  gaps: Gap[]
  /** Frames that did not come, the short skips included. */
  missed: number
  frames: number
  /** Between the input and the first movement. */
  wait: number
}

const startsOf = (seen: Seen) => [...seen.animations, ...seen.scripts].map((each) => each.start)

export function factsOf(seen: Seen): MotionFacts {
  const ends = [...seen.animations, ...seen.scripts].map((each) => Math.min(each.end, seen.now))
  const end = ends.length === 0 ? seen.now : Math.max(...ends)
  const steps = seen.frames.slice(1).map((at, index) => ({ from: seen.frames[index]!, at, ms: at - seen.frames[index]! }))
  const usual = steps.map((each) => each.ms).sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? 1000 / 60
  // A page that is late in most of its frames must not make its own pace the measure.
  const pace = Math.min(Math.max(usual, 4), 1000 / 60)
  // A frame held up across the end of a movement is the movement's too.
  const during = steps.filter((each) => each.at > seen.zero && each.from < end - 1)
  const missedIn = (ms: number) => Math.max(0, Math.round(ms / pace) - 1)
  return {
    span: Math.max(0, end - seen.zero),
    frames: during.length,
    missed: during.reduce((sum, each) => sum + missedIn(each.ms), 0),
    gaps: during
      .filter((each) => each.ms >= LONG_FRAME_MS)
      .map(({ from, at, ms }) => {
        const held = seen.long.filter((each) => each.start < at && each.end > from).sort((a, b) => b.end - b.start - (a.end - a.start))[0]
        // The frame's time is a round of the screen, so it may read shorter than the script that held it.
        const whole = Math.max(ms, held === undefined ? 0 : held.end - held.start)
        return { at: Math.max(0, from - seen.zero), ms: whole, missed: missedIn(ms), ...(held?.script !== undefined && { script: held.script }) }
      }),
    wait: startsOf(seen).length === 0 ? 0 : Math.max(0, Math.min(...startsOf(seen)) - seen.zero),
  }
}

const few = (lines: string[]): string => (lines.length <= SHOWN ? lines.join('; ') : `${lines.slice(0, SHOWN).join('; ')}; and ${lines.length - SHOWN} more`)
const signed = (value: number) => (value > 0 ? `+${value}` : String(value))
const whole = (value: number) => Math.round(value)

/** What the numbers say, a line each; what is in order is said in one line. */
export function wordsOf(seen: Seen, facts = factsOf(seen)): string[] {
  const since = (at: number) => whole(at - seen.zero)
  const moves = [
    ...seen.animations.map((each) => `${each.name} on ${each.target} ${since(each.start)}–${each.endless ? '…' : since(each.end)} ms`),
    ...seen.scripts.map((each) => `${each.what} of ${each.target} by script ${since(each.start)}–${since(each.end)} ms`),
  ]
  const lines = [moves.length === 0 ? 'nothing moved that the recorder knows: no animation, no style or content changed frame by frame' : `moved: ${few(moves)}`]
  const good: string[] = []

  if (facts.gaps.length > 0) {
    const longest = [...facts.gaps].sort((a, b) => b.ms - a.ms)
    lines.push(`missed frames: ${facts.missed} of ${facts.missed + facts.frames}; longest ${few(longest.map((each) => `${whole(each.ms)} ms at ${whole(each.at)} ms, ${each.script ?? 'no script of the page held it'}`))}`)
    if (seen.animations.length > 0 && seen.scripts.length === 0 && seen.animations.every((each) => each.smooth)) lines.push('only transform, opacity and filter are animated: on the screen they go on over such a frame, the page does not answer in it')
  } else if (facts.missed >= Math.max(5, facts.frames * SKIPPED_SHARE)) {
    lines.push(`missed frames: ${facts.missed} of ${facts.missed + facts.frames}, none longer than ${LONG_FRAME_MS} ms: the page draws slowly or the machine is busy`)
  } else good.push('no missed frames')

  if (facts.wait > SLOW_START_MS) lines.push(`the movement began ${whole(facts.wait)} ms after the input`)

  if (seen.shifts.length > 0) {
    lines.push(
      `layout shifts: ${few(
        seen.shifts.map((each) => `${each.target} ${each.dx === 0 && each.dy === 0 ? 'there and back' : `by ${signed(each.dx)},${signed(each.dy)} px`} at ${since(each.start)}${each.times === 1 ? '' : `–${since(each.end)}`} ms`),
      )}`,
    )
  } else good.push('no layout shifts')

  const open = [...seen.animations.filter((each) => each.state !== 'finished').map((each) => openOf(each, seen)), ...seen.scripts.filter((each) => seen.now - each.end < 100).map((each) => `${each.what} of ${each.target} still changes by script`)]
  if (open.length > 0) lines.push(`not finished: ${few(open)}`)
  else if (moves.length > 0) good.push('every movement finished')

  return good.length === 0 ? lines : [...lines, good.join(', ')]
}

function openOf(each: SeenAnimation, seen: Seen): string {
  const what = `${each.name} on ${each.target}`
  if (each.endless) return `${what} has no end`
  if (each.state === 'cut') return `${what} was cut off at ${whole(each.end - each.start)} ms`
  return `${what} ${each.state === 'paused' ? 'is paused' : 'still runs'} after ${whole(seen.now - seen.zero)} ms, at ${whole((each.progress ?? 0) * 100)} %`
}

/** Every movement can be put on one clock: none is a script's, and every element is still there. */
export function onOneClock(seen: Seen): boolean {
  return seen.scripts.length === 0 && seen.animations.length > 0 && seen.animations.every((each) => each.replays)
}

/** The moments of the sheet from the start: quarters, the keyframes and the ends of each movement, then what is between. */
export function momentsOf(seen: Seen, span: number, most: number): number[] {
  const times: number[] = []
  const add = (time: number) => {
    if (times.length < most && time >= 0 && time <= span && times.every((each) => Math.abs(each - time) >= APART_MS)) times.push(time)
  }
  for (const part of [0, 1, 0.5, 0.25, 0.75]) add(span * part)
  for (const each of seen.animations) for (const at of [...each.peaks, each.start, each.end]) add(at - seen.zero)
  for (const part of [1, 3, 5, 7]) if (times.length < 9) add((span * part) / 8)
  return times.sort((a, b) => a - b)
}

/** An animation's part of a caption: where it is at the moment. */
export function progressAt(each: SeenAnimation, time: number): string {
  const length = each.end - each.start
  const part = length <= 0 ? 1 : (time - each.start) / length
  return `${each.name} ${part < 0 ? 'not yet' : `${Math.round(Math.min(part, 1) * 100)} %`}`
}
