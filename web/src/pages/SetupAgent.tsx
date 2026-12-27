import { useEffect, useRef } from 'react'
import type { EvenKeelState } from '../../../src/state.js'
import { PROVIDERS, readinessOf, type Provider } from '../accounts.js'
import { accountName } from '../accountName.js'
import { say, t } from '../i18n/index.js'
import { AgentIcon, ProviderHint } from '../layout/accountParts.js'
import { useOpenAdd } from '../layout/AddAccountDialog.js'
import { CliSourceChoice } from '../layout/CliSource.js'
import { useSignInWay } from '../layout/SignInWay.js'
import { cliText } from '../layout/cliText.js'
import { useCommand } from '../live/useCommand.js'
import { CheckIcon } from '../ui/icons.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { ChosenMark, type Save } from './SetupChoices.js'
import { Section } from './settingsParts.js'
import { cliRunnable, freePlan } from './setupSteps.js'
import { WAYS } from '../accountAdd.js'
import type { StepCheck } from './wizard.js'
import { StepDot } from './WizardFrame.js'
import { copilotFreeNote } from '../../../src/opencode/support.js'

/**
 * The setup's agent (BTN-346, BTN-603) in the project wizard's parts, each with its dot: a card per provider that says
 * only whether its CLI is on the machine, then the chosen one's CLI and its account — in that order because the
 * sign-in goes through the CLI.
 */
export function AgentStep({ state, save, sending }: { state: EvenKeelState; save: Save; sending: boolean }) {
  const provider = state.config.shared.provider
  const known = PROVIDERS.includes(provider as Provider)
  return (
    <>
      <Section title={t.setup.titles.agent} mark={<PartDot check={known ? 'passed' : 'empty'} first />} className="project-add__step">
        <p className="setup__lead">{t.setup.agentLead}</p>
        <ul className="setup-agents">
          {PROVIDERS.map((each) => (
            <AgentCard key={each} state={state} provider={each} chosen={each === provider} disabled={sending} onPick={() => void save({ provider: each })} />
          ))}
        </ul>
      </Section>
      {known && <ChosenAgent key={provider} state={state} provider={provider as Provider} save={save} />}
    </>
  )
}

/** A part's dot as the project wizard draws it: a check once done, a ring on the first part still to do. */
export function PartDot({ check, first = false }: { check: StepCheck; first?: boolean }) {
  const mark = check !== 'empty' ? check : first ? 'current' : 'future'
  return <StepDot mark={mark} label={t.wizard.marks[mark]} />
}

interface CardProps {
  state: EvenKeelState
  provider: Provider
  chosen: boolean
  disabled: boolean
  onPick: () => void
}

/** The pick is the card's button stretched over it. */
function AgentCard({ state, provider, chosen, disabled, onPick }: CardProps) {
  const copy = state.cliCopies?.[provider]
  const runnable = cliRunnable(provider, copy, state.account.missing)
  const own = copy !== undefined && copy.source !== 'system'
  const version = copy === undefined ? null : own ? (copy.source === 'latest' ? copy.latest ?? null : copy.version) : copy.installed ?? null
  const text = cliText()
  return (
    <li {...pressBlock} className="setup-agent" aria-current={chosen ? 'true' : undefined}>
      <button {...pressKey} type="button" className="setup-agent__pick" aria-pressed={chosen} disabled={disabled} onClick={onPick}>
        <span className="setup-agent__icon">
          <AgentIcon agent={provider} />
        </span>
        <span className="setup-agent__name">{t.account.agents[provider]}</span>
        <ProviderHint provider={provider} className="setup-agent__desc" />
      </button>
      {chosen && <ChosenMark />}
      <div className="setup-agent__cli">{runnable ? (own ? text.ownCopy(version) : text.installed(version)) : text.absent}</div>
    </li>
  )
}

/**
 * The chosen agent's CLI and account. A download that ends for a provider without an account opens the account's
 * adding at once (BTN-542): the copy was fetched to sign in with it.
 */
