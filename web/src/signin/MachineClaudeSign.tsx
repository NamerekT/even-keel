import { useId, useState, type FormEvent, type ReactNode } from 'react'
import type { AccountEntry } from '../../../src/account/model.js'
import type { MachineSignIn } from '../../../src/state.js'
import { tokenHere, type Sign } from '../accountAdd.js'
import { say, t } from '../i18n/index.js'
import { HelpTip } from '../pages/settingsParts.js'
import { useCommand } from '../live/useCommand.js'
import { sharedTokens, tokenOwners, type TokenOwner } from '../machineAdd.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { KeyIcon } from '../ui/icons.js'
import { Select } from '../ui/Select.js'
import { KeepToken, TokenFields } from './SecretField.js'
import { SignWays } from './SignFields.js'
import '../layout/machineAccounts.css'

interface Props {
  /** Over the choice: the way cards of Claude (`MachineWays`). */
  head?: ReactNode
  machine: MachineSignIn
  /** The hub's accounts: a long token there is offered as it is, a new one is tied to one of them. */
  accounts: AccountEntry[]
  busy: boolean
  /** The full sign-in's refusal, sent by the window. */
  failure: string | null
  /** Absent — the first step of its window. */
  back?: () => void
  onFull: () => void
  /** The machine took a long token: the account is there. */
  onAdded: () => void
  /** The hub account the sign-in is already for (BTN-2560): a long token is of it, shown with no pick. */
  of?: string
  /** The machine's folder the sign-in is for where the hub has no account of it: its account is the token's (BTN-2561). */
  folder?: string
  /** The card picked at first: a folder on a long token starts at it. */
  preset?: Sign
}

const valueOf = (owner: TokenOwner): string => (owner.account !== undefined ? `account:${owner.account}` : `folder:${owner.folder}`)

/**
 * How Claude signs in on a machine elsewhere (BTN-1501): the hub's two cards, a full sign-in through the CLI there or
 * a long token. The token is first one the hub runs on, sent by its folder alone (`machines/sharedToken`), then a new
 * one of `claude setup-token` (`machines/token`, BTN-1002): of an account known to the hub or the machine, else of one
 * named here (BTN-2561).
 */
export function MachineClaudeSign({ head, machine, accounts, busy, failure, back, onFull, onAdded, of, folder, preset = 'full' }: Props) {
  const words = t.addAccount.onMachine
  const [sign, setSign] = useState<Sign>(preset)
  const shared = sharedTokens(accounts, machine, Date.now(), of)
  const owners = tokenOwners(accounts, machine, { ...(of !== undefined && { of }), ...(folder !== undefined && { folder }) })
  const fixed = (of !== undefined || folder !== undefined) && owners.length > 0
  const [picked, setPicked] = useState(owners[0] === undefined ? '' : valueOf(owners[0]))
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const nameId = useId()
  const [via, setVia] = useState<'shared' | 'paste' | null>(null)
  const [sharedFrom, setSharedFrom] = useState('')
  const { send, sending, failure: refused } = useCommand()
  const working = busy || sending
  const owner = fixed ? owners[0] : owners.find((each) => valueOf(each) === picked)
  const pasting = sign === 'token'
  const issuing = machine.issuesToken === true && token.trim() === ''

  const share = async (from: string, folder?: string) => {
    setVia('shared')
    setSharedFrom(from)
    if (await send('machines/sharedToken', { machine: machine.machine, from, ...(folder !== undefined && { folder }) })) onAdded()
  }
  const here = tokenHere(refused)
  // The same token again, into the folder the machine named as its account's.
  const keep = async (folder: string) => {
    if (via === 'shared') return share(sharedFrom, folder)
    if (await send('machines/token', { machine: machine.machine, folder, token })) onAdded()
  }
  const keeping = here !== null && <KeepToken account={here.account} disabled={working} onKeep={() => void keep(here.folder)} />
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (working) return
    if (sign === 'full') return onFull()
    if (token.trim() === '' && !issuing) return
    setVia('paste')
    const whose = owner === undefined ? { name: name.trim() } : owner.account !== undefined ? { account: owner.account } : { folder: owner.folder }
    // An issued one is a run of its own: the window shows its steps once the machine starts it.
    if (issuing) return void (await send('machines/setupToken', { machine: machine.machine, ...whose }))
    if (await send('machines/token', { machine: machine.machine, ...whose, token })) onAdded()
  }
  const band = sign === 'full' ? failure : via === 'shared' && refused !== null ? say(refused) : null

  return (
    <form className="add-package__form" onSubmit={(event) => void submit(event)}>
      <div className="add-package__body">
        {head}
        <SignWays sign={sign} tied={owner !== undefined} onSign={setSign} />
        {sign === 'token' && shared.length > 0 && (
          <div className="add-package__field">
            <span className="add-package__label-row">
              <span className="add-package__label">{words.shared}</span>
              <HelpTip text={words.sharedNote} align="start" />
            </span>
            <div className="machine-sign__shared">
              {shared.map((each) => (
                <button key={each.from} type="button" className="button machine-sign__same" disabled={working} onClick={() => void share(each.from)}>
                  <KeyIcon />
                  <span>{words.same(each.who)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {pasting && (
          <>
            {shared.length > 0 && <span className="add-package__label">{words.fresh}</span>}
            {owners.length > 0 && (
              <div className="add-package__field">
                <span className="add-package__label">{t.account.machineTokenOf}</span>
                {fixed ? <span className="account-add__identity">{owners[0]!.who}</span> : (
                  <Select
                    className="add-package__input"
                    label={t.account.machineTokenOf}
                    value={picked}
                    options={[...owners.map((each) => ({ value: valueOf(each), label: each.who })), { value: '', label: t.account.machineTokenOther }]}
                    onChange={setPicked}
                  />
                )}
              </div>
            )}
            {owner === undefined && (
              <div className="add-package__field">
                <label className="add-package__label" htmlFor={nameId}>{t.addAccount.name}</label>
                <input className="add-package__input" id={nameId} value={name} onChange={(event) => setName(event.target.value)} />
              </div>
            )}
            <TokenFields
              {...(machine.issuesToken === true && {
                issue: { lead: owner === undefined ? t.addAccount.sign.issueLead : t.addAccount.sign.issueAs(owner.who), help: t.addAccount.sign.issueThere },
              })}
              help={owner === undefined ? `${t.account.machineTokenLeadOther} ${t.account.machineTokenLacksOther}` : `${t.account.machineTokenLead(owner.who)} ${t.account.machineTokenLacks}`}
              value={token}
              onChange={setToken}
              error={via === 'paste' && refused !== null ? say(refused) : null}
              keep={via === 'paste' && keeping}
            />
          </>
        )}
      </div>
      <DialogFailure>{band !== null && <>{band}{via === 'shared' && keeping}</>}</DialogFailure>
      <footer className="add-package__foot">
        {back !== undefined && (
          <button type="button" className="button" disabled={working} onClick={back}>
            ← {t.account.back}
          </button>
        )}
        <span className="add-package__spacer" />
        {sign === 'full' && (
          <button type="submit" className="button button--primary" disabled={working}>
            {words.signIn}
          </button>
        )}
        {pasting && (
          <button type="submit" className="button button--primary" disabled={working || (token.trim() === '' && !issuing)}>
            {issuing ? t.addAccount.sign.get : t.account.machineTokenAdd}
          </button>
        )}
      </footer>
    </form>
  )
}
