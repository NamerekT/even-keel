import { useEffect, useState, type ReactNode } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { Band, CommandBlock } from '../ui/blocks.js'
import { FoldPresence } from '../ui/Fold.js'
import { CloseIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { useBrowserSwitch } from './browserOffer.js'
import { closeHint, fileHint, hintMark, useClosedHints, type FileHint } from './fileHint.js'
import type { FileOpening, OpeningState } from './fileOpening.js'
import { tabWays, useTabHost } from './liveTabs.js'

/** How often the tab asks whether the browser has come. */
const ENGINE_MS = 5_000
/** A browser that starts would not show the file either. */
const NO_HELP = ['browser.noEngine', 'browser.noFolder', 'browser.fileOutside', 'browser.noFile', 'browser.notPage', 'browser.machineOld']

/**
 * The line over an HTML shown in the isolated frame: what is not loaded there, and the way to the browser that is late or
 * did not start (BTN-2476), or the browser package to turn on, or what keeps the browser of a project that has it on
 * (BTN-2224). Once the machine has got a browser it lacked, the file moves to a live tab. `appear` — it comes over a page on view.
 * `beside` — the file loads something from beside it: one that does not is shown whole, and only a late or failed start has a
 * line over it (BTN-2484).
 */
export function FileHintBand({ opening, beside, appear = false }: { opening: FileOpening; beside: boolean; appear?: boolean }) {
  const { session, state: at, quiet } = opening
  const project = useTabHost()?.project
  const { state } = useLive()
  const closed = useClosedHints()
  const hint = beside ? fileHint(state?.packages, project, at.is === 'refused' ? at.why : null) : null
  const mark = hint === null ? null : hintMark(project!, hint)
  const shown = hint !== null && !closed.includes(mark!)

  const waits = shown && hint.is === 'why'
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => void opening.again(), ENGINE_MS)
    return () => clearInterval(timer)
  }, [waits])
  // The package's own check asks for the browser too, but only once its plugin is installed on that machine.
  const unasked = waits && hint.cause === undefined
  useEffect(() => {
    if (unasked) tabWays.install(session).catch(() => {})
  }, [unasked, session])

  const late = !quiet && !(at.is === 'refused' && NO_HELP.includes(at.why.code))
  return (
    <FoldPresence appear={appear}>
      {shown ? (
        <HintBand hint={hint} project={project!} onRetry={() => tabWays.install(session).then(opening.again)} onDismiss={() => closeHint(mark!)} />
      ) : (
        late && <LateBand state={at} opening={opening} beside={beside} />
      )}
    </FoldPresence>
  )
}

function LateBand({ state, opening, beside }: { state: OpeningState; opening: FileOpening; beside: boolean }) {
  const words = t.session.chat.file.hint
  const now = state.is === 'starting' ? 'starting' : state.is === 'ready' ? 'open' : 'again'
  return (
    <FileBand
      onClose={opening.hush}
      action={
        <Tipped inline acts off={state.is !== 'refused'} tip={state.is === 'refused' ? say(state.why) : ''}>
          <button type="button" className="button button--small file-band__act" disabled={now === 'starting'} onClick={now === 'open' ? opening.show : opening.retry}>
            {(['starting', 'open', 'again'] as const).map((each) => (
              <span key={each} aria-hidden={each !== now || undefined}>
                {words[each]}
              </span>
            ))}
          </button>
        </Tipped>
      }
    >
      <span>{beside ? words.unseenBeside : words.unseen}</span>
    </FileBand>
  )
}

function FileBand({ action, onClose, children }: { action: ReactNode; onClose: () => void; children: ReactNode }) {
  const words = t.session.chat.file.hint
  return (
    <Band
      tone="note"
      className="file-band"
      action={
        <>
          {action}
          <Tipped inline acts tip={words.close} className="file-band__close">
            <button type="button" className="icon-button" aria-label={words.close} onClick={onClose}>
              <CloseIcon />
            </button>
          </Tipped>
        </>
      }
    >
      {children}
    </Band>
  )
}

function HintBand({ hint, project, onRetry, onDismiss }: { hint: FileHint; project: string; onRetry: () => Promise<void>; onDismiss: () => void }) {
  const words = t.session.chat.file.hint
  const { button, failure } = useBrowserSwitch(project, hint.is)
  const [trying, setTrying] = useState(false)
  const [refused, setRefused] = useState<Notice | null>(null)
  const retry = async () => {
    setTrying(true)
    setRefused(null)
    try {
      await whilePressed(onRetry)
    } catch (error) {
      setRefused(noticeOf(error))
    } finally {
      setTrying(false)
    }
  }
  const stuck = hint.is === 'why' && hint.cause !== undefined && hint.cause.code !== 'browser.installing'
  const error = failure ?? (stuck ? refused : null)
  const lacks = hint.is === 'why' && hint.cause?.code === 'browser.noLibraries' ? hint.cause.params : null
  return (
    <FileBand
      onClose={onDismiss}
      action={
        <>
          {hint.is === 'offer' && button(hint.name)}
          {stuck && (
            <button type="button" className="button button--small" disabled={trying} onClick={() => void retry()}>
              {words.retry}
            </button>
          )}
        </>
      }
    >
      <span>{words.notLoaded} {hint.is === 'offer' ? `${words.offer} ${t.session.browserOffer.download}` : whyText(hint.cause)}</span>
      {lacks !== null && <CommandBlock command={String(lacks.command)} />}
      {error !== null && <span className="file-band__error" role="alert">{say(error)}</span>}
    </FileBand>
  )
}

function whyText(cause: Notice | undefined): string {
  const words = t.session.chat.file.hint
  switch (cause?.code) {
    case undefined:
    case 'browser.installing':
      return words.installing
    case 'browser.offline':
      return words.offline
    case 'browser.installFailed':
      return words.failed
    case 'browser.noLibraries':
      return words.libraries(String(cause.params.library))
    default:
      return say(cause!)
  }
}
