import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { WAYS, type Sign, type Way } from '../accountAdd.js'
import type { Provider } from '../accounts.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { CommandBlock } from '../ui/blocks.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { WayCards, wayText } from '../layout/wayCards.js'
import { issueCommand, tokenCommand } from './commands.js'
import type { Plan } from './plan.js'
import { SecretField, TokenFields } from './SecretField.js'
import { SignWays } from './SignFields.js'

/** What happens next in a sign-in through the agent's CLI; nothing for a way the add window has no words for. */
export function leadOf(agent: Provider, method?: string): string {
  const way = WAYS[agent].find((each) => each.kind === 'login' && (method === undefined || each.method === method))
  return way === undefined ? '' : wayText(agent, way).next
}

/** A step with no question: what happens, and its one action. */
export function SignStep({ lead, action = t.addAccount.onMachine.signIn, busy, failure, onSign }: { lead: string; action?: string; busy: boolean; failure: ReactNode; onSign: () => void }) {
  return (
    <>
      <div className="add-package__body">{lead !== '' && <p className="add-package__lead">{lead}</p>}</div>
      <DialogFailure>{failure}</DialogFailure>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="button" className="button button--primary" disabled={busy} onClick={onSign}>
          {action}
        </button>
      </footer>
    </>
  )
}

/** The hub's folder whose way is not told: the ways as cards, then the sign-in by the one picked. */
export function ChooseStep({ agent, ways, way, onWay, busy, failure, onSign }: { agent: Provider; ways: readonly Way[]; way: Way; onWay: (way: Way) => void; busy: boolean; failure: ReactNode; onSign: () => void }) {
  const text = wayText(agent, way)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy) onSign()
  }
  // Enter on a picked card does the step's action, as in the add window.
  const enter = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type !== 'radio') return
    event.preventDefault()
    event.currentTarget.requestSubmit()
  }
  return (
    <form className="add-package__form" onSubmit={submit} onKeyDown={enter}>
      <div className="add-package__body">
        <WayCards provider={agent} ways={ways} picked={way} onPick={onWay} help={[text.next, text.rule].filter((line) => line !== '').join(' ')} />
      </div>
      <DialogFailure>{failure}</DialogFailure>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="submit" className="button button--primary" disabled={busy}>
          {text.action}
        </button>
      </footer>
    </form>
  )
}

interface SecretProps {
  plan: Plan
  step: { folder?: string; hubKey?: string; replace?: true }
  onDone: () => void
  onCancel: () => void
}

/**
 * Sends the pasted secret; its refusal stays under the field. With `issues` and nothing pasted, asks for a token to be
 * issued instead: the window shows that run's own steps once it starts.
 */
function useSecret({ plan, step, onDone, issues = false }: Omit<SecretProps, 'onCancel'> & { issues?: boolean }) {
  const { send, sending, failure } = useCommand()
  const [value, setValue] = useState('')
  const issuing = issues && value.trim() === ''
  const ready = issuing || value.trim() !== ''
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready || sending) return
    if (issuing) return void (await send(...issueCommand(plan, step)))
    if (await send(...tokenCommand(plan, step, value))) onDone()
  }
  return { value, setValue, sending, ready, issuing, error: failure === null ? null : say(failure), submit }
}

/** The end of a step that takes a secret: "Cancel" and its action. */
function SecretFoot({ action, sending, ready, onCancel }: { action: string; sending: boolean; ready: boolean; onCancel: () => void }) {
  return (
    <footer className="add-package__foot">
      <span className="add-package__spacer" />
      <button type="button" className="button" disabled={sending} onClick={onCancel}>
        {t.common.cancel}
      </button>
      <button type="submit" className="button button--primary" disabled={sending || !ready}>
        {action}
      </button>
    </footer>
  )
}

