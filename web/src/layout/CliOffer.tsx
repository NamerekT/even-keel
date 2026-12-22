import { useEffect, useId, useRef, useState } from 'react'
import type { CliCopyView } from '../../../src/agent/cli-state.js'
import { needsCheckedCli } from '../../../src/agent/providers.js'
import type { MachineSignIn } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CommandBlock } from '../ui/blocks.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { CloseIcon } from '../ui/icons.js'
import type { CliSource } from './cliLock.js'
import { cliOfferOf, type CliAction, type CliHere } from './cliOfferOf.js'
import { cliText, installCommand } from './cliText.js'
import { InstallButton, InstallOutput, installOf } from './CliInstall.js'
import './cliCopies.css'
import '../tools/addPackage.css'

export const titleOf = (provider: string) => (t.account.agents as Record<string, string>)[provider] ?? provider
export const mb = (bytes: number) => Math.ceil(bytes / 1_000_000)

/**
 * A download's line (`docs/design.md`, "Download"). The meter's box holds the name (13 px), a full-height divider,
 * a 6 px pill bar (`--accent` on `--surface-muted`, 240 px, shrinking on a narrow screen), a short divider and
 * "A of B MB" in 12 px muted tabular figures; before the size is known it says "Preparing download…", at the full
 * size "Verifying and unpacking…". On a narrow screen the box wraps under the words. `copy` is the hub's own or a
 * machine elsewhere's download (`CliCopyProgress`).
 */
export function CliProgress({ provider, copy }: { provider: string; copy: Pick<CliCopyView, 'received' | 'total'> }) {
  const text = cliText()
  return <div className="cli-copy__progress" role="status">
    <span>{text.progress}</span>
    <span className="cli-copy__meter">
      <span className="cli-copy__name">{titleOf(provider)}</span>
      <progress aria-label={`${text.progress}: ${titleOf(provider)}`} max={copy.total || undefined} value={copy.total ? copy.received : undefined} />
      <span className="cli-copy__bytes">{copy.total === 0 ? text.preparing : copy.received === copy.total ? text.installing : text.size((copy.received / 1_000_000).toFixed(1), (copy.total / 1_000_000).toFixed(1))}</span>
    </span>
  </div>
}

type OwnCopy = 'checked' | 'latest'

/**
 * The one place a source of a CLI is switched (BTN-603, BTN-1830): a copy already downloaded is switched to at once, one
 * that is not asks first — the dialog's "Download" writes the source and starts the download (`cli/download`), "Cancel"
 * leaves the source as it was. With `onPick` (a form, BTN-682) the pick only goes into the form: the consent is asked
 * once the form is saved (`useCommand`). `onDone` follows a switch or a download that went through.
 */
export function useCliSwitch(provider: string, { onPick, onDone }: { onPick?: (source: CliSource) => void; onDone?: (source: CliSource) => void } = {}) {
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const [asking, setAsking] = useState<OwnCopy | null>(null)
  const copy = state?.cliCopies?.[provider]
  const done = (source: CliSource) => (ok: boolean) => { if (ok) onDone?.(source) }
  /** `latest` — Even Keel's copy of the newest release (BTN-1539): a downloaded one is switched to with a look for a newer one. */
  const pick = (source: CliSource = 'checked') => {
    if (onPick) onPick(source)
    else if (source === 'system') void send('cli/system', { agent: provider }).then(done(source))
    else if (source === 'checked' && copy?.checkedStatus === 'ready') void send('cli/checked', { agent: provider }).then(done(source))
    else if (source === 'latest' && copy?.latest != null) void send('cli/download', { agent: provider, source }).then(done(source))
    else setAsking(source)
  }
  const dialog = asking !== null
    ? <CliConsentDialog provider={provider} source={asking} onClose={(ok) => { setAsking(null); if (ok) onDone?.(asking) }} />
    : null
  return { pick, dialog, sending, failure }
}

