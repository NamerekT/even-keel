import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { freshKeys } from '../accountAdd.js'
import { withSignIn, type SignTarget } from './target.js'

/** `--motion-mark` in styles.css: the glow of a new account's card. */
const GLOW_MS = 1600
/** A mark the list did not pick up by then (the window closed over another page) is dropped. */
const ARRIVAL_MS = 20_000

let arrival: { before: Set<string>; until: number } | null = null

/** The accounts not in `before` came by the window just now. */
export function markArrival(before: readonly string[]): void {
  arrival = { before: new Set(before), until: Date.now() + ARRIVAL_MS }
}

/** The accounts of `keys` added by the window just now, for the list to light up once. */
export function useFreshAccounts(keys: string[]): string[] {
  const fresh = arrival !== null && Date.now() < arrival.until ? freshKeys(arrival.before, keys) : []
  const seen = fresh.join(' ')
  useEffect(() => {
    if (seen === '') return
    const timer = setTimeout(() => (arrival = null), GLOW_MS)
    return () => clearTimeout(timer)
  }, [seen])
  return fresh
}

/**
 * The one way into the sign-in window (BTN-2599), over the current page: the button tells what it knows. A step with one
 * way starts its sign-in by itself (`start`).
 */
export function useOpenSignIn(): (target: SignTarget) => void {
  const location = useLocation()
  const navigate = useNavigate()
  return (target) => void navigate({ pathname: location.pathname, search: withSignIn(location.search, target), hash: location.hash }, { state: { adding: 1, start: true } })
}
