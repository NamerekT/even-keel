import type { ReactNode } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { PackagesView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand, useLanding } from '../live/useCommand.js'
import './browserOffer.css'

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

/** The browser is new and may still change: every place that turns its package on says so. Nothing for another package. */
export function BrowserPreviewTag({ name }: { name: string }) {
  const { state } = useLive()
  return name === `${BROWSER_PLUGIN}@${state?.packages?.marketplace?.name}` ? <span className="tag cap-mid">{t.packages.preview}</span> : null
}

/** Why the machine has no browser that starts; the notices themselves are worded for the list of packages. */
export function engineDetail(cause: Notice | undefined): string | undefined {
  const words = t.session.chat.live.engine
  switch (cause?.code) {
    // `installing` is what the button says already.
    case undefined:
    case 'browser.installing':
      return undefined
    case 'browser.offline':
      return words.offline
    case 'browser.installFailed':
      return words.failed
    case 'browser.noLibraries':
      return words.libraries(cause.params.library, cause.params.command)
    default:
      return say(cause!)
  }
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
      <span className="browser-switch">
        <button type="button" className="button button--small" disabled={landing.on} aria-busy={landing.on || undefined} onClick={() => void turnOn(name)}>
          {t.session.browserOffer.turnOn}
        </button>
        <BrowserPreviewTag name={name} />
      </span>
    ),
  }
}