function ChosenAgent({ state, provider, save }: { state: EvenKeelState; provider: Provider; save: Save }) {
  const openAdd = useOpenAdd()
  const copy = state.cliCopies?.[provider]
  const key = state.config.shared.accounts[provider] ?? ''
  const signedUp = state.account.accounts.some((each) => each.key === key && each.agent === provider)
  const status = copy?.status
  const before = useRef(status)
  useEffect(() => {
    const was = before.current
    before.current = status
    if (was === 'downloading' && status === 'ready' && !signedUp) openAdd(provider)
  }, [status])
  const runnable = cliRunnable(provider, copy, state.account.missing)
  const usable = runnable && status !== 'downloading'
  const ready = readinessOf(state.account, provider, key)
  const cli: StepCheck = copy?.status === 'failed' && copy.source !== 'system' ? 'failed' : runnable ? 'passed' : 'empty'
  const account: StepCheck = ready.state === 'ready' ? 'passed' : ready.state === 'signIn' || ready.state === 'unsupported' ? 'failed' : 'empty'
  const name = t.account.agents[provider]
  const text = cliText()
  return (
    <>
      {copy && (
        <Section title={text.versionOf(name)} mark={<PartDot check={cli} first />} className="project-add__step">
          <CliSourceChoice provider={provider} label={text.which} />
        </Section>
      )}
      <Section
        title={text.accountOf(name)}
        mark={<PartDot check={account} first={cli === 'passed'} />}
        aside={usable ? <button type="button" className="button" disabled={state.account.login !== null} onClick={() => openAdd(provider)}>+ {t.account.addHere}</button> : undefined}
        className="project-add__step"
      >
        {usable ? <AccountTable state={state} provider={provider} save={save} /> : <p className="setup-agent__who setup-account__state">{status === 'downloading' ? text.accountAfter : copy?.installable === false ? text.accountLaterCopy : text.accountLater}</p>}
      </Section>
    </>
  )
}

/**
 * The CLI's own sign-in, offered at once while the provider has no account (BTN-1939): "Use this sign-in" adds it by the
 * add dialog's command, "Sign in with another account" opens the dialog at the provider's ways, past its own offer.
 */
function CliOffer({ provider, signIn, busy }: { provider: Provider; signIn: NonNullable<EvenKeelState['account']['cliSignIns']>[number]; busy: boolean }) {
  const { send, sending, failure } = useCommand()
  const openAdd = useOpenAdd()
  const who = signIn.status.email ?? signIn.status.orgName ?? t.account.agents[provider]
  return (
    <div className="setup-cli">
      <p className="setup-cli__lead">{t.setup.cliOffer}</p>
      <div className="setup-cli__row">
        <span className="setup-radio__mark setup-cli__mark" aria-hidden="true"><CheckIcon /></span>
        <span className="setup-cli__who">{who}</span>
      </div>
      {freePlan(signIn.status) && <p className="setup-cli__plan">{t.setup.cliFree}</p>}
      {failure !== null && <p role="alert" className="notice notice--error">{say(failure)}</p>}
      <div className="setup-cli__actions">
        <button type="button" className="button" disabled={sending || busy} onClick={() => openAdd(provider, WAYS[provider][0]!.id)}>{t.addAccount.otherAccount}</button>
        <button type="button" className="button button--primary" disabled={sending || busy} onClick={() => void send('account/global', { agent: provider })}>{t.addAccount.useCli}</button>
      </div>
    </div>
  )
}

/** The provider's accounts as on the accounts page, the one sessions use checked; a click on another's mark picks it. */
function AccountTable({ state, provider, save }: { state: EvenKeelState; provider: Provider; save: Save }) {
  const { send, sending, failure } = useCommand()
  const shared = state.config.shared
  const entries = state.account.accounts.filter((each) => each.agent === provider)
  const busy = state.account.login !== null
  const text = cliText()
  const found = state.account.cliSignIns?.find((each) => each.agent === provider)
  const { signIn, asking } = useSignInWay()
  if (entries.length === 0 && found !== undefined) return <CliOffer provider={provider} signIn={found} busy={busy} />
  if (entries.length === 0) return <p className="setup-agent__who setup-account__state">{t.setup.noAccount(t.account.agents[provider])}</p>
  return (
    <>
      <table className="setup-accounts">
        <tbody>
          {entries.map((entry) => {
            const name = accountName(entry, state.account.accounts)
            const picked = entry.key === shared.accounts[provider]
            const ready = readinessOf(state.account, provider, entry.key)
            return (
              <tr key={entry.key} className={picked ? 'setup-accounts__row--picked' : undefined}>
                <td className="setup-accounts__mark">
                  <button type="button" className="setup-radio" role="radio" aria-checked={picked} aria-label={name} disabled={picked}
                    onClick={() => void save({ accounts: { ...shared.accounts, [provider]: entry.key } })}>
                    <span className="setup-radio__mark" aria-hidden="true">{picked && <CheckIcon />}</span>
                  </button>
                </td>
                <td className="setup-accounts__name">{name}</td>
                <td className="setup-accounts__state">
                  {ready.state === 'unsupported' && say(copilotFreeNote())}
                  {ready.state === 'signIn' && <>
                    <span>{text.needsSignIn}</span>
                    <button type="button" className="button button--small" disabled={sending || busy} onClick={() => signIn(entry.agent, entry.signInMethod, (method) => void send('account/renew', { account: entry.key, ...(method !== undefined && { method }) }))}>{t.setup.login}</button>
                  </>}
                  {ready.state === 'ready' && entry.status === null && text.checking}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
      {asking}
    </>
  )
}