function CliConsentDialog({ provider, source, onClose }: { provider: string; source: OwnCopy; onClose: (downloaded: boolean) => void }) {
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const copy = state?.cliCopies?.[provider]
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const backdrop = useBackdropClose(dialog, () => onClose(false))
  useEffect(() => { dialog.current?.showModal() }, [])
  if (!copy) return null
  const text = cliText()
  return <dialog ref={dialog} className="add-package add-package--narrow" aria-labelledby={heading} onCancel={(event) => { event.preventDefault(); onClose(false) }} {...backdrop}>
    <div className="add-package__frame">
      <header className="add-package__head">
        <h2 id={heading} className="add-package__title">{source === 'latest' ? text.askLatest(titleOf(provider), mb(copy.approximate)) : text.ask(titleOf(provider), copy.version, mb(copy.approximate))}</h2>
        <button type="button" className="panel__close" aria-label={t.common.close} onClick={() => onClose(false)}><CloseIcon /></button>
      </header>
      <div className="add-package__body">
        <p className="add-package__question">{source === 'latest' ? text.askLatestNote : text.askNote}</p>
      </div>
      <DialogFailure>{failure && say(failure)}</DialogFailure>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="button" className="button" disabled={sending} onClick={() => onClose(false)}>{t.common.cancel}</button>
        <button type="button" className="button button--primary" disabled={sending} onClick={async () => { if (await send('cli/download', { agent: provider, ...(source === 'latest' ? { source } : {}) })) onClose(true) }}>{text.start}</button>
      </footer>
    </div>
  </dialog>
}

/** The command a button sends; `checked` goes through `useCliSwitch` instead, for its consent. */
function commandOf(action: Exclude<CliAction, 'checked'>, provider: string, copy: CliCopyView | undefined, machine?: string): [string, Record<string, unknown>?] {
  switch (action) {
    case 'install': return machine !== undefined ? ['machines/installCli', { machine, agent: provider }] : ['account/installCli', { agent: provider }]
    case 'again': return machine !== undefined ? ['machines/checkClis', { machine }] : ['cli/check']
    case 'fetch': return ['machines/copyAgain', { machine, agent: provider }]
    case 'latest': return ['cli/download', { agent: provider, source: 'latest' }]
    case 'system': return ['cli/system', { agent: provider }]
    default: return ['cli/download', { agent: provider, ...(copy?.source === 'latest' ? { source: 'latest' } : {}) }]
  }
}

/**
 * One button of a CLI's offer: its label and the command it sends, the same wherever it stands. `send` is the caller's
 * `useCommand`, so the place shows the failure; `pick` its `useCliSwitch`, for `checked`.
 */
export function CliButton({ action, provider, machine, primary = false, busy, send, pick, after }: {
  action: CliAction
  provider: string
  /** The machine elsewhere the button is for; none — the hub. */
  machine?: MachineSignIn
  primary?: boolean
  busy: boolean
  send: (name: string, body?: Record<string, unknown>) => Promise<boolean>
  pick?: (source: CliSource) => void
  /** After the command went through. */
  after?: () => void
}) {
  const { state } = useLive()
  if (!state) return null
  const copy = state.cliCopies?.[provider]
  const text = cliText()
  if (action === 'install') {
    const install = installOf(machine !== undefined ? machine.install : state.account.install, provider)
    return <InstallButton primary={primary} install={install} busy={busy} onInstall={() => void send(...commandOf(action, provider, copy, machine?.machine)).then((ok) => { if (ok) after?.() })} />
  }
  const size = mb(copy?.approximate ?? 0)
  const label = { checked: text.switch, latest: text.latestDownload(size), download: text.download(size), retry: text.retry, fetch: text.retry, system: text.system, again: text.again }[action]
  const run = async () => {
    if (action === 'checked') return pick?.('checked')
    if (await send(...commandOf(action, provider, copy, machine?.machine))) after?.()
  }
  return <button type="button" className={`button button--small${primary ? ' button--primary' : ''}`} disabled={busy} onClick={() => void run()}>{label}</button>
}

/**
 * The offer of an agent's CLI (BTN-1830), the one component of every place that offers a copy: a card, an account
 * dialog, a chain waiting for consent, and the step of a machine elsewhere without the CLI (`machine`). `cliOfferOf`
 * picks the buttons from the hub's copy and the place, so a machine in a container gets the checked copy and the latest
 * as the hub does, and one outside it "Install" with its own command. `primary` — it stands in a dialog: the download is
 * the primary button; `bar` — a line of the header's band.
 */
