import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { AccountLogin } from '../../../src/account/model.js'
import { NO_SIGN_IN } from '../../../src/agent/providers.js'
import type { EvenKeelState } from '../../../src/state.js'
import { addDepth, cliShown, dirty, sameChoices, onToken, tokenBody, tokenHere, WAYS, type CliSignIn, type Draft, type Drafts, type Way } from '../accountAdd.js'
import { accountName, agentLabel } from '../accountName.js'
import { cliMissing, loginStage, type Provider } from '../accounts.js'
import { cloudBody, EMPTY_CLOUD } from '../cloudDraft.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { defaultPlace, firstMachineWay } from '../machineAdd.js'
import { folderWay } from '../machineSignIn.js'
import { NoticeFixButton } from '../pages/FixButtons.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { CloseIcon } from '../ui/icons.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { LOGIN_FOCUS, type Send } from '../layout/accountParts.js'
import { CliDownloadDialog } from '../layout/CliCopies.js'
import { MachineCliInstall } from '../layout/MachineCliInstall.js'
import { RemoveFolder } from '../layout/MachineFolderSignIn.js'
import { keyWord } from '../layout/keyWord.js'
import { ProviderTiles } from '../layout/wayCards.js'
import { ChooseStep, HubClaudeStep, KeyStep, leadOf, SignStep, TerminalStep, TokenStep } from './AgainSteps.js'
import { machineSend, signCommand } from './commands.js'
import { CloudAdded, HubWays } from './HubAdd.js'
import { KeepToken } from './SecretField.js'
import { LoginBody } from './LoginBody.js'
import { MachineClaudeSign } from './MachineClaudeSign.js'
import { MachineKeyForm } from './MachineKey.js'
import { MachineWays } from './MachineWays.js'
import { markArrival } from './open.js'
import { PlacePick, type Place } from './PlaceStep.js'
import { namedAccount, signPlan, type Plan } from './plan.js'
import { RunningSignIn } from './RunningSignIn.js'
import { HUB_PLACE, ownsLogin, signInOf, withoutSignIn, withSignIn, type SignTarget } from './target.js'
import '../tools/addPackage.css'
import '../layout/accountAdd.css'
import '../layout/machineAccounts.css'

/** A sign-in again, of an account or a folder that is there; else a new account. */
const isAgain = (target: SignTarget) => target.folder !== undefined || target.account !== undefined

/**
 * The one window every sign-in button opens (BTN-2599), over the page the button was pressed on: its address holds what
 * the button knew and what was picked since (`target.ts`), so a reload and the browser's Back keep it; `plan.ts` tells
 * what is still to ask. With no address it shows a sign-in under way.
 */
export function SignInDialog({ state }: { state: EvenKeelState }) {
  const location = useLocation()
  const target = signInOf(new URLSearchParams(location.search))
  const plan = target === null ? null : signPlan(state, target)
  if (target === null || plan === null) return <RunningSignIn state={state} />
  // A new account keeps what was typed while its steps go back and forth; another account starts anew.
  const key = isAgain(target) ? [target.on, target.agent, target.folder, target.account].join('\n') : ''
  return <SignInWindow key={key} state={state} target={target} plan={plan} />
}

type Ask = 'discard' | 'stopClose' | 'stopBack'

const FOCUS = `.account-add__use-cli, .account-add__way input:checked, .add-package__kind:not([aria-disabled]), ${LOGIN_FOCUS}, .add-package__foot .button--primary:not(:disabled)`

const draftOf = (drafts: Drafts, provider: Provider): Draft => drafts[provider] ?? { name: '', key: '', way: WAYS[provider][0]!.id }

