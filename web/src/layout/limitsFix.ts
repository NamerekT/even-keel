import { useSyncExternalStore } from 'react'
import type { LimitWindow } from '../../../src/limits/model.js'
import { useLive } from '../live/context.js'
import { headerAccount } from '../machineAccountView.js'
import { useMachineFilter } from './MachineFilter.js'

/*
 * The idle panel's limits chat (BTN-1510) takes the header's limit segments away for a while: the panel says when, the
 * segments hide with `visibility`, so the header keeps its place. Nothing else changes and nothing is kept.
 */
let gone = false
const listeners = new Set<() => void>()

export function setLimitsGone(value: boolean): void {
  if (gone === value) return
  gone = value
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useLimitsGone(): boolean {
  return useSyncExternalStore(subscribe, () => gone)
}

/**
 * The five-hour window of the account the header shows on project `project`'s page (`headerAccount`), with no project
 * (`null`) the Even Keel one; none in "All machines", whose toggle has no limits.
 */
export function useHeaderFiveHour(project: string | null): { window: LimitWindow | null; outdated: boolean } | null {
  const { state } = useLive()
  const machines = useMachineFilter()
  if (state === null) return null
  const picked = machines.shown ? machines.selected : null
  if (machines.shown && picked === null) return null
  const entry = headerAccount(state, machines.cards, picked, project ?? undefined)
  return entry === undefined ? null : { window: entry.limits?.fiveHour ?? null, outdated: entry.limitsOutdated === true }
}
