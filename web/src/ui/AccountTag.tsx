import type { EvenKeelState } from '../../../src/state.js'
import { accountName, accountOf, folderAccount, type FolderPlace } from '../accountName.js'
import { entrySlot } from '../accounts.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { tokenTip } from '../longToken.js'
import { seriesStyle } from './series.js'

/**
 * The account a session ran on, by its folder key or e-mail: a pill in the account's colour with its name (`accountName`),
 * the key and e-mail in the tip. One no longer listed shows the e-mail's name part. `muted` — a neutral pill, the account's
 * colour only in its dot (a cold chat's card, BTN-1493). `out` — red, its folder signed out under a session that waits
 * for it (BTN-2024). `folder` — the session's folder on its machine, named in place of `account` (BTN-2116).
 */
export function AccountTag({ account, agent, folder, muted = false, out = false }: { account: string | null | undefined; agent?: string; folder?: FolderPlace; muted?: boolean; out?: boolean }) {
  const label = useAccountLabel(account, agent, folder)
  if (label === null) return null
  return (
    <span className={out ? 'account-tag account-tag--out' : muted ? 'account-tag account-tag--muted' : 'account-tag'} style={out ? undefined : seriesStyle(label.slot)} title={label.tip}>
      <span className="account-tag__name">{label.name}</span>
    </span>
  )
}

function folderLook(state: EvenKeelState | null | undefined, folder: FolderPlace): { name: string; tip: string; slot: number | null } {
  const { name, email, entry, token } = folderAccount(state, folder)
  const tip = [t.session.account(folder.account), ...(email === null || email === folder.account ? [] : [t.session.accountEmail(email)]), ...(token === undefined ? [] : [token])].join('\n')
  return { name, tip, slot: entry === undefined ? null : entrySlot(state!.account, entry) }
}

/**
 * What `AccountTag` shows, for a place that names the account as plain text (a chat card's strip, BTN-2069). `folder` —
 * the account is a folder on its machine, named in place of `account`.
 */
export function useAccountLabel(account: string | null | undefined, agent?: string, folder?: FolderPlace): { name: string; tip: string; slot: number | null } | null {
  const { state } = useLive()
  if (folder !== undefined) return folderLook(state, folder)
  if (account == null) return null
  const view = state?.account
  const entry = accountOf(view, account, agent)
  const at = account.lastIndexOf('@')
  const name = entry === undefined ? (at > 0 ? account.slice(0, at) : account) : accountName(entry, view!.accounts)
  const email = entry?.status?.email
  const tip = entry === undefined ? t.session.account(account) : [t.session.account(entry.key), ...(email == null || email === entry.key ? [] : [t.session.accountEmail(email)]),
    ...(entry.longToken === undefined ? [] : [tokenTip(entry.longToken)])].join('\n')
  return { name, tip, slot: entry === undefined ? null : entrySlot(view!, entry) }
}