export function CliOffer({ provider, machine, onDownload, onSystem, primary = false, bar = false }: {
  provider: string
  machine?: MachineSignIn
  onDownload?: () => void
  onSystem?: () => void
  primary?: boolean
  bar?: boolean
}) {
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const switcher = useCliSwitch(provider, { onDone: onDownload })
  const copy = state?.cliCopies?.[provider]
  if (!state || (!copy && machine === undefined)) return null
  const text = cliText()
  const runs = machine !== undefined ? machine.installs?.[provider] : copy?.installable ? state.account.installs?.[provider] : undefined
  const here: CliHere = machine !== undefined
    ? { missing: true, installable: runs !== undefined, ...(runs !== undefined && { runs }), machine: machine.name }
    : { missing: !copy?.system, installable: copy?.installable ?? false, ...(runs !== undefined && { runs }) }
  const offer = cliOfferOf(copy, here, { systemAllowed: !needsCheckedCli(provider, state.config.shared.execution[provider]), emphasis: primary || machine !== undefined })
  if (offer === null) return null
  const install = installOf(machine !== undefined ? machine.install : state.account.install, provider)
  const busy = sending || switcher.sending
  const line = bar && offer.problem === 'missing' && offer.install === null
  const view = t.machinePanel.view
  const title = titleOf(provider)
  const failed = <p className="notice notice--error">{say({ code: 'agent.copyFailed', params: { title } })}</p>
  const lead = machine !== undefined
    ? <>
      {offer.problem === 'failed' ? failed : offer.problem === 'missing' && <p>{view.copyWaiting(machine.name)}</p>}
      {offer.install !== null && <p>{offer.install === 'none' ? view.installNone(title, machine.name) : view.installLead(title, machine.name)}</p>}
      {offer.install === 'command' && runs !== undefined && <CommandBlock command={runs} />}
    </>
    : <>
      {line ? <span>{text.missingNamed(title)}</span> : offer.problem === 'failed' ? failed : offer.problem === 'missing' && !primary && <p>{text.missing}</p>}
      {offer.install === 'none' && <p>{text.noInstall}</p>}
      {offer.install === 'command' && <><p>{runs === undefined ? text.installingCli : text.installVia}</p><CommandBlock command={runs ?? installCommand(provider, state.platform)} /></>}
    </>
  const after = (action: CliAction) => action === 'system' ? onSystem : action === 'again' || action === 'install' || action === 'fetch' ? undefined : onDownload
  // The machine's own download of the copy the hub runs (BTN-2012); before it tells any, a moving line while it is on the link.
  const fetching = offer.state === 'coming' && machine !== undefined && copy !== undefined && copy.source !== 'system' ? machine.copies?.[provider]?.[copy.source] : undefined
  // A failed one is downloaded again there (BTN-2015): "Check again" would not start it.
  const actions: CliAction[] = fetching?.status === 'downloading' ? [] : fetching?.status === 'failed' ? ['fetch'] : offer.actions
  return <div className={line ? 'banner__inner' : 'cli-copy'}>
    {offer.state === 'progress' && copy && <CliProgress provider={provider} copy={copy} />}
    {offer.state === 'coming' && machine !== undefined && <>
      <p>{copy?.source === 'latest' ? view.latestComing(machine.name) : view.checkedComing(machine.name)}</p>
      {fetching?.status === 'failed'
        ? <p className="notice notice--error">{view.copyFailed(title, machine.name)}</p>
        : machine.online && <CliProgress provider={provider} copy={fetching ?? { received: 0, total: 0 }} />}
    </>}
    {offer.state !== 'progress' && <>
      {offer.state === 'offer' && lead}
      {offer.install === 'command' && runs !== undefined && install !== null && <InstallOutput install={install} title={title} />}
      {actions.length > 0 && <div className={line ? 'banner__actions' : 'cli-copy__actions'}>
        {actions.map((action) => <CliButton key={action} action={action} provider={provider} machine={machine} primary={action === offer.primary || action === 'fetch'} busy={busy} send={send} pick={switcher.pick} after={after(action)} />)}
      </div>}
      {machine !== undefined && actions.some((action) => action === 'checked' || action === 'latest') && <p className="cli-copy__aside">{view.checkedNote}</p>}
    </>}
    {[failure, switcher.failure].map((each, index) => each && <p key={index} className="notice notice--error">{say(each)}</p>)}
    {switcher.dialog}
  </div>
}