function SignInWindow({ state, target, plan }: { state: EvenKeelState; target: SignTarget; plan: Plan }) {
  const location = useLocation()
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const heading = useId()
  const { send, sending, failure } = useCommand()
  const [drafts, setDrafts] = useState<Drafts>({})
  const [asking, setAsking] = useState<Ask | null>(null)
  const [removing, setRemoving] = useState(false)
  // A cloud account passed its check turn: the window says which model answered before it closes (BTN-822).
  const [cloudAdded, setCloudAdded] = useState(false)
  const { account } = state
  const before = useRef(account.accounts.map((entry) => entry.key))

  const { agent, machine, step } = plan
  const again = isAgain(target)
  const login = machine === undefined ? account.login : machine.login
  const owned = step.do !== 'where' && login !== null && ownsLogin({ ...target, on: machine?.machine }, login, machine?.machine)
  const running = owned && login.error === null
  const busy = sending || login !== null
  const offline = machine?.online === false
  const refusal = failure === null ? null : say(failure)

  const depth = addDepth(location.state)
  // The step came from a pick in this window, so "Back" goes to it.
  const picked = (location.state as { picked?: unknown } | null)?.picked === true
  const back = picked ? () => void navigate(-1) : null
  const to = (next: SignTarget, replace = false) => void navigate(
    { pathname: location.pathname, search: withSignIn(location.search, next), hash: location.hash },
    replace ? { replace: true, state: location.state } : { state: { adding: depth + 1, picked: true } },
  )

  // Closing goes back over the entries the window pushed; one opened by its address has the window under them too, and
  // that entry is then replaced by the page alone.
  const leaving = useRef(false)
  const closed = useRef<string | null>(null)
  const bare = () => void navigate({ pathname: location.pathname, search: withoutSignIn(location.search), hash: location.hash }, { replace: true })
  const close = () => {
    if (closed.current === location.key) return
    closed.current = location.key
    if (depth === 0) return bare()
    leaving.current = true
    void navigate(-depth)
  }
  useEffect(() => {
    if (!leaving.current) return
    leaving.current = false
    bare()
  }, [location.key])
  const done = () => {
    if (!again && machine === undefined) markArrival(before.current)
    close()
  }

  const provider = agent ?? 'claude'
  // Whether a long token is issued where this sign-in goes; elsewhere it is only pasted.
  const issues = (machine === undefined ? account.issuesToken : machine.issuesToken) === true
  // The hub's CLI of the agent: one with no copy to run asks for it over the agent pick (BTN-599).
  const copy = agent === undefined ? undefined : state.cliCopies?.[agent]
  const copyNeeded = machine === undefined && step.do === 'add' && copy !== undefined && (copy.source !== 'system' && copy.status !== 'ready' || copy.source === 'system' && !copy.system)
  const hubAdd = machine === undefined && step.do === 'add' && !copyNeeded && !cliMissing(account, provider)
  // A way in the address was picked: the CLI's own sign-in on this computer is offered before any.
  const offers = hubAdd && target.way === undefined
  const [checked, setChecked] = useState<string | null>(null)
  const [held, setHeld] = useState<{ agent: string; account: CliSignIn } | null>(null)
  useEffect(() => {
    if (!offers || login !== null) return
    let cancelled = false
    setChecked(null)
    setHeld(null)
    void send('account/discover', { agent: provider }).then(() => {
      if (!cancelled) setChecked(provider)
    })
    return () => { cancelled = true }
  }, [offers, provider, login !== null])
  const candidate = cliShown(held, account.globalCheck, hubAdd ? provider : null, !offers, checked === provider)
  const checking = offers && checked !== provider && candidate === null

  const way = WAYS[provider].find((each) => each.id === target.way)
    ?? (machine !== undefined ? firstMachineWay(provider) : WAYS[provider][0]!)
  const chooseWay = step.do === 'choose' ? (step.ways.find((each) => each.id === target.way) ?? step.ways[0]!) : way
  const pickWay = (next: Way) => {
    if (agent !== undefined) setDrafts((current) => ({ ...current, [agent]: { ...draftOf(current, agent), way: next.id } }))
    to({ ...target, way: next.id }, true)
  }

  // A folder placed with no sign-in shows no steps: it is there once the command is done.
  const sign = async (folder: string | undefined, method: string | undefined) => {
    if (await send(...signCommand(plan, provider, folder, method)) && method === NO_SIGN_IN) done()
  }

  // The button that opened the window asked for the sign-in already: a way that needs no answer starts by itself, once.
  const auto = (location.state as { start?: unknown } | null)?.start === true
  const started = useRef(false)
  useEffect(() => {
    if (!auto || started.current) return
    started.current = true
    void navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: { adding: depth } })
    if (step.do === 'sign' && !offline && !busy) void sign(step.folder, step.method)
  }, [auto])

  // A sign-in that ends with no error and no cancel from here has signed the account in.
  const seen = useRef<AccountLogin | null>(owned ? login : null)
  const quit = useRef(false)
  useEffect(() => {
    const last = seen.current
    seen.current = owned ? login : null
    if (last === null || owned) return
    const stopped = quit.current
    quit.current = false
    if (last.error === null && !stopped && !offline) done()
  })

  const remote: Send = machine === undefined ? send : machineSend(machine.machine, send)
  const cancelLogin = async () => {
    quit.current = true
    return remote('account/cancel')
  }
  const leave = async () => {
    if (cloudAdded) return done()
    if (!again && running) return setAsking('stopClose')
    if (!again && !owned && dirty(drafts)) return setAsking('discard')
    if (owned && !(await cancelLogin())) return
    close()
  }
  // "Close" under a failed sign-in's error: a sign-in again closes its window, a new account goes back to its ways.
  const steps: Send = async (name, body) => {
    if (name !== 'account/cancel') return remote(name, body)
    if (again) await leave()
    else await cancelLogin()
    return true
  }

  // Before the effects of the dialogs inside, so one opened together with it stays on top.
  useLayoutEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])
  const shown = cloudAdded ? 'cloudAdded' : owned ? loginStage(login) : `${step.do} ${agent} ${machine?.machine} ${offline} ${checking} ${candidate != null}`
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>(FOCUS)?.focus()
  }, [shown])
  useHeightGlide(frame, shown)
  // A running sign-in is not dropped by a stray click or Escape: the link is opened in another tab and the way back passes here.
  const backdrop = useBackdropClose(dialog, () => !running && void leave())

  const hubName = state.machineNames?.[state.ownMachine ?? ''] ?? t.addAccount.place.hubName
  const hubEntry = machine === undefined ? account.accounts.find((each) => each.key === target.folder) : undefined
  // The hub's account the button named: a new folder's sign-in does not carry it.
  const chosen = target.account === undefined || agent === undefined ? undefined : namedAccount(account.accounts, agent, target)?.key
  const who = target.account ?? (hubEntry === undefined ? target.folder ?? '' : accountName(hubEntry, account.accounts))
  const title = again
    ? t.addAccount.inWindow.title(agentLabel(provider), who, machine?.name ?? ((state.machineSignIns?.length ?? 0) > 0 ? hubName : null))
    : machine !== undefined ? t.machinePanel.view.addTitle(machine.name)
      : agent === undefined ? t.addAccount.title : t.addAccount.titleOf(t.account.agents[agent])

  const backFoot = back !== null && (
    <footer className="add-package__foot">
      <button type="button" className="button" disabled={sending} onClick={back}>← {t.account.back}</button>
      <span className="add-package__spacer" />
    </footer>
  )
  const places = (): Place[] => [
    { id: HUB_PLACE, machine: state.ownMachine ?? '', name: hubName, color: state.machineColors?.[state.ownMachine ?? ''], online: true },
    ...(state.machineSignIns ?? []).map((each) => ({ id: each.machine, machine: each.machine, name: each.name, color: state.machineColors?.[each.machine], online: each.online })),
  ]

  const agentStep = (): ReactNode => (
    <>
      <div className="add-package__body">
        <p className="add-package__lead">{t.addAccount.providerLead}</p>
        <ProviderTiles
          missing={(each) => (machine === undefined ? cliMissing(account, each) : machine.missing.includes(each))}
          {...(machine !== undefined && { missingTip: t.machinePanel.view.addNoCli(machine.name) })}
          busy={busy}
          onPick={(each) => to({ ...target, agent: each, way: machine === undefined ? drafts[each]?.way : undefined })}
        />
      </div>
      <DialogFailure>{refusal}</DialogFailure>
      {backFoot}
    </>
  )

  const hubAddStep = (of: Provider): ReactNode => {
    if (copyNeeded || cliMissing(account, of)) return agentStep()
    if (checking) return <div className="add-package__body" role="status">{t.addAccount.checkingCli}</div>
    if (candidate != null) {
      return (
        <>
          <div className="add-package__body">
            <p className="add-package__lead">{t.addAccount.existingCli}</p>
            <p className="add-package__label account-add__identity">{candidate.status.email ?? candidate.status.orgName ?? t.account.agents[of]}</p>
          </div>
          <DialogFailure>{refusal}</DialogFailure>
          <footer className="add-package__foot account-add__cli-foot">
            {back !== null && <button type="button" className="button" disabled={sending} onClick={back}>← {t.account.back}</button>}
            <span className="add-package__spacer" />
            <button type="button" className="button" disabled={sending} onClick={() => to({ ...target, way: WAYS[of][0]!.id })}>{t.addAccount.otherAccount}</button>
            <button type="button" className="button button--primary account-add__use-cli" disabled={sending} onClick={async () => {
              before.current = account.accounts.map((entry) => entry.key)
              setHeld({ agent: of, account: candidate })
              if (await send('account/global', { agent: of })) done()
            }}>{t.addAccount.useCli}</button>
          </footer>
        </>
      )
    }
    const here = tokenHere(failure)
    const keepHere = async (folder: string) => {
      const { token, ...asked } = tokenBody(draftOf(drafts, of), sameChoices(account.accounts))
      if (await send('account/token', { ...asked, token, sameAs: folder })) done()
    }
    return (
      <HubWays
        provider={of}
        way={way}
        draft={draftOf(drafts, of)}
        onDraft={(draft) => setDrafts((current) => ({ ...current, [of]: draft }))}
        onPick={pickWay}
        back={back}
        sending={sending}
        failure={refusal}
        {...(here !== null && { keep: <KeepToken account={here.account} disabled={sending} onKeep={() => void keepHere(here.folder)} /> })}
        aws={account.aws}
        readAws={() => void send('account/aws')}
        gcloud={account.gcloud}
        readGcloud={() => void send('account/gcloud')}
        azure={account.azure}
        readAzure={() => void send('account/azure')}
        accounts={account.accounts}
        issues={issues}
        onSubmit={async (chosen, draft) => {
          before.current = account.accounts.map((entry) => entry.key)
          if (onToken(of, chosen, draft)) {
            const { token, ...asked } = tokenBody(draft, sameChoices(account.accounts))
            // With none pasted one is issued, and the window closes as a sign-in's does, once that run ends.
            if (String(token).trim() === '') await send('account/setupToken', asked)
            else if (await send('account/token', { ...asked, token })) done()
          } else if (chosen.kind === 'cloud') {
            if (await send('account/cloud', cloudBody(draft.name, draft.cloud ?? EMPTY_CLOUD))) setCloudAdded(true)
          } else if (chosen.kind === 'key') {
            if (await send('account/api', { name: draft.name, key: draft.key, agent: of, ...(chosen.id === 'go' && { provider: 'opencode-go' }) })) done()
          } else {
            await sign(undefined, chosen.method)
          }
        }}
      />
    )
  }

  // A folder of unknown way may go instead of getting a key (BTN-1684).
  const there = machine === undefined || step.do !== 'choose' || step.folder === undefined ? undefined : machine.accounts.find((each) => each.key === step.folder)
  const extra = there !== undefined && folderWay(there, account.accounts) === 'unknown'
    && <button type="button" className="button button--danger" disabled={busy} onClick={() => setRemoving(true)}>{t.machinePanel.view.keyRemove}</button>
  const hubRefused = failure === null ? null : <>{refusal} <NoticeFixButton project={null} notice={failure} /></>

  const body = (): ReactNode => {
    if (cloudAdded) return <CloudAdded account={account} before={before.current} onDone={done} />
    if (owned) {
      return (
        <>
          <LoginBody state={state} machine={machine} login={login} sending={sending} send={steps} chosen={chosen} />
          <DialogFailure>{refusal}</DialogFailure>
          {running && (
            <footer className="add-package__foot">
              {!again && <button type="button" className="button" disabled={sending} onClick={() => setAsking('stopBack')}>← {t.account.back}</button>}
              <span className="add-package__spacer" />
              {again && <button type="button" className="button" disabled={sending} onClick={() => void leave()}>{t.account.cancelLogin}</button>}
            </footer>
          )}
        </>
      )
    }
    if (step.do === 'where') return <PlacePick places={places()} initial={defaultPlace(location.pathname, location.search, state.machineSignIns)} onNext={(on) => to({ ...target, on })} />
    if (offline) return <><div className="add-package__body"><p className="notice notice--warn">{t.machinePanel.view.accountsOffline(machine.name)}</p></div>{backFoot}</>
    const at = machine === undefined ? undefined : { machine, accounts: account.accounts, busy, failure: refusal }
    switch (step.do) {
      case 'agent':
        return agentStep()
      case 'install':
        return <MachineCliInstall machine={machine!} agent={provider} {...(back !== null && { back })} />
      case 'add':
        return at === undefined
          ? hubAddStep(provider)
          : <MachineWays {...at} provider={provider} way={way} onWay={pickWay} {...(back !== null && { back })} onSign={(method) => void sign(undefined, method)} onAdded={done} />
      case 'claude':
        return at === undefined
          ? <HubClaudeStep plan={plan} step={step} preset={step.preset} tied={step.tied} issues={issues} busy={busy} failure={hubRefused} onFull={() => void sign(step.folder, undefined)} onDone={done} onCancel={close} />
          : <MachineClaudeSign {...at} preset={step.preset} {...(step.hubKey !== undefined ? { of: step.hubKey } : step.folder !== undefined && { folder: step.folder })} onFull={() => void sign(step.folder, undefined)} onAdded={done} />
      case 'token': {
        const of = account.accounts.find((each) => each.key === step.hubKey)
        return <TokenStep plan={plan} step={step} who={of?.status?.email ?? who} issues={issues} onDone={done} onCancel={close} />
      }
      case 'key':
        return at === undefined
          ? <KeyStep plan={plan} step={step} word={hubEntry !== undefined && keyWord(hubEntry) === 'token' ? 'token' : 'key'} onDone={done} onCancel={close} />
          : <MachineKeyForm machine={{ id: machine!.machine, name: machine!.name }} agents={[provider]} {...(step.folder !== undefined && { folder: step.folder })} replace={step.replace === true} busy={busy} onAdded={done} />
      case 'sign':
        return <SignStep lead={leadOf(provider, step.method)} busy={busy} failure={machine === undefined ? hubRefused : refusal} onSign={() => void sign(step.folder, step.method)} />
      case 'choose':
        return at === undefined
          ? <ChooseStep agent={provider} ways={step.ways} way={chooseWay} onWay={pickWay} busy={busy} failure={hubRefused} onSign={() => void sign(step.folder, chooseWay.method)} />
          : <MachineWays {...at} provider={provider} way={chooseWay} onWay={pickWay} ways={step.ways} {...(step.folder !== undefined && { folder: step.folder })} extra={extra} onSign={(method) => void sign(step.folder, method)} onAdded={done} />
      case 'global':
        return (
          <SignStep lead={t.machinePanel.view.useGlobalTip(machine!.name)} action={t.machinePanel.view.useGlobal} busy={busy} failure={refusal}
            onSign={() => void send('machines/useGlobal', { machine: machine!.machine, agent: provider }).then((ok) => { if (ok) done() })} />
        )
      case 'terminal':
        return <TerminalStep command={step.command} />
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
          <h2 id={heading} className="add-package__title">{title}</h2>
          <button type="button" className="panel__close" aria-label={running && again ? t.account.cancelLogin : t.common.close} disabled={running && sending} onClick={() => void leave()}>
            <CloseIcon />
          </button>
        </header>
        {body()}
      </div>
      {copyNeeded && (
        <CliDownloadDialog
          key={provider}
          provider={provider}
          stay
          onClose={() => (picked ? void navigate(-1) : to({ on: target.on }, true))}
        />
      )}
      {removing && machine !== undefined && there !== undefined && (
        <RemoveFolder machine={machine.machine} folder={there.key} way="unknown" busy={busy} onClose={() => setRemoving(false)} />
      )}
      {asking === 'discard' && (
        <ConfirmDialog
          {...t.addAccount.discard}
          busy={false}
          onClose={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null)
            close()
          }}
        />
      )}
      {(asking === 'stopClose' || asking === 'stopBack') && (
        <ConfirmDialog
          {...t.addAccount.stop}
          busy={sending}
          onClose={() => setAsking(null)}
          onConfirm={() => {
            const then = asking
            setAsking(null)
            void cancelLogin().then(() => then === 'stopClose' && close())
          }}
        />
      )}
    </dialog>
  )
}
