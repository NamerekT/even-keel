import { useRef, useState } from 'react'
import { noticeOf } from '../../../src/notice/notice.js'
import { say } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import type { ChainBlock } from '../state.js'
import { stopIdOf, type StopPlace } from '../ui/chainStops.js'

/** How long a put choice waits for its stop's row to come before it closes on its own. */
const ROW_MS = 1_000

interface Choice {
  /** Where the chooser stands: a gap, the end of a section, or the row of the stop whose time is edited. */
  at: string
  /** `null` — the stop at `at` gets a new time. */
  place: StopPlace | null
  /** The chain's stops when the choice was put: it gives way to the row in the render that brings it. */
  put?: string
}

/** The one open choice of a stop block in the chain (BTN-980): the chain sees nothing of it until it is put. */
export function useStopChoice(project: string, chain: readonly ChainBlock[], shown: ReadonlySet<string>) {
  const { command } = useLive()
  const [choice, setChoice] = useState<Choice | null>(null)
  const stops = chain.flatMap((block) => (block.stop === undefined ? [] : [`${block.id}@${block.stop.until}`])).join()
  const latest = useRef(stops)
  latest.current = stops
  // The row it stood at is gone, or the new row is here.
  const lost = choice !== null && ((choice.at.startsWith('gap:') && !shown.has(choice.at.slice('gap:'.length))) || (choice.place === null && !shown.has(choice.at)))
  const over = choice?.put !== undefined && choice.put !== stops
  if (lost || over) setChoice(null)

  const put = async (until: string | null): Promise<string | null> => {
    if (choice === null) return null
    const before = latest.current
    try {
      if (choice.place === null) await command('chain/stop/time', { project, id: stopIdOf(choice.at), until })
      else await command('chain/stop/add', { project, ...choice.place, ...(until !== null && { until }) })
    } catch (reason) {
      return say(noticeOf(reason))
    }
    const done = { ...choice, put: before }
    setChoice((current) => (current === choice ? done : current))
    setTimeout(() => setChoice((current) => (current === done ? null : current)), ROW_MS)
    return null
  }

  return {
    at: lost || over ? null : (choice?.at ?? null),
    open: (at: string, place: StopPlace) => setChoice({ at, place }),
    time: (block: ChainBlock) => setChoice({ at: block.id, place: null }),
    close: () => setChoice(null),
    put,
  }
}
