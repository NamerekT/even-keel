import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { NO_SIGN_IN } from '../../../src/agent/providers.js'
import { CODEX } from '../../../src/codex/name.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import type { EvenKeelState, MachineSignIn } from '../../../src/state.js'
import { addDepth, WAYS, type Way } from '../accountAdd.js'
import { agentLabel } from '../accountName.js'
import { ownsLogin, withoutSignIn, withSignIn, type HubStep, type SignPlan, type SignTarget } from '../accountSignIn.js'
import { loginStage, type Provider } from '../accounts.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { machineLogin, machineSend } from '../machineSignIn.js'
import { NoticeFixButton } from '../pages/FixButtons.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CommandBlock } from '../ui/blocks.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { CloseIcon } from '../ui/icons.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { LOGIN_FOCUS, LoginSteps, type Send } from './accountParts.js'
import { MachineClaudeSign } from './MachineClaudeSign.js'
import { MachineCliInstall } from './MachineCliInstall.js'
import { MachineKeyForm } from './MachineKey.js'
import { MachineWays } from './MachineWays.js'
import { keyWord, ReplaceKeyDialog } from './ReplaceKeyDialog.js'
import { WayCards, wayText } from './wayCards.js'
import '../tools/addPackage.css'
import './accountAdd.css'
import './machineAccounts.css'

interface Props {
  state: EvenKeelState
  target: SignTarget
  plan: SignPlan
}

/**
 * The sign-in of the account a notice names (BTN-2560), over the page its button was pressed on: the address holds it
 * (`accountSignIn.ts`), so a reload keeps it. It asks only what Even Keel does not know and shows the sign-in's own steps.
 */
export function AccountSignInDialog({ state, target, plan }: Props) {
  const close = useCloseSignIn()
  if (plan.on === 'hub' && plan.step.do === 'replace') {
    const { entry } = plan.step
    return <ReplaceKeyDialog account={entry.key} word={keyWord(entry)} title={titleOf(state, target)} onClose={close} />
  }
  if (plan.on === 'machine' && plan.step.do === 'replace') {
    return <ReplaceKeyDialog account={plan.step.folder} word="longToken" machine={plan.machine.machine} title={titleOf(state, target, plan.machine)} onClose={close} />
  }
  return <SignInWindow key={withSignIn('', target)} state={state} target={target} plan={plan} close={close} />
}

/** Agent, account and machine; the hub is named only beside other machines. */
function titleOf(state: EvenKeelState, target: SignTarget, machine?: MachineSignIn): string {
  const hub = (state.machineSignIns?.length ?? 0) > 0 ? (state.machineNames?.[state.ownMachine ?? ''] ?? t.addAccount.place.hubName) : null
  return t.addAccount.inWindow.title(agentLabel(target.agent), target.account, machine?.name ?? hub)
}

/** Closes the window once, whoever asks: back over the entry its button pushed, or in place when opened by its address. */
function useCloseSignIn(): () => void {
  const location = useLocation()
  const navigate = useNavigate()
  const closed = useRef<string | null>(null)
  return () => {
    if (closed.current === location.search) return
    closed.current = location.search
    if (addDepth(location.state) > 0) return void navigate(-1)
    void navigate({ pathname: location.pathname, search: withoutSignIn(location.search), hash: location.hash }, { replace: true })
  }
}

const FOCUS = `.account-add__way input:checked, ${LOGIN_FOCUS}, .add-package__foot .button--primary:not(:disabled)`