/** A long token and nothing else: the button that opened the window said the way. `who` — whose a new one is. */
export function TokenStep({ who, ...props }: SecretProps & { who: string; issues: boolean }) {
  const { value, setValue, sending, ready, issuing, error, submit } = useSecret(props)
  const replace = props.step.replace === true
  const words = t.addAccount.sign
  return (
    <form className="add-package__form" onSubmit={(event) => void submit(event)}>
      <div className="add-package__body">
        <TokenFields
          {...(props.issues && { issue: replace ? { lead: words.issueReplace } : { lead: words.issueAs(who), help: t.account.machineTokenLacks } })}
          help={replace ? t.account.replaceTokenLead : `${t.account.machineTokenLead(who)} ${t.account.machineTokenLacks}`}
          value={value}
          onChange={setValue}
          error={error}
          autoFocus
        />
      </div>
      <SecretFoot action={issuing ? words.get : replace ? t.account.replace : t.account.machineTokenAdd} sending={sending} ready={ready} onCancel={props.onCancel} />
    </form>
  )
}

/** A new API key or GitHub token in the place of the hub folder's own (BTN-418): checked first, the old one stays on a refusal. */
export function KeyStep({ word, ...props }: SecretProps & { word: 'key' | 'token' }) {
  const { value, setValue, sending, error, submit } = useSecret(props)
  return (
    <form className="add-package__form" onSubmit={(event) => void submit(event)}>
      <div className="add-package__body">
        {/* A refusal here is about the key (its form, the provider's answer, another organization), so it goes under it. */}
        <SecretField label={t.account.newKey[word]} help={t.account.replaceKeyLead} value={value} onChange={setValue} line={error === null ? null : { tone: 'error', text: error }} autoFocus />
      </div>
      <SecretFoot action={t.account.replace} sending={sending} ready={value.trim() !== ''} onCancel={props.onCancel} />
    </form>
  )
}

/** The hub folder's Claude subscription signed in again: the full sign-in or a long token (BTN-2599). */
export function HubClaudeStep({ plan, step, preset, tied = false, busy, failure, issues, onFull, onDone, onCancel }: SecretProps & { preset: Sign; tied?: boolean; busy: boolean; failure: ReactNode; issues: boolean; onFull: () => void }) {
  const [sign, setSign] = useState<Sign>(preset)
  // A folder on a token takes the new one in place of its own; a full sign-in keeps it, and the token gets its folder's account.
  const token = useSecret({ plan, step: { ...step, ...(preset === 'token' && { replace: true }) }, onDone, issues })
  const words = t.addAccount.sign
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (sign === 'token') return void token.submit(event)
    if (!busy) onFull()
  }
  const enter = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type !== 'radio') return
    event.preventDefault()
    event.currentTarget.requestSubmit()
  }
  return (
    <form className="add-package__form" onSubmit={submit} onKeyDown={enter}>
      <div className="add-package__body">
        <SignWays sign={sign} tied={tied} onSign={setSign} />
        {sign === 'token' && <TokenFields {...(issues && { issue: { lead: preset === 'token' ? words.issueReplace : words.issueSame } })} note={words.commandNote} value={token.value} onChange={token.setValue} error={token.error} />}
      </div>
      <DialogFailure>{sign === 'full' && failure}</DialogFailure>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="button" className="button" disabled={token.sending} onClick={onCancel}>
          {t.common.cancel}
        </button>
        {sign === 'full' ? (
          <button type="submit" className="button button--primary" disabled={busy}>
            {t.addAccount.onMachine.signIn}
          </button>
        ) : (
          <button type="submit" className="button button--primary" disabled={token.sending || !token.ready}>
            {token.issuing ? words.get : words.action}
          </button>
        )}
      </footer>
    </form>
  )
}

/** A folder that signs in only in a terminal: the command to run there. */
export function TerminalStep({ command }: { command: string }) {
  return (
    <div className="add-package__body">
      <p className="add-package__lead">{t.account.terminalLogin(command.startsWith('cmd ') ? 'cmd' : 'sh')}</p>
      <CommandBlock command={command} />
    </div>
  )
}
