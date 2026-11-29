import { useSyncExternalStore } from 'react'
import type { EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { logbookOffer, type LogbookOffer } from './packageView.js'

/** The projects whose logbook offer was dismissed, in this browser (as the import offers' dismissals). */
const DISMISSED_KEY = 'even-keel.packages.logbook'
const listeners = new Set<() => void>()
let dismissed: readonly string[] = read()

function read(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((each): each is string => typeof each === 'string') : []
  } catch {
    return []
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function dismissLogbook(project: string): void {
  if (dismissed.includes(project)) return
  dismissed = [...dismissed, project]
  localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed))
  for (const listener of listeners) listener()
}

/** The project's logbook offer while it has more than one machine of its pool, the package is off and the offer stands. */
export function useLogbookOffer(state: Pick<EvenKeelState, 'packages' | 'pools'>, project: string): LogbookOffer | null {
  const gone = useSyncExternalStore(subscribe, () => dismissed)
  return logbookOffer(state.packages, project, state.pools?.[project]?.length ?? 1, gone.includes(project))
}

/**
 * The offer asked first when the project's packages open (BTN-1783): "Add" turns the installed package on or opens the
 * add dialog on Even Keel's plugin (`onPlugin`), "Not now" dismisses it for the project.
 */
export function LogbookOfferDialog({ project, offer, onPlugin, onClose }: { project: string; offer: LogbookOffer; onPlugin: (plugin: string) => void; onClose: () => void }) {
  const { send, sending, failure } = useCommand()
  const add = async () => {
    if (offer.plugin !== null) return onPlugin(offer.plugin)
    if (await send('packages/project', { project, name: offer.name, choice: 'on' })) onClose()
  }
  return (
    <ConfirmDialog
      title={t.packages.logbookOffer.title}
      question={t.packages.logbookOffer.question}
      confirm={t.packages.logbookOffer.add}
      cancel={t.packages.logbookOffer.later}
      busy={sending}
      safe
      {...(failure !== null && { failure: say(failure) })}
      onConfirm={() => void add()}
      onClose={() => {
        dismissLogbook(project)
        onClose()
      }}
    />
  )
}
