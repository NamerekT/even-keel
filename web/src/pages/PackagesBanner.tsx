import type { PackagesChange, SessionView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Tipped } from '../ui/Tipped.js'
import { ComposerBanner } from './ComposerBanner.js'

interface Props {
  /** The server's command of "Reconnect" and its body: a task's session's or a project chat's. */
  command: 'session/reconnect' | 'chats/reconnect'
  body: Record<string, unknown>
  session: SessionView
  change: PackagesChange
  onClose: () => void
  /** The session went on with the current packages: a project chat reads its card again, its session id may be new. */
  onDone?: () => void
}

/**
 * "Project packages changed" over the field of a task's chat (BTN-2041) or a project chat (BTN-2044): the session keeps
 * the packages it started with, and "Reconnect" resumes it with the current ones. Not mid-turn; a turn that ended on its
 * own background command counts as ended.
 */
export function PackagesBanner({ command, body, session, change, onClose, onDone }: Props) {
  const reconnect = useCommand()
  const held = session.ask !== null ? t.session.packages.asking : session.lamp === 'working' && session.background == null ? t.session.packages.busy : null
  const press = async () => {
    if (await reconnect.send(command, { ...body, sessionId: session.sessionId })) onDone?.()
  }
  const button = (
    <button
      type="button"
      className="button button--small"
      disabled={held !== null || reconnect.sending}
      onClick={() => void press()}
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
