import { type CSSProperties, useRef } from 'react'
import { Link } from 'react-router'
import type { LaunchDay } from '../../../src/chain/launches.js'
import type { ActiveChainView, EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { projectTracker } from '../projectLookup.js'
import { cardTask, chainProgress, chainStatus, projectPath, projectSlot, projectTasks, startsNow } from '../state.js'
import { limitHeld } from '../taskLamp.js'
import { ActionMeter } from '../ui/BlockMetrics.js'
import { FlaskIcon } from '../ui/icons.js'
import { Lamp } from '../ui/Lamp.js'
import { MachineMark, useMachineWords } from '../ui/MachineIcon.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { ProjectLabel } from '../ui/ProjectLabel.js'
import { seriesStyle } from '../ui/series.js'
import { StatusChip } from '../ui/StatusChip.js'
import { Tipped } from '../ui/Tipped.js'
import { TipFacts } from '../ui/TipFacts.js'
import { TrackerIcon } from '../ui/trackerIcons.js'
import { chainWaits } from '../waits.js'
import { ActionScreen } from './ActionScreen.js'
import { FixButton, NoticeFixButton } from './FixButtons.js'
import type { BlockLayout } from './homeGroups.js'
import { isQuietRow, shownLanes } from './homeRows.js'
import { offProfile, readingTasks } from './profileOff.js'
import { emptyCall, quipOf } from './ProjectCard.js'
import { projectError } from './projectError.js'
import { rowAction } from './sessionStatus.js'
import { unreadWhy } from './trackerDown.js'
import { usePlaceGlide } from './usePlaceGlide.js'
import './chain.css'
import './homeTable.css'

const SPARK_DAYS = 14

/**
 * Home as a table (BTN-2098): a row per project in the cards' order, the quiet ones low and dimmed. Grouped, each group is
 * a card with its name, count and the column names (Nested group of `docs/design/blocks.md`); the columns stay level across
 * groups through subgrid.
 */
export function HomeTable({ state, blocks, framed, turnOf, view }: { state: EvenKeelState; blocks: BlockLayout[]; framed: boolean; turnOf: Map<string, number>; view: string }) {
  const table = useRef<HTMLDivElement>(null)
  usePlaceGlide(table, view)
  const days = state.launches.slice(-SPARK_DAYS)
  const peak = Math.max(1, ...days.flatMap((day) => Object.values(day.counts)))
  return (
    <div ref={table} className="ptable" role="table">
      {!framed && <Heads />}
      {blocks.map((block, index) => (
        <div key={block.title ?? `other-${index}`} className={framed ? 'ptable__group ptable__group--framed' : 'ptable__group'} role="rowgroup">
          {framed && (
            <div className="ptable__caption">
              {block.title ?? t.home.other}
              <span className="count-badge">{block.count}</span>
            </div>
          )}
          {framed && <Heads />}
          {block.sections.map(({ title, cards }, at) => (
            <div key={title ?? `all-${at}`} className="ptable__section">
              {title !== null && <div className="ptable__subcaption">{title}</div>}
              {cards.map((project) => (
                <ProjectRow key={project} state={state} project={project} days={days} peak={peak} turn={turnOf.get(project) ?? 0} />
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function Heads() {
  const heads = [t.home.table.project, t.home.table.chain, t.home.table.task, t.home.table.done, t.home.table.launches, '']
  return (
    <div className="ptable__head" role="row">
      {heads.map((head, index) => (
        <span key={index} role="columnheader" className="ptable__th">
          {head}
        </span>
      ))}
    </div>
  )
}

function ProjectRow({ state, project, days, peak, turn }: { state: EvenKeelState; project: string; days: LaunchDay[]; peak: number; turn: number }) {
  const { send, sending, failure } = useCommand()
  const status = chainStatus(state.chain, project)
  const waits = chainWaits(state, project)
  const order = state.chain.projects[project]
  const progress = chainProgress(projectTasks(state, project), order)
  const { done, total, backlog } = progress
  const lanes = shownLanes(state, project)
  const task = cardTask(state, project)
  const canStart = status.kind === 'idle' && order !== undefined && order.error === null && order.order.length > 0
  const off = offProfile(state, project)
  const down = off === null && order === undefined && task === null ? unreadWhy(state.trackers.find((each) => each.projects.includes(project))) : null
  const error = projectError(state, project) ?? failure
  const quiet = isQuietRow(status.kind, task) && error === null && down === null
  const tracker = projectTracker(state, project)

  return (
    <div {...pressBlock} data-place={project} className={`ptable__row ptable__row--${quiet ? 'quiet' : status.kind}`} role="row" style={seriesStyle(projectSlot(state, project))}>
      <div className="ptable__top" role="presentation">
        <div className="ptable__project" role="cell">
          {tracker !== null && (
            <Tipped className="ptable__tracker" tip={t.project.tracker(tracker.tracker)} inline focusable>
              <TrackerIcon kind={tracker.kind} />
            </Tipped>
          )}
          <Link {...pressKey} to={projectPath(project)} className="ptable__link">
            <ProjectLabel project={project} nameClass="ptable__name" keyClass="ptable__key" />
          </Link>
          {state.config.projects[project]?.testProject && (
            <Tipped className="ptable__test" tip={t.settings.testProject} inline focusable>
              <FlaskIcon />
            </Tipped>
          )}
        </div>

        <div className="ptable__chain" role="cell">
          {status.kind !== 'idle' && <StatusChip status={status} wait={waits[0]} />}
        </div>
      </div>

      <div className="ptable__task" role="cell">
        {off !== null ? (
          <p className="ptable__line ptable__line--muted">
            <span className="ptable__title">{t.project.profileOff(off.name)}</span>
          </p>
        ) : down !== null ? (
          <Tipped className="ptable__error" tip={down.detail ?? down.why} align="start" focusable>
            {down.why}
          </Tipped>
        ) : order === undefined && task === null ? (
          <p className="ptable__line ptable__line--muted">{t.project.notLoaded}</p>
        ) : lanes !== null ? (
          <LaneLine state={state} project={project} lane={lanes.first} rest={lanes.rest} running={status.kind === 'running'} />
        ) : task === null ? (
          <Quip state={state} project={project} progress={progress} turn={turn} />
        ) : (
          <p className="ptable__line">
            <Lamp lamp={task.lamp} />
            {task.next && <span className="card__task-label cap-text">{t.project.next}</span>}
            {task.held !== undefined && (
              <Tipped className="card__task-label card__task-label--held cap-text" tip={t.project.heldTip[task.held]} inline focusable>
                {t.project.held[task.held]}
              </Tipped>
            )}
            <span className="card__task-id cap-text">{task.id}</span>
            {task.title !== null && <span className="ptable__title cap-text">{task.title}</span>}
          </p>
        )}
        {error !== null && (
          <Tipped className="ptable__error" tip={say(error)} align="start" focusable>
            {say(error)}
          </Tipped>
        )}
      </div>

      <div className="ptable__done" role="cell">
        <span className="card__bar" role="progressbar" aria-label={t.project.done} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <span className="card__fill" style={{ width: total === 0 ? '0%' : `${(done / total) * 100}%` }} />
        </span>
        <span className="card__count">
          <strong>{done}</strong> / {total}
        </span>
        {backlog > 0 && (
          <Tipped className="ptable__backlog" tip={`${t.project.backlog(backlog)}. ${t.project.backlogHint}`} inline focusable>
            <span className="count-badge">+{backlog}</span>
          </Tipped>
        )}
      </div>

      <div className="ptable__launches" role="cell">
        <Spark days={days} project={project} peak={peak} />
      </div>

      <div className="ptable__actions" role="cell">
        {error !== null && <NoticeFixButton project={project} notice={error} />}
        {down?.fix != null && <FixButton project={project} fix={down.fix} />}
        {off !== null ? (
          <button type="button" className="button button--small" disabled={sending} onClick={() => void send('profiles/disable', { id: off.id, disabled: false })}>
            {t.project.enableProfile}
          </button>
        ) : (
          canStart &&
          (readingTasks(state, project) ? (
            <Tipped tip={t.project.readingTip} inline>
              <button type="button" className="button button--primary button--small" aria-disabled="true">
                {t.project.reading}
              </button>
            </Tipped>
          ) : (
            <button type="button" className="button button--primary button--small" disabled={sending} onClick={() => void send('chain/start', { project })}>
              {startsNow(state.chain) ? t.project.start : t.project.enqueue}
            </button>
          ))
        )}
      </div>
    </div>
  )
}

/**
 * The first lane's task and its action line; the other lanes fold into a pill of their machines' icons and a "+N", each
 * lane a line of its tip. A machine's icon stands only when the project runs on machines.
 */
function LaneLine({ state, project, lane, rest, running }: { state: EvenKeelState; project: string; lane: ActiveChainView; rest: ActiveChainView[]; running: boolean }) {
  const words = useMachineWords()
  const id = lane.current!.task
  const task = cardTask(state, project, lane)
  const session = state.sessions.find((each) => each.task === id)
  // Read off this lane alone, under the lamp's own condition, so the line and the lamp never disagree (BTN-2229).
  const hold = task?.lamp === 'limit' && limitHeld([lane], id) ? lane.current!.limit! : null
  const action = session === undefined ? null : rowAction(session, hold, new Date(), state.account.accounts)
  const machineOf = (each: ActiveChainView) => each.machine ?? 'hub'
  const nameOf = (machine: string) => state.machineNames?.[machine] ?? machine
  const machines = rest.length > 0 || lane.machine !== undefined
  return (
    <div className="ptable__lane">
      <p className="ptable__line">
        {machines && (
          <Tipped className="ptable__machine" tip={[<span key="name">{nameOf(machineOf(lane))}</span>, <span key="kind">{words(machineOf(lane))}</span>]} inline focusable>
            <MachineMark id={machineOf(lane)} size={16} />
          </Tipped>
        )}
        {task !== null && <Lamp lamp={task.lamp} />}
        <span className="card__task-id cap-text">{id}</span>
        {task?.title != null && <span className="ptable__title cap-text">{task.title}</span>}
        {rest.length > 0 && (
          <Tipped
            className="ptable__more"
            tip={<TipFacts head={t.home.table.moreLanes} rows={rest.map((each) => [nameOf(machineOf(each)), each.current!.task] as const)} />}
            inline
            focusable
          >
            <span className="ptable__more-icons">
              {rest.map((each, index) => (
                <MachineMark key={`${machineOf(each)}-${index}`} id={machineOf(each)} size={16} />
              ))}
            </span>
            <span className="count-badge">+{rest.length}</span>
          </Tipped>
        )}
      </p>
      {session !== undefined && running && (
        // The chain's own action line, scoped as on the project page.
        <div className="chain ptable__now">
          <ActionMeter project={project} session={session} sessions={state.taskSessions[id] ?? []} scale={state.context} still>
            {action === null ? <div className="block__action" /> : <ActionScreen line={action} still />}
          </ActionMeter>
        </div>
      )}
    </div>
  )
}

/** The empty project's joke on one line; the call to file tasks waits in its tip. */
function Quip({ state, project, progress, turn }: { state: EvenKeelState; project: string; progress: { done: number; total: number; backlog: number }; turn: number }) {
  const quip = quipOf(progress, turn)
  if (quip === null) return <p className="ptable__line ptable__line--muted">{t.project.noneReady}</p>
  const call = emptyCall(state, project)
  return (
    <Tipped className="ptable__quip" tip={call ?? quip.setup} off={call === null} align="start" inline>
      {quip.setup}
      {quip.punchline !== null && <span className="card__punchline">{quip.punchline}</span>}
    </Tipped>
  )
}

/** Fourteen days of launches as bars in the project's colour, on one scale for every row, the sum after them. */
function Spark({ days, project, peak }: { days: LaunchDay[]; project: string; peak: number }) {
  const counts = days.map((day) => day.counts[project] ?? 0)
  const sum = counts.reduce((total, count) => total + count, 0)
  return (
    <Tipped className="ptable__spark-box" tip={t.launches.count(sum)} inline>
      <span className="ptable__spark" aria-hidden="true">
        {counts.map((count, index) => (
          <span key={index} className={count === 0 ? 'ptable__spark-bar ptable__spark-bar--none' : 'ptable__spark-bar'} style={{ '--h': `${(count / peak) * 100}%` } as CSSProperties} />
        ))}
      </span>
      <span className={sum === 0 ? 'ptable__spark-sum ptable__spark-sum--none' : 'ptable__spark-sum'}>{sum}</span>
    </Tipped>
  )
}