function SignInWindow({ state, target, plan, close }: Props & { close: () => void }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { send, sending, failure } = useCommand()
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const heading = useId()
  const machine = plan.on === 'machine' ? plan.machine : undefined
  const login = machine === undefined ? state.account.login : machine.login
  const owned = login !== null && ownsLogin(target, login, target.machine)
  const running = owned && login.error === null
  const busy = sending || (machine === undefined ? state.account.login !== null : machineLogin(state.machineSignIns) !== undefined)
  const offline = machine?.online === false
  const noCli = machine?.missing.includes(target.agent) === true
  const refusal = failure === null ? null : say(failure)

  const sign = (method?: string): Promise<boolean> => {
    const way = method === undefined ? {} : { method }
    if (plan.on === 'hub') return send('account/renew', { account: target.folder, ...way })
    const folder = plan.folder === undefined ? {} : { account: plan.folder }
    return send('machines/login', { machine: plan.machine.machine, agent: target.agent, ...folder, ...way })
  }
  // A folder placed with no sign-in shows no steps: it is there once the command is done.
  const signBy = async (method?: string) => {
    if (await sign(method) && method === NO_SIGN_IN) close()
  }

  // A sign-in that ends with no error and no cancel from here has signed the account in.
  const seen = useRef(owned ? login : null)
  const quit = useRef(false)
  useEffect(() => {
    const last = seen.current
    seen.current = owned ? login : null
    if (last === null || owned) return
    if (last.error === null && !quit.current && !offline) return close()
    quit.current = false
  })

  // The button that opened the window asked for the sign-in already: a way that needs no answer starts by itself, once.
  const auto = (location.state as { start?: unknown } | null)?.start === true
  const started = useRef(false)
  useEffect(() => {
    if (!auto || started.current) return
    started.current = true
    void navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: { adding: addDepth(location.state) } })
    if (plan.step.do === 'sign' && !offline && !noCli && !busy) void sign(plan.step.method)
  }, [auto])

  const remote: Send = machine === undefined ? send : machineSend(machine.machine, send)
  const leave = async () => {
    if (owned) {
      quit.current = true
      if (!(await remote('account/cancel'))) return
    }
    close()
  }
  // "Close" under a failed sign-in's error is this window's cross.
  const steps: Send = async (name, body) => {
    if (name !== 'account/cancel') return remote(name, body)
    await leave()
    return true
  }

  useLayoutEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])
  const step = owned ? loginStage(login) : `${plan.step.do} ${offline} ${noCli}`
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>(FOCUS)?.focus()
  }, [step])
  useHeightGlide(frame, step)
  // A running sign-in is not dropped by a stray click or Escape: the link is opened in another tab and the way back passes here.
  const backdrop = useBackdropClose(dialog, () => !running && void leave())

  const body = (): ReactNode => {
    if (owned) {
      return (
        <>
          <div className="add-package__body">
            {machine !== undefined && <p className="login-rows__aside">{t.account.machineLoginNote}</p>}
            <LoginSteps login={login} device={login.agent === CODEX || login.agent === OPENCODE} sending={sending} send={steps} />
          </div>
          <DialogFailure>{refusal}</DialogFailure>
          {running && (
            <footer className="add-package__foot">
              <span className="add-package__spacer" />
              <button type="button" className="button" disabled={sending} onClick={() => void leave()}>
                {t.account.cancelLogin}
              </button>
            </footer>
          )}
        </>
      )
    }
    if (offline) return <div className="add-package__body"><p className="notice notice--warn">{t.machinePanel.view.accountsOffline(machine.name)}</p></div>
    if (noCli) return <MachineCliInstall machine={machine!} agent={target.agent} />
    const refused = failure === null ? null : <>{refusal} <NoticeFixButton project={null} notice={failure} /></>
    if (plan.on === 'machine') return machineStep(plan.machine, plan)
    return hubStep(plan.step, refused)
  }

  const machineStep = (there: MachineSignIn, { folder, step }: Extract<SignPlan, { on: 'machine' }>): ReactNode => {
    const at = { id: there.machine, name: there.name }
    const common = { machine: there, accounts: state.account.accounts, busy, failure: refusal, onAdded: close }
    switch (step.do) {
      case 'claude':
        return <MachineClaudeSign {...common} {...(step.hubKey !== undefined ? { of: step.hubKey } : folder !== undefined && { folder })} onFull={() => void sign()} />
      case 'key':
        return <MachineKeyForm machine={at} agents={[target.agent]} {...(folder !== undefined && { folder })} busy={busy} onAdded={close} />
      case 'choose':
        return <MachineWays {...common} provider={target.agent as Provider} ways={step.ways} {...(folder !== undefined && { folder })} onSign={(method) => void signBy(method)} />
      case 'sign':
        return <SignStep lead={leadOf(target.agent, step.method)} busy={busy} failure={refusal} onSign={() => void sign(step.method)} />
      case 'global':
        return (
          <SignStep lead={t.machinePanel.view.useGlobalTip(there.name)} action={t.machinePanel.view.useGlobal} busy={busy} failure={refusal}
            onSign={() => void send('machines/useGlobal', { machine: there.machine, agent: target.agent }).then((ok) => { if (ok) close() })} />
        )
      case 'replace':
        return null
    }
  }

  const hubStep = (step: HubStep, refused: ReactNode): ReactNode => {
    switch (step.do) {
      case 'sign':
        return <SignStep lead={leadOf(target.agent, step.method)} busy={busy} failure={refused} onSign={() => void sign(step.method)} />
      case 'choose':
        return <ChooseStep provider={target.agent as Provider} ways={step.ways} busy={busy} failure={refused} onSign={(method) => void sign(method)} />
      case 'terminal':
        return (
          <div className="add-package__body">
            <p className="add-package__lead">{t.account.terminalLogin(step.command.startsWith('cmd ') ? 'cmd' : 'sh')}</p>
            <CommandBlock command={step.command} />
          </div>
        )
      case 'replace':
        return null
    }
  }

  return (
    <dialog
      ref={dialog}
      className="add-package account-add"
      aria-labelledby={heading}
      onCancel={(event) => {
        // React carries the Escape of a question asked over this dialog up to here too: that one is the question's.
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        if (!running) void leave()
      }}
      {...backdrop}
    >
      <div ref={frame} className="add-package__frame add-package__frame--steps">
        <header className="add-package__head">
          <h2 id={heading} className="add-package__title">{titleOf(state, target, machine)}</h2>
          <button type="button" className="panel__close" aria-label={running ? t.account.cancelLogin : t.common.close} disabled={running && sending} onClick={() => void leave()}>
            <CloseIcon />
          </button>
        </header>
        {body()}
      </div>
    </dialog>
  )
}

