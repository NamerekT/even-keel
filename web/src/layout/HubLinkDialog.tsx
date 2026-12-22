import { useEffect, useId, useRef, useState } from 'react'
import type { AccountEntry } from '../../../src/account/model.js'
import { accountName } from '../accountName.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { sameEmail } from '../machineSignIn.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { CheckIcon } from '../ui/icons.js'
import { useWindowExit } from '../ui/windowExit.js'
import { AgentIcon, type Send } from './accountParts.js'
import '../tools/addPackage.css'
import './accountAdd.css'

/** What a machine's row needs to link its folder to a hub account by hand (EKR-170). */
export interface HubLink {
  /** The hub's account the folder is linked to by hand; `null` — none. */
  linked: AccountEntry | null
  /** The key of the hub's account the folder runs now, linked or found by the machine (`MachineAccounts.hubFolders`); `null` — none. */
  now: string | null
  /** The hub's accounts. */
  hub: AccountEntry[]
}

/**
 * The option the window opens on (EKR-176): the hub account the folder runs now, else the one of its agent named as
 * the folder is, else none — never simply the first, which would read as the account the folder runs.
 */
export function hubLinkPick(entry: AccountEntry, options: ReadonlyArray<{ entry: AccountEntry; other: boolean }>, now: string | null): string | null {
  const open = options.filter((each) => !each.other).map((each) => each.entry)
  const running = open.find((each) => each.key === now)
  if (running !== undefined) return running.key
  return entry.name === null ? null : open.find((each) => each.name === entry.name)?.key ?? null
}

/** The hub accounts a machine's folder may link to: of its agent, each with why not when both e-mails are known and differ. */
export function hubLinkOptions(entry: AccountEntry, hub: readonly AccountEntry[]): Array<{ entry: AccountEntry; other: boolean }> {
  const email = entry.status?.email ?? null
  return hub.filter((each) => each.agent === entry.agent).map((each) => {
    const theirs = each.status?.email ?? null
    return { entry: each, other: email !== null && theirs !== null && !sameEmail(email, theirs) }
  })
}

/** The window to pick the hub account a machine's folder runs (EKR-170, `docs/machines/pool.md`, "A link by hand"). */
export function HubLinkDialog({ entry, title, link, route, sending, onClose }: {
  entry: AccountEntry
  title: string
  link: HubLink
  /** The machine row's (`MachineRows.route`): the command goes to the machine, its refusal shows here (EKR-168). */
  route: (send: Send) => Send
  sending: boolean
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const group = useId()
  const options = hubLinkOptions(entry, link.hub)
  const [picked, setPicked] = useState(() => hubLinkPick(entry, options, link.now))
  const { send, sending: own, failure } = useCommand()
  const busy = sending || own
  useWindowExit(dialog)
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} className="add-package add-package--narrow" aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <form className="add-package__frame" onSubmit={(event) => {
        event.preventDefault()
        if (picked !== null) void route(send)('account/link', { account: entry.key, hub: picked }).then((ok) => { if (ok) onClose() })
      }}>
        <header className="add-package__head"><h2 id={heading} className="add-package__title">{title}</h2></header>
        <div className="add-package__body">
          <p className="add-package__lead">{t.account.hubLink.hint}</p>
          {options.length === 0 ? <p className="add-package__lead">{t.account.hubLink.none}</p>
            : <fieldset className="add-package__field">
              <legend className="add-package__label add-package__legend">{t.account.hubLink.pick}</legend>
              <div className="account-add__ways">
                {options.map(({ entry: each, other }) => (
                  <label key={each.key} className="account-add__way" aria-disabled={other}>
                    <input type="radio" name={group} value={each.key} checked={picked === each.key} disabled={other}
                      onChange={() => setPicked(each.key)} />
                    <span className="account-add__way-icon"><AgentIcon agent={each.agent} /></span>
                    <span className="account-add__way-title">{accountName(each, link.hub)}
                      {each.key === link.now && <span className="tag">{t.account.hubLink.now}</span>}</span>
                    <span className="account-add__way-check"><CheckIcon /></span>
                    <span className="account-add__way-gets">{other ? t.account.hubLink.otherSignIn : (each.status?.email ?? each.key)}</span>
                  </label>
                ))}
              </div>
            </fieldset>}
        </div>
        <DialogFailure>{failure !== null && say(failure)}</DialogFailure>
        <footer className="add-package__foot">
          <span className="add-package__spacer" />
          <button type="button" className="button" onClick={onClose} disabled={busy}>{t.common.cancel}</button>
          <button type="submit" className="button button--primary" disabled={busy || picked === null}>{t.account.hubLink.submit}</button>
        </footer>
      </form>
    </dialog>
  )
}
