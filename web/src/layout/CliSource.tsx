import { useEffect, useId, useRef } from 'react'
import { say, sayAtField, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { CommandBlock } from '../ui/blocks.js'
import { Tipped } from '../ui/Tipped.js'
import { CliButton, CliProgress, mb, titleOf, useCliSwitch } from './CliOffer.js'
import { cliLockOf, type CliSource } from './cliLock.js'
import { cliText, installCommand } from './cliText.js'
import { InstallOutput, installOf } from './CliInstall.js'
import { OpenCodeMove } from './OpenCodeMove.js'
import './cliCopies.css'

/**
 * Which CLI a provider's sessions run on (BTN-603): the installed one or Even Keel's checked copy, two radios. Neither
 * is marked while the source is the installed CLI and there is none: the install command stands under them then. The
 * copy's download shows its progress, a missing or failed one its button. `execution` — the mode the form holds: one that
 * runs only on the copy (BTN-610) moves to the copy as a pick of it would, and keeps the installed one shut (`cliLockOf`).
 * With `onPick` the choice is a form's field (/settings, BTN-682): a pick goes there, `picked` is the form's unsaved
 * one, and the service gets it with the form, the copy's download asked after the save; without it (the setup wizard)
 * a pick is sent at once. The switch and its consent are `useCliSwitch`'s, the buttons `CliButton`s (BTN-1830).
 */
export function CliSourceChoice({ provider, label, execution, picked, onPick }: {
  provider: string
  label?: string
  execution?: string
  picked?: CliSource
  onPick?: (source: CliSource) => void
}) {
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const checked = useCliSwitch(provider, { onPick })
  const name = useId()
  const copy = state?.cliCopies?.[provider]
  const source = picked ?? copy?.source
  const lock = cliLockOf(provider, execution)
  const locked = lock === 'picked'
  const wasLocked = useRef(locked)
  useEffect(() => {
    if (locked && !wasLocked.current && copy !== undefined && source !== 'checked') checked.pick()
    wasLocked.current = locked
  }, [locked])
  if (!copy) return null
  const text = cliText()
  const chosen = source === 'checked' || source === 'latest' ? source : copy.system ? 'system' : null
  const busy = sending || checked.sending
  // The service runs the same command itself where it can (BTN-1502).
  const runs = state.account.installs?.[provider]
  const install = installOf(state.account.install, provider)
  const download = <CliButton action={copy.status === 'failed' ? 'retry' : 'download'} provider={provider} busy={busy} send={send} />
  // Offered only where nobody can install the CLI (BTN-1539), or kept while it is the choice.
  const latest = copy.latest !== undefined && (!copy.installable || source === 'latest' || copy.source === 'latest')
  const latestReady = copy.latest !== undefined && copy.latest !== null ? copy.latest : null
  const pickYours = () => checked.pick('system')
  const yours = <label className="settings__check">
    <input type="radio" name={name} checked={chosen === 'system'} disabled={!copy.system || busy || locked} onChange={pickYours} />
    {copy.system ? text.yours(copy.installed ?? null) : text.yoursMissing}
  </label>
  return <div className="cli-source">
    <div className="cli-source__options" role="radiogroup" aria-label={label ?? text.which}>
      {locked ? <Tipped tip={t.shared.cliLocked} focusable>{yours}</Tipped> : yours}
      <label className="settings__check">
        <input type="radio" name={name} checked={chosen === 'checked'} disabled={busy} onChange={() => checked.pick('checked')} />
        {copy.checkedStatus === 'ready' ? text.checkedReady(copy.version) : text.checkedOffer(copy.version, mb(copy.approximate))}
      </label>
      {latest && <label className="settings__check">
        <input type="radio" name={name} checked={chosen === 'latest'} disabled={busy || locked} onChange={() => checked.pick('latest')} />
        {latestReady !== null ? text.latestReady(latestReady) : text.latestOffer(mb(copy.approximate))}
      </label>}
    </div>
    {chosen === null && copy.status !== 'downloading' && (copy.installable ? <>
      {runs !== undefined && <p className="cli-source__lead">{text.installVia}</p>}
      <div className="cli-source__install">
        <CommandBlock command={runs ?? installCommand(provider, state.platform)} />
        <div className="cli-source__buttons">
          <CliButton action="again" provider={provider} busy={busy} send={send} />
          {runs !== undefined && <CliButton action="install" provider={provider} primary busy={busy} send={send} />}
        </div>
      </div>
      {runs !== undefined && install !== null && <InstallOutput install={install} title={titleOf(provider)} />}
    </> : <p className="cli-source__empty">{text.noInstall}</p>)}
    {copy.status === 'downloading' && <div className="cli-copy"><CliProgress provider={provider} copy={copy} /></div>}
    {copy.status === 'failed' && <div className="cli-source__problem">
      <p className="notice notice--error">{say({ code: 'agent.copyFailed', params: { title: titleOf(provider) } })}</p>
      {download}
    </div>}
    {copy.source !== 'system' && source === copy.source && copy.status === 'missing' && <div className="cli-source__problem">
      <span>{text.missing}</span>
      {download}
    </div>}
    {(picked === 'checked' && copy.source !== 'checked' && copy.checkedStatus === 'missing' || picked === 'latest' && copy.source !== 'latest' && latestReady === null) && <p className="cli-source__state">{text.onSave}</p>}
    {[failure, checked.failure].map((each, index) => each && <p key={index} className="notice notice--error">{sayAtField(each)}</p>)}
    {checked.dialog}
    {provider === 'opencode' && <OpenCodeMove />}
  </div>
}
