import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import type { Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { completionNotices } from '../completion.js'
import { useCommand } from '../live/useCommand.js'
import {
  cardTask,
  chainProgress,
  chainStatus,
  projectLabel,
  projectPages,
  projectPath,
  projectSlot,
  projectTasks,
  projectTracker,
  queuedAfter,
  startsNow,
} from '../state.js'
import { ClockIcon, FlaskIcon, StackIcon, TrackerIcon } from '../ui/icons.js'
import { Lamp } from '../ui/Lamp.js'
import { type EmptyCard, emptyCard, punchline } from '../ui/memes.js'
import { ProjectLabel } from '../ui/ProjectLabel.js'
import { Said } from '../ui/ProjectLinks.js'
import { seriesStyle } from '../ui/series.js'
import { StatusChip } from '../ui/StatusChip.js'
import { Tipped } from '../ui/Tipped.js'
import { TrackerPages } from '../ui/TrackerPages.js'
import { chainWaits } from '../waits.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { ChainWaits } from './ChainWaits.js'
import { FixButton, NoticeFixButton } from './FixButtons.js'
import { offProfile, readingTasks } from './profileOff.js'
import { PullFixButton } from './PullButtons.js'
import { unreadWhy } from './trackerDown.js'
import { TrackerFixButtons } from './TrackerFixButtons.js'

/** `turn` — which card of its empty kind this one is on the page (`emptyTurns`). */
export function ProjectCard({ state, project, turn }: { state: EvenKeelState; project: string; turn: number }) {
  const { send, sending, failure } = useCommand()

  const status = chainStatus(state.chain, project)
  const waits = chainWaits(state, project)
  const order = state.chain.projects[project]
  const { done, total, backlog } = chainProgress(projectTasks(state, project), order)
  const task = cardTask(state, project)
  const slot = projectSlot(state, project)
  const tracker = projectTracker(state, project)
  const canStart = status.kind === 'idle' && order !== undefined && order.error === null && order.order.length > 0
  const off = offProfile(state, project)
  const reading = off === null && canStart && readingTasks(state, project)
  const down = unreadWhy(state.trackers.find((each) => each.projects.includes(project)))
  const call = off === null ? emptyCall(state, project) : null
  const pages = call === null ? [] : projectPages(state, project)
  const fix = off === null && task === null && order === undefined ? (down?.fix ?? null) : null
  const after = queuedAfter(state.chain, project)
  const [asking, setAsking] = useState(false)
  // A turned-off profile is a choice, not a fault: its project shows no red errors (BTN-830).
  const error = off !== null ? (asking ? null : failure) : (order?.error ?? (status.kind === 'paused' ? status.error : null) ?? completionNotices(state, project)[0] ?? failure)
  const enable = (profile: string) => void send('profiles/disable', { id: profile, disabled: false }).then((done) => done && setAsking(false))

  return (
    <article className={`card card--${status.kind}${off === null ? '' : ' card--off'}`} style={seriesStyle(slot)}>
      <header className="card__head">
        <span className="card__swatch" aria-hidden="true" />
        <Link to={projectPath(project)} className="card__key">
          <ProjectLabel project={project} nameClass="card__name" />
        </Link>
        {(status.kind === 'paused' || waits.length > 0) && <StatusChip status={status} wait={waits[0]} reason={false} />}
        {state.config.projects[project]?.testProject && (
          <Tipped className="card__tracker card__test" tip={t.settings.testProject} inline focusable>
            <FlaskIcon />
          </Tipped>
        )}
        {tracker !== null && (
          <Tipped
            className="card__tracker"
            tip={
              <>
                <span>{t.project.tracker(tracker.tracker)}</span>
                {tracker.profile !== null && <span>{t.project.trackerProfile(tracker.profile)}</span>}
                {tracker.place !== null && <span>{t.project.trackerPlace(tracker.place)}</span>}
              </>
            }
            inline
            focusable
          >
            <TrackerIcon kind={tracker.kind} />
          </Tipped>
        )}
      </header>

      <div className="card__progress">
        <span
          className="card__bar"
          role="progressbar"
          aria-label={t.project.done}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
        >
          <span className="card__fill" style={{ width: total === 0 ? '0%' : `${(done / total) * 100}%` }} />
        </span>
        <span className="card__count">
          <strong>{done}</strong> / {total}
          {backlog > 0 && (
            <span className="card__backlog" role="img" aria-label={t.project.backlog(backlog)} title={`${t.project.backlog(backlog)}. ${t.project.backlogHint}`}>
              <StackIcon />
              {backlog}
            </span>
          )}
        </span>
      </div>

      {/* The body is one slot of the row's subgrid, whatever it holds, so the cards of a row keep their lines level. */}
      <div className="card__body">
        {off !== null ? (
          <p className="card__task card__task--empty">{t.project.profileOff(off.name)}</p>
        ) : task === null ? (
          order === undefined ? (
            down === null ? (
              <p className="card__task card__task--empty">{t.project.notLoaded}</p>
            ) : (
              <Tipped className="card__error card__error--tipped" tip={down.detail ?? ''} align="start" focusable={down.detail !== null} off={down.detail === null}>
                {down.why}
              </Tipped>
            )
          ) : (
            <>
              <EmptyLine progress={{ done, total, backlog }} turn={turn} />
              {call !== null && <p className="card__call">{call}</p>}
            </>
          )
        ) : (
          <p className="card__task">
            <Lamp lamp={task.lamp} />
            {task.next && <span className="card__task-label">{t.project.next}</span>}
            {task.held !== undefined && (
              <Tipped className="card__task-label card__task-label--held" tip={t.project.heldTip[task.held]} inline focusable>
                {t.project.held[task.held]}
              </Tipped>
            )}
            <span className="card__task-id">{task.id}</span>
            {task.title !== null && <TaskTitle title={task.title} to={projectPath(project)} />}
          </p>
        )}

        <ChainWaits project={project} waits={waits} className="card__wait" compact />
        {error !== null && <CardError notice={error} />}
        <NoticeFixButton project={project} notice={error} />
        {status.kind === 'paused' && <PullFixButton state={state} project={project} error={status.error} />}
        {status.kind === 'paused' && <TrackerFixButtons state={state} project={project} error={status.error} />}
      </div>

      {(off !== null || fix !== null || (off === null && (canStart || status.kind === 'queued')) || pages.length > 0) && (
        <footer className="card__foot">
          {off !== null && (
            /* A list read before the profile went off may still offer Start: it only asks to turn the profile on. */
            <button type="button" className="button button--primary" disabled={sending} onClick={() => (canStart ? setAsking(true) : enable(off.id))}>
              {canStart ? (startsNow(state.chain) ? t.project.start : t.project.enqueue) : t.project.enableProfile}
            </button>
          )}
          {fix !== null && <FixButton project={project} fix={fix} />}
          {off === null &&
            canStart &&
            (reading ? (
              <Tipped tip={t.project.readingTip} inline>
                <button type="button" className="button button--primary" aria-disabled="true">
                  {t.project.reading}
                </button>
              </Tipped>
            ) : (
              <button type="button" className="button button--primary" disabled={sending} onClick={() => void send('chain/start', { project })}>
                {startsNow(state.chain) ? t.project.start : t.project.enqueue}
              </button>
            ))}
          {off === null && status.kind === 'queued' && <QueuedPlace position={status.position} after={after === null ? null : projectLabel(state, after)} />}
          <TrackerPages pages={pages} />
        </footer>
      )}
      {asking &&
        off !== null &&
        createPortal(
          <ConfirmDialog
            title={t.project.enableTitle}
            question={t.project.enableQuestion(off.name)}
            confirm={t.project.enableProfile}
            cancel={t.project.cancel}
            busy={sending}
            safe
            failure={failure === null ? undefined : say(failure)}
            onConfirm={() => enable(off.id)}
            onClose={() => setAsking(false)}
          />,
          document.body,
        )}
    </article>
  )
}

/** A queued chain's place where Start stands: an outline, not a dimmed primary button, which would read as a broken Start. */
function QueuedPlace({ position, after }: { position: number; after: string | null }) {
  return (
    <Tipped
      className="card__queued"
      tip={
        <>
          <span>{t.chainStatus.position(position)}</span>
          {after !== null && <span>{t.project.after(after)}</span>}
        </>
      }
      focusable
      inline
    >
      <ClockIcon />
      {t.project.inQueue}
      <span className="count-badge">{position}</span>
    </Tipped>
  )
}

/**
 * The task's title in two lines; one cut short gives the whole of it in a tip. A cut one stands above the card's
 * stretched link for its tip, so it is a link to the project itself: a press on it opens the project as anywhere on the card.
 */
function TaskTitle({ title, to }: { title: string; to: string }) {
  const [text, cut] = useCut<HTMLAnchorElement>(title)
  return (
    <Tipped className={cut ? 'card__task-title card__task-title--cut' : 'card__task-title'} tip={title} align="start" inline off={!cut}>
      <Link ref={text} to={to} className="card__task-clamp" tabIndex={-1}>
        {title}
      </Link>
    </Tipped>
  )
}

/** The error in four lines, so a long cause such as git's output does not stretch the card; one cut short gives the whole of it in a tip. */
function CardError({ notice }: { notice: Notice }) {
  const whole = say(notice)
  const [text, cut] = useCut<HTMLSpanElement>(whole)
  return (
    <Tipped className={cut ? 'card__error card__error--cut' : 'card__error'} tip={whole} align="start" focusable={cut} off={!cut}>
      <span ref={text} className="card__error-clamp">
        <Said notice={notice} />
      </span>
    </Tipped>
  )
}

/** Whether the clamped element's text runs past its lines, measured again on a resize. */
function useCut<T extends HTMLElement>(content: string) {
  const text = useRef<T>(null)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const element = text.current
    if (element === null) return
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [content])
  return [text, cut] as const
}