/** What happens next in a sign-in through the agent's CLI; nothing for a way the add dialog has no words for. */
function leadOf(agent: string, method?: string): string {
  const provider = agent as Provider
  const way = WAYS[provider].find((each) => each.kind === 'login' && (method === undefined || each.method === method))
  return way === undefined ? '' : wayText(provider, way).next
}

/** A step with no question: what happens, and its one action. */
function SignStep({ lead, action = t.addAccount.onMachine.signIn, busy, failure, onSign }: { lead: string; action?: string; busy: boolean; failure: ReactNode; onSign: () => void }) {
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

/** The hub's folder whose way is not told: OpenCode's providers as cards, then the sign-in by the one picked. */
function ChooseStep({ provider, ways, busy, failure, onSign }: { provider: Provider; ways: readonly Way[]; busy: boolean; failure: ReactNode; onSign: (method: string | undefined) => void }) {
  const [way, setWay] = useState<Way>(ways[0]!)
  const text = wayText(provider, way)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy) onSign(way.method)
  }
  // Enter on a picked card does the step's action, as in the add dialog.
  const enter = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type !== 'radio') return
    event.preventDefault()
    event.currentTarget.requestSubmit()
  }
  return (
    <form className="add-package__form" onSubmit={submit} onKeyDown={enter}>
      <div className="add-package__body">
        <WayCards provider={provider} ways={ways} picked={way} onPick={setWay} help={[text.next, text.rule].filter((line) => line !== '').join(' ')} />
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
