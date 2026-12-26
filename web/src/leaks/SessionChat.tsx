import { useEffect, useId, useRef, useState } from 'react'
import type { TaskSession } from '../../../src/chain/launches.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState, TaskHistory } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { transcriptWindowChunk } from '../pages/chunks.js'
import { ReadFailure } from '../pages/ReadFailure.js'
import { SessionRows } from '../pages/SessionList.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CloseIcon } from '../ui/icons.js'
import { LazyWindow } from '../ui/LazyWindow.js'
import { Loading } from '../ui/Loader.js'
import type { ChatOf } from './TaskLink.js'

const isLive = (state: EvenKeelState | null, sessionId: string): boolean =>
  state?.sessions.some((each) => each.sessionId === sessionId && each.lamp !== 'finished') === true

/** The chat behind a row of a finding, only to read: its own session, or the ones of its task. Stands over the finding's window. */
export function SessionChat({ of, onClose }: { of: ChatOf; onClose: () => void }) {
  if (of.sessionId !== undefined) return <Chat of={of} sessionId={of.sessionId} runs={undefined} onClose={onClose} />
  return of.task === null ? null : <TaskChats of={of} task={of.task} onClose={onClose} />
}

/** The only session of a task at once; of several, the list to choose from. */
function TaskChats({ of, task, onClose }: { of: ChatOf; task: string; onClose: () => void }) {
  const { state, query } = useLive()
  // What the list was opened with stays: a session started meanwhile must not turn the open chat into a list.
  const [runs, setRuns] = useState<TaskSession[] | null>(() => {
    const given = state?.taskSessions[task] ?? []
    return given.length === 0 || state?.ranAt?.[task] !== undefined ? null : given
  })
  const [error, setError] = useState<Notice | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [opened, setOpened] = useState<string | null>(null)

  useEffect(() => {
    if (runs !== null) return
    let alive = true
    setError(null)
    query<TaskHistory>('history/task', { task }).then(
      (history) => alive && setRuns(history.runs),
      (reason: unknown) => alive && setError(noticeOf(reason)),
    )
    return () => {
      alive = false
    }
  }, [task, attempt])

  if (runs?.length === 1) return <Chat of={of} sessionId={runs[0]!.sessionId} runs={runs} onClose={onClose} />
  return (
    <>
      <SessionsWindow task={task} title={of.title} runs={runs} error={error} onRetry={() => setAttempt(attempt + 1)} onOpen={setOpened} onClose={onClose} />
      {opened !== null && runs !== null && <Chat key={opened} of={of} sessionId={opened} runs={runs} onSession={setOpened} onClose={() => setOpened(null)} />}
    </>
  )
}

interface ChatProps {
  of: ChatOf
  sessionId: string
  runs: TaskSession[] | undefined
  onSession?: (sessionId: string) => void
  onClose: () => void
}

/** Without a project the window has no field to answer in, whatever state the task is in. */
function Chat({ of, sessionId, runs, onSession, onClose }: ChatProps) {
  const { state } = useLive()
  const account = runs?.find((run) => run.sessionId === sessionId)?.account ?? state?.sessions.find((each) => each.sessionId === sessionId)?.account ?? null
  const task = of.task === null ? undefined : { key: of.task, title: of.title, ...(runs !== undefined && { runs }), ...(onSession !== undefined && { onSession }) }
  return (
    <LazyWindow chunk={transcriptWindowChunk} size="window" label={t.common.reading} onClose={onClose}>
      {(TranscriptWindow) => <TranscriptWindow sessionId={sessionId} account={account} live={isLive(state, sessionId)} task={task} {...(of.sessionId === sessionId && of.at !== undefined && { openAt: of.at })} onClose={onClose} />}
    </LazyWindow>
  )
}

interface SessionsWindowProps {
  task: string
  title: string | null
  runs: TaskSession[] | null
  error: Notice | null
  onRetry: () => void
  onOpen: (sessionId: string) => void
  onClose: () => void
}

function SessionsWindow({ task, title, runs, error, onRetry, onOpen, onClose }: SessionsWindowProps) {
  const { state } = useLive()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="add-package leaks-sessions"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <div className="add-package__frame">
        <header className="leaks-sessions__head">
          <div className="leaks-sessions__names">
            <h2 id={heading} className="add-package__title">
              {t.session.list}
            </h2>
            <p className="leaks-advice__subtitle">{title === null ? task : t.leaks.advice.subtitle(task, title)}</p>
          </div>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="add-package__body">
          {error !== null && <ReadFailure error={error} onRetry={onRetry} />}
          <Loading busy={error === null && runs === null} label={t.common.reading}>
            {runs?.length === 0 && <p className="placeholder">{t.leaks.advice.noSessions}</p>}
            {runs !== null && runs.length > 0 && (
              <SessionRows rows={runs} current={runs.find((run) => isLive(state, run.sessionId))?.sessionId ?? null} onOpen={(run) => onOpen(run.sessionId)} />
            )}
          </Loading>
        </div>
      </div>
    </dialog>
  )
}