/** What the card says with no task to show; `null` — it shows a task or the chain is not read yet. */
export function emptyKind(state: EvenKeelState, project: string): EmptyCard | null {
  const order = state.chain.projects[project]
  if (order === undefined || cardTask(state, project) !== null) return null
  return emptyCard(chainProgress(projectTasks(state, project), order))
}

/** What to do about a project with nothing to run: file tasks or ready them in the tracker; `null` — it has tasks, held ones too. */
export function emptyCall(state: EvenKeelState, project: string): string | null {
  const kind = emptyKind(state, project)
  return kind === null || kind === 'held' ? null : t.project.emptyCall[kind]
}

/**
 * Stands still, so the cards do not type all at once: the setup, then the punchline of the card's `turn` among the cards
 * of its kind.
 */
function EmptyLine({ progress, turn }: { progress: Progress; turn: number }) {
  const quip = quipOf(progress, turn)
  if (quip === null) return <p className="card__task card__task--empty">{t.project.noTasks}</p>
  return (
    <p className="card__quip">
      {quip.setup}
      {quip.punchline !== null && <span className="card__punchline">{quip.punchline}</span>}
    </p>
  )
}

interface Progress {
  done: number
  total: number
  backlog: number
}

/** The joke of an empty card; `null` — its tasks are held, which is no joke. */
export function quipOf(progress: Progress, turn: number): { setup: string; punchline: string | null } | null {
  const kind = emptyCard(progress)
  if (kind === 'held') return null
  const { setup, punchlines } = t.project.emptyCard[kind]
  return { setup: setup(kind === 'shelved' ? progress.backlog : progress.done), punchline: punchline(punchlines, turn) }
}
