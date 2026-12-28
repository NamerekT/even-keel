import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { loginBlockNotice, removeProblem, renewBlock, type AccountEntry, type AccountView } from '../../../src/account/model.js'
import { COPILOT } from '../../../src/copilot/name.js'
import type { Notice } from '../../../src/notice/notice.js'
import { accountName } from '../accountName.js'
import { paysPerToken } from '../accounts.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOpenSignIn } from '../signin/open.js'
import { HUB_PLACE } from '../signin/target.js'
import { fixLabel, useFix } from '../pages/FixButtons.js'
import { noticeFixOf } from '../pages/noticeFix.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { standBeside } from '../ui/keepBeside.js'
import { usePopoverMenu } from '../ui/usePopoverMenu.js'
import { useWindowExit } from '../ui/windowExit.js'
import { rolesOf } from './AccountRoles.js'
import { removeQuestion, type Send } from './accountParts.js'
import { HubLinkDialog, type HubLink } from './HubLinkDialog.js'
import { ManagementKeyDialog } from './ManagementKeyDialog.js'
import { keyWord } from './keyWord.js'
import { useNarrow } from './useNarrow.js'

interface Props {
  entry: AccountEntry
  view: AccountView
  sending: boolean
  send: Send
  children: ReactNode
  fresh?: boolean
  /** Items before the roles, rendered only while the menu is open. */
  head?: ReactNode
  /** More classes of the row (a machine's view). */
  className?: string
  /** Why no item acts now, at the menu's head (a machine off the link, BTN-1584). */
  off?: string
  /** Why Even Keel can not move to the account besides its own problems (`rolesOf`). */
  switchOff?: Notice
  /**
   * A machine's row (`MachineRows.route`): a window's command goes to the machine through it. A problem there is of the
   * machine's settings, so no button opens the hub's (EKR-168).
   */
  route?: (send: Send) => Send
  /** A machine elsewhere's row: its machine and its folder there, where "Sign in again" goes. */
  signOn?: string
  signFolder?: string
  /** A machine elsewhere's folder: its link to a hub account by hand (EKR-170). */
  link?: HubLink
  /** The limit resets a phone's row does not show itself (`useRowResets`). */
  resets?: { label: string; pick: () => void }
}

const asIs = (send: Send): Send => send

