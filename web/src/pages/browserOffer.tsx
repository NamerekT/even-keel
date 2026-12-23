import type { ReactNode } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { PackagesView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { useCommand, useLanding } from '../live/useCommand.js'

/** Even Keel's own plugin that gives the sessions a browser (`docs/browser.md`). */
const BROWSER_PLUGIN = 'browser'
/** The package shows as on within this after the service took the press. */
const TURN_ON_MS = 15_000

/** The browser package in the project; `null` — this Even Keel has no such package, or it is being removed. */
export function browserPackage(view: PackagesView | undefined, project: string | undefined): { name: string; enabled: boolean } | null {
  if (view === undefined || project === undefined) return null
  const name = `${BROWSER_PLUGIN}@${view.marketplace?.name}`
  const cell = view.projects[project]?.cells[name]
  if (cell === undefined || view.packages.find((each) => each.name === name)?.removed !== false) return null
  return { name, enabled: cell.enabled }
}

/**
 * The button that turns the browser on in this project alone, for every place that offers it; `t.session.browserOffer.download`
 * stands beside it. It stays shut from the press until `shown`, what the place shows, changes. `onTaken` — the service took it.
 */
export function useBrowserSwitch(project: string, shown: string, onTaken?: () => void): { button: (name: string) => ReactNode; failure: Notice | null } {
  const { send, failure } = useCommand()
  const landing = useLanding(shown, TURN_ON_MS)
  const turnOn = async (name: string) => {
    if (await landing.land(() => send('packages/project', { project, name, choice: 'on' }))) onTaken?.()
  }
  return {
    failure,
    button: (name) => (
      <button type="button" className="button button--small" disabled={landing.on} aria-busy={landing.on || undefined} onClick={() => void turnOn(name)}>
        {t.session.browserOffer.turnOn}
      </button>
    ),
  }
}
