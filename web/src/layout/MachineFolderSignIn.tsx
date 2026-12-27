import { useEffect, useId, useRef, useState } from 'react'
import { agentLabel } from '../accountName.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { loginAccess, type FolderWay } from '../machineSignIn.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CloseIcon, KeyIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { AgentIcon, type Send } from './accountParts.js'
import { SignIn } from './MachineAccounts.js'
import { useSignInWay } from './SignInWay.js'
import { MachineKeyDialog } from './MachineKey.js'
import { ReplaceKeyDialog } from './ReplaceKeyDialog.js'
import '../tools/addPackage.css'
import './machineAccounts.css'

export interface FolderSignInProps {
  machine: { id: string; name: string; online: boolean }
  agent: string
  /** The machine's signed-out folder. */
  folder: string
  way: FolderWay
  /** The folder is on a long token there itself: it takes a new one in place (BTN-2561). */
  onToken?: boolean
  /** The way the folder signed in by there (BTN-2601); absent — none told. */
  method?: string
  busy: boolean
  /** The agent's name when the machine has no CLI of it. */
  noCli: string | null
  /** The hub's `machines/login`; the removal sends its own command. */
  send: Send
}

/**
 * The end of a machine's signed-out folder's row (BTN-1585): a subscription's "Sign in" there; a key's, a cloud's or a
 * long token's folder says so in place of a browser sign-in, which would put some subscription into it, a key's with
 * "Enter key" beside (BTN-1684), a token's with "Issue a new token" (BTN-2561); one whose way neither the machine nor
 * the hub knows asks it first.
 */
export function FolderSignIn({ machine, agent, folder, way, onToken, method, busy, noCli, send }: FolderSignInProps) {
  const view = t.machinePanel.view
  const [asking, setAsking] = useState<'way' | 'key' | 'token' | 'remove' | null>(null)
  const { signIn, asking: askingWay } = useSignInWay()
  const login = () => signIn(agent, method, (picked) => void send('machines/login', { machine: machine.id, agent, account: folder, ...(picked !== undefined && { method: picked }) }))
  const removal = asking === 'remove' && <RemoveFolder machine={machine.id} folder={folder} way={way} busy={busy} onClose={() => setAsking(null)} />
  // A folder of unknown way may still go instead, from the key's own window.
  const keying = asking === 'key' && (
    <MachineKeyDialog machine={machine} agent={agent} folder={folder} busy={busy} onClose={() => setAsking(null)}
      extra={way === 'unknown' && <button type="button" className="button button--danger" disabled={busy} onClick={() => setAsking('remove')}>{view.keyRemove}</button>} />
  )
  const enter = <button type="button" className="button button--small" disabled={busy || !machine.online} onClick={() => setAsking('key')}>{view.keyEnter}</button>
  if (way === 'subscription') return <><SignIn name={machine.name} online={machine.online} busy={busy} noCli={noCli} onClick={login} />{askingWay}</>
  if (way === 'unknown') {
    return <>
      <SignIn name={machine.name} online={machine.online} busy={busy} noCli={noCli} onClick={() => setAsking('way')} />
      {asking === 'way' && <FolderWayDialog machine={machine.name} agent={agent} folder={folder} busy={busy} onClose={() => setAsking(null)}
        onSubscription={() => { setAsking(null); login() }} onKey={() => setAsking('key')} />}
      {keying}
      {removal}
      {askingWay}
    </>
  }
  const own = way === 'token' && onToken === true
  const issue = <button type="button" className="button button--small" disabled={busy || !machine.online} onClick={() => setAsking('token')}>{t.account.replaceKey.longToken}</button>
  const act = way === 'key' ? enter : own ? issue : null
  const tip = way === 'key' ? view.keyFolderTip(machine.name) : own ? view.tokenOwnTip : view.tokenFolderTip(machine.name)
  return <span className="machine-accounts__end machine-accounts__way">
    <Tipped className="machine-accounts__muted" tip={tip} align="end" focusable>
      {way === 'key' ? view.keyFolder : view.tokenFolder}
    </Tipped>
    {act !== null && (machine.online ? act : <Tipped tip={view.accountsOffline(machine.name)} align="end">{act}</Tipped>)}
    {keying}
    {asking === 'token' && (
      <ReplaceKeyDialog account={folder} word="longToken" machine={machine.id} title={t.addAccount.inWindow.title(agentLabel(agent), folder, machine.name)} onClose={() => setAsking(null)} />
    )}
  </span>
}

/** Its own command, so the machine's refusal shows in the window, not under the page's head behind it (EKR-168). */
function RemoveFolder({ machine, folder, way, busy, onClose }: { machine: string; folder: string; way: FolderWay; busy: boolean; onClose: () => void }) {
  const { send, sending, failure } = useCommand()
  return (
    <ConfirmDialog title={folder} question={way === 'token' ? t.account.removeNow : t.account.removeKeyNow} confirm={t.common.remove} cancel={t.account.keep}
      busy={busy || sending} failure={failure === null ? undefined : say(failure)} onClose={onClose}
      onConfirm={() => void send('machines/account/remove', { machine, account: folder }).then((ok) => { if (ok) onClose() })} />
  )
}

interface WayProps {
  machine: string
  agent: string
  folder: string
  busy: boolean
  onSubscription: () => void
  onKey: () => void
  onClose: () => void
}

/** How a folder the machine finds no sign-in in signs in: a subscription in a browser, or a key entered here. */
function FolderWayDialog({ machine, agent, folder, busy, onSubscription, onKey, onClose }: WayProps) {
  const view = t.machinePanel.view
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
    dialog.current?.querySelector<HTMLElement>('.add-package__kind')?.focus()
  }, [])
  return (
    <dialog ref={dialog} className="add-package" aria-labelledby={heading} {...backdrop}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <div className="add-package__frame">
        <header className="add-package__head">
          <h2 id={heading} className="add-package__title">{view.wayTitle(folder, machine)}</h2>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="add-package__body">
          <p className="add-package__lead">{view.wayLead(machine)}</p>
          <div className="add-package__kinds account-add__providers">
            <button type="button" className="add-package__kind" disabled={busy} onClick={onSubscription}>
              <span className="add-package__kind-icon"><AgentIcon agent={agent} /></span>
              <span className="add-package__kind-title">{t.account.access[loginAccess(agent)]}</span>
              <span className="add-package__kind-desc">{view.waySubscription(machine)}</span>
            </button>
            <button type="button" className="add-package__kind" disabled={busy} onClick={onKey}>
              <span className="add-package__kind-icon"><KeyIcon /></span>
              <span className="add-package__kind-title">{view.wayKey}</span>
              <span className="add-package__kind-desc">{view.wayKeyGets}</span>
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