/** A real button covers the row; the independent details sit above it, never inside another button. */
export function AccountRowMenu({ entry, view, sending, send, children, fresh = false, head, className = '', off, switchOff, route, signOn, signFolder, link, resets }: Props) {
  const clickX = useRef<number | undefined>(undefined)
  const { open, setOpen, root, button, menu, onKeyDown } = usePopoverMenu<HTMLUListElement>(
    (element, at) => placeRowMenu(element, at, clickX.current),
  )
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [managing, setManaging] = useState(false)
  const [linking, setLinking] = useState(false)
  const openSignIn = useOpenSignIn()
  const liveState = useLive().state
  const name = accountName(entry, view.accounts)
  const roles = rolesOf(entry, view, send, switchOff)
  const held = roles.filter((role) => role.held)
  const blocked = off !== undefined
  const problem = removeProblem(view, entry.key)
  const found = problem === undefined || entry.removing ? null : noticeFixOf(problem)
  const fix = found?.to === 'shared' && route === undefined ? found : null
  // An account Even Keel can not move to may still serve a project: its settings, where the notice says to go (EKR-156).
  const offered = switchOff === undefined || view.active === entry.key ? null : noticeFixOf(switchOff)
  const elsewhere = offered?.to === 'project' && offered.project !== undefined ? { fix: offered, project: offered.project } : null
  const go = useFix()
  const pick = (action: () => void) => { setOpen(false); action() }
  // Beside the advice to add the account on the hub first, when Even Keel can not move to it (EKR-170); else after "Rename".
  const linkBeside = link !== undefined && link.linked === null && switchOff?.code === 'machines.accountNotOnHub'
  // "Sign in again" (BTN-2599): a subscription signed in a browser, to move it between the full sign-in and a long token
  // or to sign in anew. A machine's row signs in on its machine, the hub's on the hub.
  const signAgain = !entry.removing && !paysPerToken(entry) && entry.cloud === undefined && entry.agent !== COPILOT && (route === undefined || signOn !== undefined)
  const renewHeld = signOn === undefined ? renewBlock(view, entry.key) : null
  const signBlocked = blocked || renewHeld !== null || (signOn === undefined ? view.login !== null : liveState?.machineSignIns?.find((each) => each.machine === signOn)?.login != null)
  const linkItem = link === undefined ? null : <li role="none"><button type="button" role="menuitem" className="roles__offer" aria-disabled={sending}
    onClick={() => {
      if (sending) return
      if (link.linked === null) pick(() => setLinking(true))
      else pick(() => void send('account/unlink', { account: entry.key }))
    }}>{link.linked === null ? t.account.hubLink.action : t.account.hubLink.unlink(accountName(link.linked, link.hub))}</button></li>
  const toggleMenu = (event: MouseEvent<HTMLElement>) => {
    clickX.current = event.detail === 0 ? undefined : event.clientX
    setOpen(!open)
  }

  return (
    <div ref={root} className={`account-row${held.length === 0 ? ' account-row--unused' : ''}${fresh ? ' account-row--fresh' : ''}${className === '' ? '' : ` ${className}`}`}
      onClick={(event) => {
        if (sending || (event.target as HTMLElement).closest('button, a, input, dialog, [role="menu"], .account-detail, .account-shared, .account-overage-warning, .account-problem, .limit-resets__pop')) return
        toggleMenu(event)
      }}>
      <button ref={button} type="button" className="account-row__button"
        aria-label={t.account.more(name)} aria-haspopup="menu" aria-expanded={open}
        disabled={sending} onClick={toggleMenu} />
      {children}
      <ul ref={menu} popover="manual" role="menu" className="roles__menu account-row__menu" onKeyDown={onKeyDown}>
        {open && <>
          {head}
          {blocked && <li role="none" className="account-row__menu-off">{off}</li>}
          <li role="none" className="account-row__menu-title">{t.account.usedByLabel}</li>
          {roles.map((role) => (
            <li key={role.label} role="none">
              <button type="button" role="menuitemcheckbox" aria-checked={role.held}
                aria-disabled={sending || blocked || (!role.held && role.problem !== undefined)}
                className="roles__offer" onClick={() => {
                  if (sending || blocked || role.held || role.problem !== undefined) return
                  pick(() => void role.pick())
                }}>
                <span className="roles__label"><role.icon />{role.label}{role.held && <span className="account-row__check">✓</span>}</span>
                {!role.held && (role.problem === undefined ? <span className="roles__aside">{role.note}</span> : <span className="roles__why">{say(role.problem)}</span>)}
              </button>
            </li>
          ))}
          {held.length === 0 && <li role="none" className="roles__here">✓ {entry.spare === true ? t.account.rolesSpare : t.account.rolesNone}</li>}
          {elsewhere !== null && <li role="none"><button type="button" role="menuitem" className="roles__offer"
            onClick={() => pick(() => go(elsewhere.fix, elsewhere.project))}>{fixLabel(elsewhere.fix)}</button></li>}
          {linkBeside && linkItem}
          <li role="separator" className="account-row__separator" />
          {resets !== undefined && <NarrowResets label={resets.label} onPick={() => pick(resets.pick)} />}
          <li role="none"><button type="button" role="menuitem" className="roles__offer" aria-disabled={blocked}
            onClick={() => { if (!blocked) pick(() => setRenaming(true)) }}>{t.account.renameAction}</button></li>
          {!linkBeside && linkItem}
          {signAgain && <li role="none"><button type="button" role="menuitem" className="roles__offer" aria-disabled={signBlocked}
            onClick={() => { if (!signBlocked) pick(() => openSignIn({ on: signOn ?? HUB_PLACE, agent: entry.agent, folder: signFolder ?? entry.key, account: name })) }}>
            {t.account.signAgain}{renewHeld !== null && <span className="roles__why">{say(loginBlockNotice(renewHeld))}</span>}
          </button></li>}
          {entry.keyReplaceable === true && !entry.removing && <li role="none"><button type="button" role="menuitem" className="roles__offer" aria-disabled={blocked}
            onClick={() => { if (!blocked) pick(() => openSignIn({ on: signOn ?? HUB_PLACE, agent: entry.agent, folder: signFolder ?? entry.key, account: name, ...(entry.longToken !== undefined && { sign: 'token' }) })) }}>{t.account.replaceKey[keyWord(entry)]}</button></li>}
          {entry.remoteOff === true && !entry.removing && <li role="none"><button type="button" role="menuitem" className="roles__offer" title={t.account.enableRemoteNote}
            aria-disabled={sending} onClick={() => { if (!sending) pick(() => void send('account/remote', { account: entry.key })) }}>
            {t.account.enableRemote}
          </button></li>}
          {entry.managementKey !== undefined && !entry.removing && <li role="none"><button type="button" role="menuitem" className="roles__offer"
            onClick={() => pick(() => setManaging(true))}>{t.account.managementKeyAction}</button></li>}
          <li role="none"><button type="button" role="menuitem" className="roles__offer account-row__remove"
            aria-disabled={blocked || problem !== undefined || entry.removing}
            onClick={() => { if (!blocked && problem === undefined && !entry.removing) pick(() => setRemoving(true)) }}>
            {t.common.remove}{problem !== undefined && <span className="roles__why">{say(problem)}</span>}
          </button></li>
          {fix !== null && <li role="none"><button type="button" role="menuitem" className="roles__offer"
            onClick={() => pick(() => go(fix, null))}>{fixLabel(fix)}</button></li>}
        </>}
      </ul>
      {renaming && <RenameAccount entry={entry} name={name} route={route ?? asIs} sending={sending} onClose={() => { setRenaming(false); button.current?.focus() }} />}
      {linking && link !== undefined && <HubLinkDialog entry={entry} title={t.account.hubLink.action} link={link} route={route ?? asIs} sending={sending}
        onClose={() => { setLinking(false); button.current?.focus() }} />}
      {managing && <ManagementKeyDialog entry={entry} title={name} onClose={() => { setManaging(false); button.current?.focus() }} />}
      {removing && <RemoveAccount entry={entry} name={name} route={route ?? asIs} sending={sending} onClose={() => { setRemoving(false); button.current?.focus() }} />}
    </div>
  )
}

