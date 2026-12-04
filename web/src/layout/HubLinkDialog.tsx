import { useEffect, useId, useRef, useState } from 'react'
import type { AccountEntry } from '../../../src/account/model.js'
import { accountName } from '../accountName.js'
import { t } from '../i18n/index.js'
import { sameEmail } from '../machineSignIn.js'
import { CheckIcon } from '../ui/icons.js'
import { AgentIcon, type Send } from './accountParts.js'
import '../tools/addPackage.css'
import './accountAdd.css'

/** What a machine's row needs to link its folder to a hub account by hand (EKR-170). */
export interface HubLink {
  /** The hub's account the folder is linked to by hand; `null` — none. */
  linked: AccountEntry | null
  /** The hub's accounts. */
  hub: AccountEntry[]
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
export function HubLinkDialog({ entry, title, link, send, sending, onClose }: {
  entry: AccountEntry
  title: string
  link: HubLink
  send: Send
  sending: boolean
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const group = useId()
  const options = hubLinkOptions(entry, link.hub)
  const [picked, setPicked] = useState(options.find((each) => !each.other)?.entry.key ?? null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return (
    <dialog ref={dialog} className="add-package add-package--narrow" aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <form className="add-package__frame" onSubmit={(event) => {
        event.preventDefault()
        if (picked !== null) void send('account/link', { account: entry.key, hub: picked }).then((ok) => { if (ok) onClose() })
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
                    <span className="account-add__way-title">{accountName(each, link.hub)}</span>
                    <span className="account-add__way-check"><CheckIcon /></span>
                    <span className="account-add__way-gets">{other ? t.account.hubLink.otherSignIn : (each.status?.email ?? each.key)}</span>
                  </label>
                ))}
              </div>
            </fieldset>}
        </div>
        <footer className="add-package__foot">
          <span className="add-package__spacer" />
          <button type="button" className="button" onClick={onClose} disabled={sending}>{t.common.cancel}</button>
          <button type="submit" className="button button--primary" disabled={sending || picked === null}>{t.account.hubLink.submit}</button>
        </footer>
      </form>
    </dialog>
  )
}
