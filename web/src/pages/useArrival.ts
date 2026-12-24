import { useEffect, useState } from 'react'
import type { EvenKeelState } from '../../../src/state.js'
import { isNarrow } from '../layout/useNarrow.js'
import { ghostOf, type ChainBlock, type Ghost } from '../state.js'
import { stillMotion } from '../ui/landing.js'

/** `--motion-mark` in styles.css: the glow of a landed block. */
const LANDED_MS = 1600
const REST_MS = 250

interface Moving {
  id: string
  title: string
  /** `performance.now()` of the press: the row leaves the backlog first, the copy enters the chain after it. */
  since: number
  /** The command has been answered: without the task in the chain by now there is nothing to wait for. */
  settled: boolean
  /** A locked blocker of the chain (BTN-1642): its own row moves to the place, no copy flies from the backlog. */
  locked: boolean
}

export interface Arrival {
  id: string
  /** The copy of the backlog row is still on its way to the block. */
  flying: boolean
  /** The person asked to see it (`show`): the chain opens whatever hides the row. */
  asked?: true
}

/** On a narrow screen the backlog covers the chain: neither a ghost nor a mark would be seen, and the page under it stays still. */
function covered(moving: Moving): boolean {
  return !moving.locked && isNarrow()
}

/** No copy flies: the row moves itself, or nothing moves. */
function landsAtOnce(moving: Moving): boolean {
  return moving.locked || stillMotion()
}

/**
 * A backlog task's way into the chain: a ghost where it would stand while its button is pointed at or pressed,
 * then its row sliding out of the backlog, a copy entering from behind the side column to the block it became, and a mark on that block.
 * On a narrow screen the panel covers the chain and stays open for the next task (BTN-2257): `onCovered` is told of the
 * task that came, and `show` marks it in the chain later. A locked blocker of the chain has the same ghost and mark;
 * its own row moves to the place instead of a flight (BTN-1642).
 */
export function useArrival(state: EvenKeelState, project: string, blocks: ChainBlock[], onCovered: (task: string) => void) {
  const [aimed, setAimed] = useState<string | null>(null)
  const [pointed, setPointed] = useState<string | null>(null)
  const [moving, setMoving] = useState<Moving | null>(null)
  const [flight, setFlight] = useState<Moving | null>(null)
  const [landed, setLanded] = useState<Omit<Arrival, 'flying'> | null>(null)
  const arrived = moving !== null && blocks.some((block) => block.id === moving.id && block.open)

  useEffect(() => {
    if (moving === null) return
    if (!arrived) {
      if (moving.settled) setMoving(null)
      return
    }
    if (covered(moving)) onCovered(moving.id)
    else if (landsAtOnce(moving)) setLanded({ id: moving.id })
    else setFlight(moving)
    setMoving(null)
  }, [moving, arrived, onCovered])

  // A pointer passing over the buttons on its way elsewhere does not shake the chain with ghosts.
  useEffect(() => {
    if (aimed === null) {
      setPointed(null)
      return
    }
    const timer = setTimeout(() => setPointed(aimed), REST_MS)
    return () => clearTimeout(timer)
  }, [aimed])

  useEffect(() => {
    if (landed === null) return
    const timer = setTimeout(() => setLanded(null), LANDED_MS)
    return () => clearTimeout(timer)
  }, [landed])

  const ghost: Ghost | null = arrived || (moving !== null && covered(moving)) ? null : ghostOf(state, project, moving?.id ?? pointed)
  const arrival = arrivalOf()

  /** From the very render that brings the task: one without an arrival would fold the milestone the ghost opened and mount it anew. */
  function arrivalOf(): Arrival | null {
    if (flight !== null) return { id: flight.id, flying: true }
    if (landed !== null) return { ...landed, flying: false }
    return arrived && !covered(moving) ? { id: moving.id, flying: !landsAtOnce(moving) } : null
  }

  return {
    ghost,
    arrival,
    flight,
    /** The backlog row that slides out: it stays hidden until the task arrives or the press comes to nothing. */
    leaving: moving !== null && !moving.locked ? moving.id : null,
    /** The task on its way from the backlog: its own flight marks it, the chain's entry motion must not. */
    incoming: moving?.id ?? flight?.id ?? landed?.id ?? null,
    point: setAimed,
    /** `locked` — the task is a locked blocker of the chain, not a backlog row. */
    move: (id: string, title: string, locked = false) => {
      setLanded(null)
      setMoving({ id, title, since: performance.now(), settled: false, locked })
    },
    settle: (id: string) => setMoving((current) => (current?.id === id ? { ...current, settled: true } : current)),
    land: (id: string) => {
      setFlight((current) => (current?.id === id ? null : current))
      setLanded({ id })
    },
    /** Marks a task that is in the chain already and scrolls to it; the caller brings the chain into sight. */
    show: (id: string) => setLanded({ id, asked: true }),
  }
}