/** A wide row has the line of its own under the name. */
function NarrowResets({ label, onPick }: { label: string; onPick: () => void }) {
  if (!useNarrow()) return null
  return <li role="none"><button type="button" role="menuitem" className="roles__offer" onClick={onPick}>{label}</button></li>
}

interface WindowProps {
  entry: AccountEntry
  name: string
  route: (send: Send) => Send
  sending: boolean
  onClose: () => void
}

/** Its own command, so a refusal shows in the window, not under the page's head behind it, and is gone in its next opening (EKR-168). */
function RemoveAccount({ entry, name, route, sending, onClose }: WindowProps) {
  const { send, sending: own, failure } = useCommand()
  return <ConfirmDialog title={name} question={removeQuestion(entry)} confirm={t.common.remove} cancel={t.account.keep}
    busy={sending || own} failure={failure === null ? undefined : say(failure)} onClose={onClose}
    onConfirm={() => void route(send)('account/remove', { account: entry.key }).then((ok) => { if (ok) onClose() })} />
}

function placeRowMenu(element: HTMLElement, at: DOMRect, clickX?: number) {
  const edge = 8
  element.style.left = `${Math.max(edge, Math.min(clickX ?? at.left + at.width / 3, window.innerWidth - element.offsetWidth - edge))}px`
  standBeside(element, at)
}

function RenameAccount({ entry, name, route, sending, onClose }: WindowProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [text, setText] = useState(entry.name ?? '')
  const { send, sending: own, failure } = useCommand()
  const busy = sending || own
  useWindowExit(dialog)
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} className="add-package add-package--narrow" aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <form className="add-package__frame" onSubmit={(event) => {
        event.preventDefault()
        void route(send)('account/name', { account: entry.key, name: text.trim() }).then((ok) => { if (ok) onClose() })
      }}>
        <header className="add-package__head"><h2 id={heading} className="add-package__title">{t.account.renameAction}</h2></header>
        <div className="add-package__body">
          <label className="account-rename">{t.account.keyName}
            <input autoFocus className="account__input" autoComplete="off" maxLength={80} value={text} placeholder={name} onChange={(event) => setText(event.target.value)} />
          </label>
        </div>
        <DialogFailure>{failure !== null && say(failure)}</DialogFailure>
        <footer className="add-package__foot">
          <span className="add-package__spacer" />
          <button type="button" className="button" onClick={onClose} disabled={busy}>{t.common.cancel}</button>
          <button type="submit" className="button button--primary" disabled={busy}>{t.common.apply}</button>
        </footer>
      </form>
    </dialog>
  )
}
