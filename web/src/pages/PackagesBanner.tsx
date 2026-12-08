import type { PackagesChange, SessionView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Tipped } from '../ui/Tipped.js'
import { ComposerBanner } from './ComposerBanner.js'

interface Props {
  project: string
  task: string
  session: SessionView
  change: PackagesChange
  onClose: () => void
}

/**
 * "Project packages changed" over the chat's field (BTN-2041): the session keeps the packages it started with, and
 * "Reconnect" resumes it with the current ones. Not mid-turn; a turn that ended on its own background command counts as ended.
 */
export function PackagesBanner({ project, task, session, change, onClose }: Props) {
  const reconnect = useCommand()
  const held = session.ask !== null ? t.session.packages.asking : session.lamp === 'working' && session.background == null ? t.session.packages.busy : null
  const button = (
    <button
      type="button"
      className="button button--small"
      disabled={held !== null || reconnect.sending}
      onClick={() => void reconnect.send('session/reconnect', { project, task, sessionId: session.sessionId })}
    >
      {t.session.packages.reconnect}
    </button>
  )
  return (
    <ComposerBanner
      tone={reconnect.failure === null ? 'note' : 'error'}
      tip={reconnect.failure === null ? changeTip(change) : undefined}
      actions={held === null ? button : <Tipped inline tip={held}>{button}</Tipped>}
      closeTip={t.session.packages.close}
      onClose={onClose}
    >
      {reconnect.failure === null ? t.session.packages.title : say(reconnect.failure)}
    </ComposerBanner>
  )
}

export function changeTip(change: PackagesChange): string {
  return [
    ...(change.added.length > 0 ? [t.session.packages.added(change.added.join(', '))] : []),
    ...(change.removed.length > 0 ? [t.session.packages.removed(change.removed.join(', '))] : []),
    t.session.packages.hint,
  ].join(' ')
}
