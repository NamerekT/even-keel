import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import type { FolderWay } from '../machineSignIn.js'
import { useOpenSignIn } from '../signin/open.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { Tipped } from '../ui/Tipped.js'
import { SignIn } from './MachineAccounts.js'
import './machineAccounts.css'

export interface FolderSignInProps {
  machine: { id: string; name: string; online: boolean }
  agent: string
  /** The machine's signed-out folder. */
  folder: string
  way: FolderWay
  /** The folder is on a long token there itself: it takes a new one in place (BTN-2561). */
  onToken?: boolean
  /** The account as the row names it, for the window's title. */
  account?: string
  busy: boolean
}

/**
 * The end of a machine's signed-out folder's row (BTN-1585): "Sign in" of a subscription's folder and of one whose way
 * neither the machine nor the hub knows; a key's, a cloud's or a long token's folder says so in place of a browser
 * sign-in, which would put some subscription into it, a key's with "Enter key" beside (BTN-1684), a token's with "Issue
 * a new token" (BTN-2561). Each opens the sign-in window on the folder.
 */
export function FolderSignIn({ machine, agent, folder, way, onToken, account, busy }: FolderSignInProps) {
  const view = t.machinePanel.view
  const open = useOpenSignIn()
  const at = { on: machine.id, agent, folder, account: account ?? folder }
  if (way === 'subscription' || way === 'unknown') return <SignIn name={machine.name} online={machine.online} busy={busy} onClick={() => open(at)} />
  const own = way === 'token' && onToken === true
  const enter = <button type="button" className="button button--small" disabled={busy || !machine.online} onClick={() => open(at)}>{view.keyEnter}</button>
  const issue = <button type="button" className="button button--small" disabled={busy || !machine.online} onClick={() => open({ ...at, sign: 'token' })}>{t.account.replaceKey.longToken}</button>
  const act = way === 'key' ? enter : own ? issue : null
  const tip = way === 'key' ? view.keyFolderTip(machine.name) : own ? view.tokenOwnTip : view.tokenFolderTip(machine.name)
  return <span className="machine-accounts__end machine-accounts__way">
    <Tipped className="machine-accounts__muted" tip={tip} align="end" focusable>
      {way === 'key' ? view.keyFolder : view.tokenFolder}
    </Tipped>
    {act !== null && (machine.online ? act : <Tipped tip={view.accountsOffline(machine.name)} align="end">{act}</Tipped>)}
  </span>
}

/** Its own command, so the machine's refusal shows in the window, not under the page's head behind it (EKR-168). */
export function RemoveFolder({ machine, folder, way, busy, onClose }: { machine: string; folder: string; way: FolderWay; busy: boolean; onClose: () => void }) {
  const { send, sending, failure } = useCommand()
  return (
    <ConfirmDialog title={folder} question={way === 'token' ? t.account.removeNow : t.account.removeKeyNow} confirm={t.common.remove} cancel={t.account.keep}
      busy={busy || sending} failure={failure === null ? undefined : say(failure)} onClose={onClose}
      onConfirm={() => void send('machines/account/remove', { machine, account: folder }).then((ok) => { if (ok) onClose() })} />
  )
}
