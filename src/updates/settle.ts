import type { ActiveChain } from '../chain/model.js'
import type { EvenKeelState } from '../state.js'

/** A busy chain as every version's `busyChains` reads it: unpaused, between two tasks. */
interface ProbeChain {
  project: string
  paused: false
  current: null
}

/**
 * The part of `/api/state` an update process reads (EKR-167), for one that sends no key — any version's: when the
 * service started, its version and commit, and each busy chain only as one to wait for. A proxy that names the service
 * by `EVEN_KEEL_HOST` gets this much and nothing else.
 */
export function updateProbeOf(state: EvenKeelState, now: Date): {
  startedAt: string
  hubCommit?: string
  updates: { current: string }
  chain: { active: ProbeChain[] }
} {
  const active = busyChains(state.chain.active, now).map((project): ProbeChain => ({ project, paused: false, current: null }))
  return {
    startedAt: state.startedAt,
    ...(state.hubCommit === undefined ? {} : { hubCommit: state.hubCommit }),
    updates: { current: state.updates.current },
    chain: { active },
  }
}

/**
 * The projects whose chain a restart would cut in a launch, a handover or a closing: a restart between a task's Done
 * and the next launch pauses that chain. A paused chain is not waited for, nor one waiting for the CI of main — that wait
 * is in the state database and survives the restart, and the CI may be the very run that rebuilds this service. Limit
 * holds without a current task or closing are also not waited for when their reset is more than a minute away, or
 * unknown for a model's week. The service checks it before an update; the update process asks `/api/state` before a rebuild.
 */
export function busyChains(active: readonly ActiveChain[], now: Date): string[] {
  return active
    .filter((chain) => {
      if (chain.paused) return false
      const { current } = chain
      if (current === null && chain.ciWait !== undefined && chain.ciWait.local !== true) return false
      if (current === null && chain.closing === undefined) {
        const distant = (until: string) => Date.parse(until) - now.getTime() > 60_000
        if (chain.limitUntil !== undefined && distant(chain.limitUntil)) return false
        if (chain.modelWeek !== undefined && (chain.modelWeek.until === null || distant(chain.modelWeek.until))) return false
      }
      return current === null || current.sessionId === null || current.starting !== undefined || chain.closing !== undefined
    })
    .map((chain) => chain.project)
}
