import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import type { LaunchDay } from '../../../src/chain/launches.js'
import type { ActiveChainView, EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { lanesOf } from '../lanes.js'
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
import { NoticeFixButton } from './FixButtons.js'
import type { BlockLayout } from './homeGroups.js'
import { foldLanes, isQuietRow } from './homeRows.js'
import { emptyCall, quipOf } from './ProjectCard.js'
import { rowAction } from './sessionStatus.js'
import './chain.css'
import './homeTable.css'

const SPARK_DAYS = 14

/**
 * Home as a table (BTN-2098): a row per project in the cards' order, the quiet ones low and dimmed. Grouped, each group is
 * a card with its name, count and the column names (Nested group of `docs/design/blocks.md`); the columns stay level across
 * groups through subgrid.
 */
export function HomeTable({ state, blocks, framed, turnOf }: { state: EvenKeelState; blocks: BlockLayout[]; framed: boolean; turnOf: Map<string, number> }) {
  const days = state.launches.slice(-SPARK_DAYS)
  const peak = Math.max(1, ...days.flatMap((day) => Object.values(day.counts)))
  return (
    <div className="ptable" role="table">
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
  const { send, sending } = useCommand()
  const status = chainStatus(state.chain, project)
  const waits = chainWaits(state, project)
  const order = state.chain.projects[project]
  const progress = chainProgress(projectTasks(state, project), order)
  const { done, total, backlog } = progress
  const lanes = foldLanes(lanesOf(state.chain, project), (lane) => cardTask(state, project, lane)?.lamp)
  const task = cardTask(state, project)
  const quiet = isQuietRow(status.kind, task)
  const canStart = status.kind === 'idle' && order !== undefined && order.error === null && order.order.length > 0
  const error = status.kind === 'paused' ? status.error : null
  const tracker = projectTracker(state, project)

  return (
    <div {...pressBlock} className={`ptable__row ptable__row--${quiet ? 'quiet' : status.kind}`} role="row" style={seriesStyle(projectSlot(state, project))}>
      <div className="ptable__project" role="cell">
        {tracker !== null && (
          <Tipped className="ptable__tracker" tip={t.project.tracker(tracker.tracker)} inline focusable>
            <TrackerIcon kind={tracker.kind} />
          </Tipped>
        )}
        <Link {...pressKey} to={projectPath(project)} className="ptable__link">
          <ProjectLabel project={project} nameClass="ptable__name" />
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

      <div className="ptable__task" role="cell">
        {lanes !== null ? (
          <LaneLine state={state} project={project} lane={lanes.first} rest={lanes.rest} running={status.kind === 'running'} />
        ) : task === null ? (
          <Quip state={state} project={project} progress={progress} turn={turn} />
        ) : (
          <p className="ptable__line">
            <Lamp lamp={task.lamp} />
            {task.next && <span className="card__task-label">{t.project.next}</span>}
            <span className="card__task-id">{task.id}</span>
            {task.title !== null && <span className="ptable__title">{task.title}</span>}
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
        {canStart && (
          <button type="button" className="button button--primary button--small" disabled={sending} onClick={() => void send('chain/start', { project })}>
            {startsNow(state.chain) ? t.project.start : t.project.enqueue}
          </button>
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
        <span className="card__task-id">{id}</span>
        {task?.title != null && <span className="ptable__title">{task.title}</span>}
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
