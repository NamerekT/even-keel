import { useEffect, useRef, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { useCommand, useLanding } from '../live/useCommand.js'
import { Band, CommandBlock } from '../ui/blocks.js'
import { FoldPresence } from '../ui/Fold.js'
import { CloseIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { closeHint, fileHint, hintMark, useClosedHints, type FileHint } from './fileHint.js'
import { keepRefusal, tabWays, takeRefusal, useTabHost, type TabHostState } from './liveTabs.js'
import { useOpenTab, type TabViewProps } from './useChatPanel.js'

/** How often the tab asks whether the browser has come. */
const ENGINE_MS = 5_000
/** The package shows as on within this after the service took the press. */
const TURN_ON_MS = 15_000

/**
 * The line over an HTML shown in the isolated frame (BTN-2224): what is not loaded there, and the browser package to turn
 * on, or what keeps the browser of a project that has it on. Once the machine has a browser the file moves to a live tab.
 */
export function FileHintBand({ tab, onClose }: Pick<TabViewProps, 'tab' | 'onClose'>) {
  const host = useTabHost()
  if (host === null || host.session === '' || tab.file === undefined) return null
  return <Hint key={host.session} tab={tab} path={tab.file.path} host={host} onClose={onClose} />
}

function Hint({ tab, path, host: { session, project }, onClose }: Pick<TabViewProps, 'tab' | 'onClose'> & { path: string; host: TabHostState }) {
  const { state } = useLive()
  const openTab = useOpenTab()
  const closed = useClosedHints()
  const [refusal, setRefusal] = useState<Notice | null>(() => takeRefusal(session, tab.ref))
  const hint = fileHint(state?.packages, project, refusal)
  const mark = hint === null ? null : hintMark(project!, hint)
  const shown = hint !== null && !closed.includes(mark!)

  const here = useRef(true)
  const asking = useRef(false)
  const ask = async () => {
    if (asking.current) return
    asking.current = true
    try {
      const page = await tabWays.open(session, { file: path })
      if (!here.current) return
      openTab({ kind: 'page', ref: page, title: tab.title, file: { ref: tab.ref, path } })
      onClose()
    } catch (error) {
      const why = noticeOf(error)
      // The service restarts or the machine is away for a moment: what was known of the browser still holds.
      if (!why.code.startsWith('browser.') || why.code === 'browser.machineOffline') return
      keepRefusal(session, tab.ref, why)
      if (here.current) setRefusal(why)
    } finally {
      asking.current = false
    }
  }
  const again = useRef(ask)
  again.current = ask
  useEffect(() => {
    here.current = true
    void again.current()
    return () => void (here.current = false)
  }, [])

  const waits = shown && hint.is === 'why'
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => void again.current(), ENGINE_MS)
    return () => clearInterval(timer)
  }, [waits])
  // The package's own check asks for the browser too, but only once its plugin is installed on that machine.
  const unasked = waits && hint.cause === undefined
  useEffect(() => {
    if (unasked) tabWays.install(session).catch(() => {})
  }, [unasked, session])

  return (
    <FoldPresence>
      {shown && (
        <HintBand hint={hint} project={project!} onRetry={() => tabWays.install(session).then(ask)} onDismiss={() => closeHint(mark!)} />
      )}
    </FoldPresence>
  )
}

function HintBand({ hint, project, onRetry, onDismiss }: { hint: FileHint; project: string; onRetry: () => Promise<void>; onDismiss: () => void }) {
  const words = t.session.chat.file.hint
  const { send, failure } = useCommand()
  const landing = useLanding(hint.is, TURN_ON_MS)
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
    <Band
      tone="note"
      className="file-band"
      action={
        <>
          {hint.is === 'offer' && (
            <button type="button" className="button button--small" disabled={landing.on} aria-busy={landing.on || undefined} onClick={() => void landing.land(() => send('packages/project', { project, name: hint.name, choice: 'on' }))}>
              {words.turnOn}
            </button>
          )}
          {stuck && (
            <button type="button" className="button button--small" disabled={trying} onClick={() => void retry()}>
              {words.retry}
            </button>
          )}
          <Tipped inline acts tip={words.close} className="file-band__close">
            <button type="button" className="icon-button" aria-label={words.close} onClick={onDismiss}>
              <CloseIcon />
            </button>
          </Tipped>
        </>
      }
    >
      <span>{words.notLoaded} {hint.is === 'offer' ? words.offer : whyText(hint.cause)}</span>
      {lacks !== null && <CommandBlock command={String(lacks.command)} />}
      {error !== null && <span className="file-band__error" role="alert">{say(error)}</span>}
    </Band>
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
