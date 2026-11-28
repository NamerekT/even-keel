import { useEffect, useId, useRef, useState } from 'react'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Banner } from './Banner.js'
import { cliText } from './cliText.js'
import { CliButton, CliOffer, mb, titleOf } from './CliOffer.js'
import './cliCopies.css'
import { CloseIcon } from '../ui/icons.js'
import '../tools/addPackage.css'

const EVENT = 'even-keel:cli-consent'
export function requestCli(provider: string) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: provider }))
}

/** The copy of a provider in a dialog: what it is, then the offer every place shows (`CliOffer`). */
export function CliDownloadDialog({ provider, onClose, stay = false }: { provider: string; onClose: () => void; stay?: boolean }) {
  const { state } = useLive()
  const copy = state?.cliCopies?.[provider]
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const backdrop = useBackdropClose(dialog, onClose)
  useEffect(() => { dialog.current?.showModal() }, [])
  if (!copy) return null
  const text = cliText()
  return <dialog ref={dialog} className="add-package add-package--narrow" aria-labelledby={heading} onCancel={(event) => { event.preventDefault(); onClose() }} {...backdrop}>
    <div className="add-package__frame">
      <header className="add-package__head"><h2 id={heading} className="add-package__title">{copy.source === 'system' ? titleOf(provider) : copy.source === 'latest' ? text.latestTitle : text.title}</h2>
        <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}><CloseIcon /></button>
      </header>
      <div className="add-package__body">
        {copy.source === 'checked' && copy.status !== 'downloading' && <p>{text.about(titleOf(provider), copy.version, mb(copy.approximate))}</p>}
        {copy.source === 'latest' && copy.status !== 'downloading' && <p>{text.aboutLatest(titleOf(provider), mb(copy.approximate))}</p>}
        <CliOffer provider={provider} primary onDownload={stay ? undefined : onClose} onSystem={stay ? undefined : onClose} />
      </div>
    </div>
  </dialog>
}

export function CliConsent() {
  const { state } = useLive()
  const [provider, setProvider] = useState<string | null>(null)
  useEffect(() => {
    const open = (event: Event) => setProvider((event as CustomEvent<string>).detail)
    window.addEventListener(EVENT, open)
    return () => window.removeEventListener(EVENT, open)
  }, [])
  if (provider === null || !state?.cliCopies?.[provider]) return null
  return <CliDownloadDialog provider={provider} onClose={() => setProvider(null)} />
}

export function CliCopiesBanner() {
  const { state } = useLive()
  const used = new Set([state?.config.shared.provider, ...Object.values(state?.config.projects ?? {}).map((project) => project.provider)])
  const copies = Object.entries(state?.cliCopies ?? {})
  const failed = copies.filter(([, copy]) => copy.status === 'failed')
  const shown = copies.filter(([provider, copy]) => copy.status === 'downloading' || (copy.status !== 'failed' && ((used.has(provider) && copy.source !== 'system' && copy.status === 'missing') || state?.chain.active.some((chain) => chain.error?.code === 'agent.copyMissing' && chain.error.params.agent === provider))))
  return <>
    <Banner tone="info" role="status">{shown.length > 0 ? <div className="banner__inner cli-copy__banner">{shown.map(([provider]) => <CliOffer key={provider} provider={provider} bar />)}</div> : null}</Banner>
    <Banner tone="error">{failed.length > 0 ? <div className="cli-copy__failed">{failed.map(([provider]) => <CliRetry key={provider} provider={provider} />)}</div> : null}</Banner>
  </>
}

/** A failed download in the header: the error at the left, the retry at the right; the red band carries the colour. */
function CliRetry({ provider }: { provider: string }) {
  const { send, sending, failure } = useCommand()
  return <div className="banner__inner">
    <span>{say(failure ?? { code: 'agent.copyFailed', params: { title: titleOf(provider) } })}</span>
    <span className="banner__actions">
      <CliButton action="retry" provider={provider} busy={sending} send={send} />
    </span>
  </div>
}
