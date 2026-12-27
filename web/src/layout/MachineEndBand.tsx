import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import { accountName } from '../accountName.js'
import { paysPerToken } from '../accounts.js'
import { say, t } from '../i18n/index.js'
import { tokenProblem } from '../longToken.js'
import { chatGptRevoked, goKeyExpired } from '../machineSignIn.js'
import { useOpenSignIn } from '../signin/open.js'
import { Band } from '../ui/blocks.js'
import { FoldPresence } from '../ui/Fold.js'
import { Tipped } from '../ui/Tipped.js'
import { SignInLeft } from './accountParts.js'
import { endTone, renewDue } from './accountProblems.js'
import { keyWord } from './keyWord.js'
import type { MachineRows } from './machineRows.js'

/**
 * Under a machine elsewhere's row whose sign-in or long token is about to end (BTN-2602): the hub row's words by the
 * hub row's rules (`endTone`, `renewDue`), the fix in the sign-in window on that machine. One past its end is signed
 * out there, and its row has "Sign in" instead. A revoked ChatGPT sign-in and an expired OpenCode Go key read signed
 * in there: the row has the hub row's line with "Sign in" (BTN-2609) or "Replace key" (BTN-2626).
 */
export function MachineEndBand({ entry, view, machine, now }: { entry: AccountEntry; view: AccountView; machine: MachineRows; now: Date }) {
  const open = useOpenSignIn()
  const revoked = entry.longToken === undefined && !paysPerToken(entry) && chatGptRevoked(entry)
  const goExpired = goKeyExpired(entry)
  const tone = revoked || goExpired ? 'error' : endTone(entry, now) ?? (renewDue(entry, now) ? 'note' : null)
  const token = entry.longToken === undefined ? null : tokenProblem(entry.longToken, now)
  const folder = machine.folders.get(entry.key)
  const press = (sign?: 'token') => open({ on: machine.card.id, agent: entry.agent, folder: folder!, account: accountName(entry, view.accounts), ...(sign !== undefined && { sign }) })
  const button = (label: string, onClick: () => void, name?: string) => {
    const off = !machine.online
    const element = <button type="button" className="button button--small" aria-label={name} aria-disabled={off || undefined}
      disabled={!off && machine.busy} onClick={() => { if (!off) onClick() }}>{label}</button>
    return off ? <Tipped className="account__actions" tip={t.machinePanel.view.accountsOffline(machine.card.name)} align="start">{element}</Tipped> : element
  }
  const replace = (sign?: 'token') => entry.keyReplaceable === true ? button(t.account.replaceKey[keyWord(entry)], () => press(sign)) : null
  const action = revoked ? button(t.account.login, () => press())
    : goExpired ? replace()
      : token === null ? button(t.account.renew, () => press(), t.account.renewFull)
        : replace('token')
  return <FoldPresence appear={false}>{tone !== null && folder !== undefined && <Band tone={tone} className="account-problem" action={action}>
    {revoked ? <span>{t.account.signInRevoked}</span> : goExpired ? <span>{say(entry.usage.reason!)}</span>
      : token !== null ? <span>{token}</span> : <SignInLeft expiresAt={entry.loginExpiresAt!} now={now} />}
  </Band>}</FoldPresence>
}
