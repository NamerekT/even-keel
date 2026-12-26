import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type { EvenKeelState } from '../../../src/state.js'
import { liveActions, type LiveActions } from './actions.js'
import { activity } from './activity.js'
import type { LiveSnapshot, LiveSource } from './connection.js'

const LiveContext = createContext<LiveSource | null>(null)

export function LiveProvider({ source, children }: { source: LiveSource; children: ReactNode }) {
  return <LiveContext.Provider value={source}>{children}</LiveContext.Provider>
}

/** The live snapshot and the source's actions, the person's own waits on the top bar (`liveActions`). */
export function useLive(): LiveSnapshot & LiveActions {
  const { source, subscribe } = useSource()
  const snapshot = useSyncExternalStore(subscribe, () => source.snapshot())
  return { ...snapshot, ...liveActions(source, activity) }
}

/**
 * One part of the state, for a component drawn many times over: it renders again only when that part changed (EKR-255).
 * `select` gives the part as it stands in the state, not a new object: a part no patch names keeps its identity.
 */
export function useLivePart<T>(select: (state: EvenKeelState | null) => T): T {
  const { source, subscribe } = useSource()
  return useSyncExternalStore(subscribe, () => select(source.snapshot().state))
}

/** The source's actions alone: the component is not drawn by the state's changes. */
export function useActions(): LiveActions {
  const { source } = useSource()
  return useMemo(() => liveActions(source, activity), [source])
}

function useSource() {
  const source = useContext(LiveContext)
  if (source === null) throw new Error('useLive needs a LiveProvider')
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source])
  return { source, subscribe }
}

/**
 * The models of the runs their accounts lack (`state.missingModels`, BTN-2042); `undefined` — none known, or no live
 * source above (a run label outside the app's page).
 */
export function useMissingModels(): Record<string, string[]> | undefined {
  const source = useContext(LiveContext)
  const subscribe = useCallback((listener: () => void) => source?.subscribe(listener) ?? (() => {}), [source])
  const read = () => source?.snapshot().state?.missingModels
  return useSyncExternalStore(subscribe, read, read)
}
