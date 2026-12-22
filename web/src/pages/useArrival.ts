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
}

/** No copy flies: the row moves itself, the chain takes the whole screen, or nothing moves. */
function landsAtOnce(moving: Moving): boolean {
  return moving.locked || isNarrow() || stillMotion()
}

/**
 * A backlog task's way into the chain: a ghost where it would stand while its button is pointed at or pressed,
 * then its row sliding out of the backlog, a copy entering from behind the side column to the block it became, and a mark on that block.
 * On a narrow screen the panel covers the chain, so it is closed instead of the flight. A locked blocker of the chain
 * has the same ghost and mark; its own row moves to the place instead of a flight (BTN-1642).
 */
export function useArrival(state: EvenKeelState, project: string, blocks: ChainBlock[], closePanel: () => void) {
  const [aimed, setAimed] = useState<string | null>(null)
  const [pointed, setPointed] = useState<string | null>(null)
  const [moving, setMoving] = useState<Moving | null>(null)
  const [flight, setFlight] = useState<Moving | null>(null)
  const [landed, setLanded] = useState<string | null>(null)
  const arrived = moving !== null && blocks.some((block) => block.id === moving.id && block.open)

  useEffect(() => {
    if (moving === null) return
    if (!arrived) {
      if (moving.settled) setMoving(null)
      return
    }
    if (!moving.locked && isNarrow()) closePanel()
    if (landsAtOnce(moving)) setLanded(moving.id)
    else setFlight(moving)
    setMoving(null)
  }, [moving, arrived, closePanel])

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

  const ghost: Ghost | null = arrived ? null : ghostOf(state, project, moving?.id ?? pointed)
  const arrival = arrivalOf()

  /** From the very render that brings the task: one without an arrival would fold the milestone the ghost opened and mount it anew. */
  function arrivalOf(): Arrival | null {
    if (flight !== null) return { id: flight.id, flying: true }
    if (landed !== null) return { id: landed, flying: false }
    return arrived ? { id: moving.id, flying: !landsAtOnce(moving) } : null
  }

  return {
    ghost,
    arrival,
    flight,
    /** The backlog row that slides out: it stays hidden until the task arrives or the press comes to nothing. */
    leaving: moving !== null && !moving.locked ? moving.id : null,
    /** The task on its way from the backlog: its own flight marks it, the chain's entry motion must not. */
    incoming: moving?.id ?? flight?.id ?? landed,
    point: setAimed,
    /** `locked` — the task is a locked blocker of the chain, not a backlog row. */
    move: (id: string, title: string, locked = false) => {
      setLanded(null)
      setMoving({ id, title, since: performance.now(), settled: false, locked })
    },
    settle: (id: string) => setMoving((current) => (current?.id === id ? { ...current, settled: true } : current)),
    land: (id: string) => {
      setFlight((current) => (current?.id === id ? null : current))
      setLanded(id)
    },
  }
}
