import { useEffect } from 'react'
import { useLivePart } from '../live/context.js'
import { browserPackage } from './browserOffer.js'
import { tabWays, useTabHost } from './liveTabs.js'

/** Sooner than the browser closes for having stood without a tab (`IDLE_MS` of `src/browser/host.ts`). */
const AGAIN_MS = 10 * 60_000
const LOOK_MS = 60_000

/** By session: when its browser was last asked to be ready. */
const askedAt = new Map<string, number>()

/** While the page shows an HTML file of a chat, the session's browser stands ready for the press (BTN-2476). Nobody is told how it goes. */
export function WarmBrowser(): null {
  const host = useTabHost()
  const packages = useLivePart((state) => state?.packages)
  const session = host !== null && browserPackage(packages, host.project)?.enabled === true ? host.session : ''
  useEffect(() => {
    if (session === '') return
    const ask = () => {
      if (document.visibilityState === 'hidden' || Date.now() - (askedAt.get(session) ?? -Infinity) < AGAIN_MS) return
      askedAt.set(session, Date.now())
      tabWays.warm(session).catch(() => {})
    }
    ask()
    const timer = setInterval(ask, LOOK_MS)
    return () => clearInterval(timer)
  }, [session])
  return null
}
