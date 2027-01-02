import { useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { isOwnName } from '../../../src/chain/fix.js'
import type { FixEpisode } from '../../../src/chain/launches.js'
import type { PushBy } from '../../../src/chain/model.js'
import {
  leadRun,
  pushesOf,
  pushLabel,
  pushStatus,
  runDurationMs,
  runLook,
  type BusyRunner,
  type CiJob,
  type CiRun,
  type CurrentRun,
  type PushRuns,
  type RunLook,
  type RunnerRetryView,
  type WorkflowRun,
} from '../../../src/ci/model.js'
import type { TrackerUrls } from '../../../src/state.js'
import { runnerText } from '../ci.js'
import { formatAgo, formatClock } from '../format.js'
import { t } from '../i18n/index.js'
import { issueLink } from '../state.js'
import { Fold, FoldSlot } from '../ui/Fold.js'
import { ClockIcon } from '../ui/icons.js'
import { ListFoot } from '../ui/ListFoot.js'
import { usePageSize } from '../ui/pageSize.js'
import { portionOf, stepsShowing } from '../ui/portion.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'

const SHORT_SHA = 7
export const short = (commit: string) => commit.slice(0, SHORT_SHA)

export const runsOf = (current: CurrentRun): CiRun[] => current.runs.map((each) => each.run)
export const isDone = (look: RunLook) => look !== 'running' && look !== 'queued'

/** What started the runs, in words; `null` — no CI said. */
function eventsOf(runs: CiRun[]): string | null {
  const events = [...new Set(runs.flatMap((run) => (run.event === undefined ? [] : [run.event])))]
  return events.length === 0 ? null : events.map((event) => t.ci.events[event]).join(', ')
}

export interface Fixes {
  episodes: FixEpisode[]
  /** The commits of the fix the panel was opened on: their runs stand out. */
  marked: ReadonlySet<string>
  /** Who pushed the latest commits of main, as the service saw it. */
  pushes: Record<string, PushBy>
}

/** How many pushes the folded history shows as dots. */
const HISTORY_DOTS = 5

/** A run's length after a clock, a cell of its own; `title` says it in words. */
export function Length({ length }: { length: number }) {
  const clock = formatClock(length)
  return (
    <span className="ci__length" title={t.ci.took(clock)}>
      <ClockIcon />
      {clock}
    </span>
  )
}

/** "queued", or who holds the runner it waits for (BTN-828). */
function waitText(busy: BusyRunner | undefined): string {
  return busy === undefined ? t.ci.status.queued : t.ci.busy(busy.repository, busy.number)
}

/** The push of a branch: another push is another block with its own folds, and the panel glides to its height (BTN-2236). */
export function Push(props: PushProps) {
  const frame = useRef<HTMLDivElement>(null)
  useHeightGlide(frame, props.current.commit)
  return (
    <div ref={frame} className="ci__push">
      <PushBlock key={props.current.commit} {...props} />
    </div>
  )
}

interface PushProps {
  current: CurrentRun
  /** The commits the push brought, merges left out (BTN-1586); absent — unknown. */
  brought: string[] | undefined
  busy: BusyRunner | undefined
  /** The reruns of the runs no runner took, by run id. */
  retries: Record<number, RunnerRetryView> | undefined
  now: Date
  urls: TrackerUrls
  fixes: Fixes
  /** The chain's wait on this push, under its commit line. */
  hold: ReactNode
}

/**
 * Its commit's title, commit, event, tasks, and the state and time of the run the verdict waits for longest.
 * A push of one workflow keeps that run's number and jobs in the block; one of several has a row per workflow (BTN-828).
 */
function PushBlock({ current, brought, busy, retries, now, urls, fixes, hold }: PushProps) {
  const { search } = useLocation()
  const runs = runsOf(current)
  const lead = leadRun(runs, now)
  const status = pushStatus(runs)
  const single = current.runs.length === 1 ? current.runs[0]! : null
  const fix = fixes.episodes.find((episode) => episode.end?.how === 'landed' && episode.end.commit === current.commit)
  const own = current.tasks.filter((task) => !isOwnName(task))
  const fixed = fix !== undefined || own.length < current.tasks.length
  // The keys the title names are not listed again under it.
  const tasks = pushLabel(current.title, brought).kind === 'tasks' ? [] : own
  const event = eventsOf(runs)
  const by = fixes.pushes[current.commit]
  return (
    <div className="ci__block">
      <div {...pressBlock} className={fixes.marked.has(current.commit) ? 'ci__run ci__run--fix' : 'ci__run'}>
        <a {...pressKey} className="ci__stretch" href={lead.url} target="_blank" rel="noreferrer" title={brought !== undefined && brought.length > 0 ? brought.join('\n') : t.ci.openRun} aria-label={t.ci.openRun} />
        {/* A finished push's colour is the head's dot already; only one still going says so in words. */}
        {(status === 'running' || status === 'queued') && (
          <span className={`ci-status ci-status--${status}`}>{status === 'queued' && single !== null ? waitText(busy) : t.ci.status[status]}</span>
        )}
        <PushTitle className="ci__title" title={current.title} brought={brought} urls={urls} />
      </div>
      <div className="ci__meta">
        <span className="ci__seg ci__commit" title={current.commit}>
          {short(current.commit)}
        </span>
        {single !== null && <span className="ci__seg">#{single.run.number}</span>}
        {single !== null && !current.manual && <span className="ci__seg">{single.run.workflow}</span>}
        {event !== null && <span className="ci__seg">{event}</span>}
        {/* The fix tag below says who pushed a fix already. */}
        {by !== undefined && !fixed && <span className="ci__seg">{t.ci.by[by]}</span>}
        <Timing run={lead} median={lead.usual ?? null} now={now} meter={single !== null} />
      </div>
      <FoldSlot>{single !== null && status === 'notTaken' && <p className="ci__state">{runnerText(retries?.[single.run.id], now)}</p>}</FoldSlot>
      <FoldSlot>{hold}</FoldSlot>
      <FoldSlot>
        {(tasks.length > 0 || fixed) && (
          <p className="ci__tasks">
            <span className="ci__label">{t.ci.tasks}</span>
            {fixed &&
              (fix === undefined ? (
                <span className="ci__fix">{t.ci.fixTask}</span>
              ) : (
                <Link className="ci__fix" to={{ search, hash: fix.id }} title={t.ci.fixTaskTitle}>
                  {t.ci.fixTask}
                </Link>
              ))}
            {tasks.map((task) => {
              const href = issueLink(urls, task)
              return href === null ? (
                <span key={task} className="ci__key">
                  {task}
                </span>
              ) : (
                <a key={task} className="ci__key" href={href} target="_blank" rel="noreferrer">
                  {task}
                </a>
              )
            })}
          </p>
        )}
      </FoldSlot>
      {single !== null ? <Jobs jobs={single.jobs} run={single.run} now={now} /> : <Workflows runs={current.runs} busy={busy} retries={retries} now={now} />}
    </div>
  )
}

/**
 * The run's time, apart from its commit: a meter against the usual length while it runs (`meter`, or the bare
 * "elapsed / usual"), the usual length while queued, the length and when once over.
 */
export function Timing({ run, median, now, meter }: { run: CiRun; median: number | null; now: Date; meter: boolean }) {
  const length = runDurationMs(run, now) ?? 0
  if (run.status === 'queued') return median === null ? null : <span className="ci__when">{t.ci.usual(formatClock(median))}</span>
  if (run.status !== 'running')
    return (
      <span className="ci__when ci__done">
        <Length length={length} />
        <span className="ci__ago">{formatAgo(run.stoppedAt ?? run.createdAt, now)}</span>
      </span>
    )
  if (median === null) return <span className="ci__when">{formatClock(length)}</span>
  const elapsed = `${formatClock(length)} / ${formatClock(median)}`
  if (!meter) return <span className={length > median ? 'ci__when ci__when--over' : 'ci__when'}>{elapsed}</span>
  return (
    <span className={length > median ? 'ci__when ci__progress ci__progress--over' : 'ci__when ci__progress'}>
      <span
        className="ci__track"
        role="meter"
        aria-label={t.ci.progress(formatClock(length), formatClock(median))}
        aria-valuemin={0}
        aria-valuemax={median}
        aria-valuenow={Math.min(length, median)}
      >
        <span className="ci__fill" style={{ width: `${Math.min(100, (length / median) * 100)}%` }} />
      </span>
      <span className="ci__elapsed">{elapsed}</span>
    </span>
  )
}

/** A row per workflow of the push: its dot, name, number and own time against its own usual length; its jobs fold under it. */
function Workflows({ runs, busy, retries, now }: { runs: WorkflowRun[]; busy: BusyRunner | undefined; retries: PushProps['retries']; now: Date }) {
  return (
    <ul className="ci__workflows">
      {runs.map(({ run, jobs }) => {
        const line = <WorkflowLine run={run} busy={busy} retry={retries?.[run.id]} now={now} />
        return (
          <li key={run.id} className="ci__job">
            {jobs.length === 0 ? (
              line
            ) : (
              <Fold defaultOpen={runLook(run) === 'failure'} summaryClassName="ci__job-summary" summary={line}>
                {() => <JobList jobs={jobs} run={run} now={now} />}
              </Fold>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function WorkflowLine({ run, busy, retry, now }: { run: CiRun; busy: BusyRunner | undefined; retry: RunnerRetryView | undefined; now: Date }) {
  const look = runLook(run)
  return (
    <span className={`ci__workflow ci__line--${look}`}>
      <span className={`ci-status-dot ci-status-dot--${look}`} aria-label={t.ci.status[look]} role="img" />
      <span className="ci__line-name">{run.workflow}</span>
      <a className="ci__workflow-number" href={run.url} target="_blank" rel="noreferrer" title={t.ci.openRun}>
        #{run.number}
      </a>
      {look === 'notTaken' ? (
        <span className="ci__when ci__runner">{runnerText(retry, now)}</span>
      ) : run.status === 'queued' && busy !== undefined ? (
        <span className="ci__when" title={t.ci.busyTitle}>
          {waitText(busy)}
        </span>
      ) : (
        <Timing run={run} median={run.usual ?? null} now={now} meter />
      )}
    </span>
  )
}

/** Folded unless the run is red, where what failed must be seen. */
function Jobs({ jobs, run, now }: { jobs: CiJob[]; run: CiRun; now: Date }) {
  if (jobs.length === 0) return <p className="ci__state">{t.ci.noJobs}</p>
  return (
    <Fold
      className="ci__fold"
      defaultOpen={runLook(run) === 'failure'}
      summaryClassName="ci__summary"
      summary={
        <>
          {t.ci.jobs}
          <Dots looks={jobs.map((job) => job.status)} />
        </>
      }
    >
      {() => <JobList jobs={jobs} run={run} now={now} />}
    </Fold>
  )
}

/** A job's steps fold under it, open when it failed or is the only one; a job without steps from the API has a ↗ to the run page. */
function JobList({ jobs, run, now }: { jobs: CiJob[]; run: CiRun; now: Date }) {
  return (
    <ul className="ci__jobs">
      {jobs.map((job) => {
        const line = <Line status={job.status} name={job.name} length={lengthOf(job, now)} steps={job.steps === null ? run.url : undefined} />
        return (
          <li key={job.id} className="ci__job">
            {job.steps === null || job.steps.length === 0 ? (
              line
            ) : (
              <Fold defaultOpen={job.status === 'failure' || jobs.length === 1} summaryClassName="ci__job-summary" summary={line}>
                {() => (
                  <ul className="ci__steps">
                    {job.steps!.map((step, index) => (
                      <li key={index}>
                        <Line status={step.status} name={step.name} length={lengthOf(step, now)} />
                      </li>
                    ))}
                  </ul>
                )}
              </Fold>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** The states as a row of dots, so a folded section still shows what is red. */
function Dots({ looks }: { looks: RunLook[] }) {
  return (
    <span className="ci__dots">
      {looks.map((look, index) => (
        <span key={index} className={`ci-status-dot ci-status-dot--${look}`} aria-label={t.ci.status[look]} role="img" />
      ))}
    </span>
  )
}

function lengthOf(item: Pick<CiJob, 'startedAt' | 'stoppedAt'>, now: Date): number | null {
  if (item.startedAt === null) return null
  return Math.max(0, (item.stoppedAt === null ? now.getTime() : Date.parse(item.stoppedAt)) - Date.parse(item.startedAt))
}

/** `steps` is the run page, for a job whose steps the API does not give. */
function Line({ status, name, length, steps }: { status: CiRun['status']; name: string; length: number | null; steps?: string }) {
  return (
    <span className={`ci__line ci__line--${status}`} title={t.ci.status[status]}>
      <span className={`ci-status-dot ci-status-dot--${status}`} aria-label={t.ci.status[status]} role="img" />
      <span className="ci__line-name">{name}</span>
      <span className="ci__line-time">{length === null ? '' : formatClock(length)}</span>
      {steps !== undefined && (
        <a className="ci__open" href={steps} target="_blank" rel="noreferrer" title={t.ci.stepsOnPage} aria-label={t.ci.stepsOnPage}>
          ↗
        </a>
      )}
    </span>
  )
}

/** A row per push, folded to the last pushes as dots; open on the fix the panel was opened on, as far as its push. */
export function History({
  runs,
  now,
  marked,
  pushes: by,
  brought,
  urls,
}: {
  runs: CiRun[]
  now: Date
  marked: ReadonlySet<string>
  pushes: Record<string, PushBy>
  brought: Record<string, string[]>
  urls: TrackerUrls
}) {
  /** The portions the person asked for (BTN-2795); `null` — nothing pressed yet. */
  const [pressed, setPressed] = useState<number | null>(null)
  const portion = usePageSize()
  const pushes = pushesOf(runs)
  const markedAt = pushes.findIndex((push) => marked.has(push.commit))
  const steps = pressed ?? (markedAt >= 0 ? stepsShowing(markedAt, portion) : 0)
  const page = portionOf(pushes.length, steps, portion)
  const row = (push: PushRuns) => (
    <PushRow key={push.key} push={push} now={now} marked={marked.has(push.commit)} by={by[push.commit]} brought={brought[push.commit]} urls={urls} />
  )
  return (
    <Fold
      className="ci__fold"
      defaultOpen={markedAt >= 0}
      summaryClassName="ci__summary"
      summary={
        <>
          {t.ci.history}
          <Dots looks={pushes.slice(0, HISTORY_DOTS).map((push) => pushStatus(push.runs))} />
        </>
      }
    >
      {() => (
        <>
          <ul className="ci__history">{pushes.slice(0, page.shown).map(row)}</ul>
          <ListFoot
            className="ci__history-foot"
            shown={page.shown}
            next={page.next}
            collapsible={page.collapsible}
            tip={t.listFoot.hidden(pushes.length - page.shown)}
            onMore={() => setPressed(steps + 1)}
            onCollapse={() => setPressed(0)}
          />
        </>
      )}
    </Fold>
  )
}

/** A past push's tip: its state, event, who pushed it and its runs, "caption: value" a line, then the commits it brought. */
export function pushTip(push: PushRuns, by: PushBy | undefined, brought?: string[]): string {
  const event = eventsOf(push.runs)
  const rows: [string, string | null][] = [
    [t.ci.facts.status, t.ci.status[pushStatus(push.runs)]],
    [t.ci.facts.event, event],
    [t.ci.facts.by, by === undefined ? null : t.ci.pushedBy[by]],
    [t.ci.facts.runs, push.runs.map((run) => `${run.workflow} #${run.number}`).join(', ')],
  ]
  const facts = rows.flatMap(([caption, value]) => (value === null ? [] : [`${caption}: ${value}`]))
  return [...facts, ...(brought === undefined || brought.length === 0 ? [] : [`${t.ci.facts.commits}:`, ...brought])].join('\n')
}

/**
 * What a push brought, in place of its top commit's title (BTN-1586): the task keys, each a link where the tracker has one,
 * else the first commit and "+N", or "sync" for a push of merges alone.
 */
export function PushTitle({ title, brought, urls, className }: { title: string; brought: string[] | undefined; urls: TrackerUrls; className: string }) {
  const label = pushLabel(title, brought)
  if (label.kind === 'title') return <span className={`${className} cap-text`}>{label.title}</span>
  if (label.kind === 'sync') return <span className={`${className} ci__sync cap-text`}>{t.ci.sync}</span>
  if (label.kind === 'commit')
    return (
      // Only the subject gives way to a narrow line: "+N" stays in view.
      <span className={`${className} ci__brought`}>
        <span className="ci__subject cap-text">{label.subject}</span>
        {label.more > 0 && <span className="ci__more-commits cap-text">{t.ci.more(label.more)}</span>}
      </span>
    )
  return (
    <span className={`${className} cap-text`}>
      {label.keys.map((key, index) => {
        const href = issueLink(urls, key)
        return (
          <span key={key}>
            {index > 0 && ', '}
            {href === null ? (
              <span className="ci__key">{key}</span>
            ) : (
              <a className="ci__key ci__key--over" href={href} target="_blank" rel="noreferrer">
                {key}
              </a>
            )}
          </span>
        )
      })}
    </span>
  )
}

/** The push's state, commit, title, a dot per workflow when there are several, its time and when; the event and run numbers are its tip. */
function PushRow({
  push,
  now,
  marked,
  by,
  brought,
  urls,
}: {
  push: PushRuns
  now: Date
  marked: boolean
  by: PushBy | undefined
  brought: string[] | undefined
  urls: TrackerUrls
}) {
  const look = pushStatus(push.runs)
  const lead = leadRun(push.runs, now)
  const length = runDurationMs(lead, now)
  const tip = pushTip(push, by, brought)
  return (
    <li>
      <div {...pressBlock} className={marked ? 'ci__past ci__past--fix' : 'ci__past'}>
        {/* The whole row opens the run; the task keys over it open the tasks. */}
        <a {...pressKey} className="ci__stretch" href={lead.url} target="_blank" rel="noreferrer" title={tip} aria-label={t.ci.openRun} />
        <span className={`ci-status-dot ci-status-dot--${look}`} aria-label={t.ci.status[look]} role="img" />
        <span className="ci__past-commit">{short(push.commit)}</span>
        <PushTitle className="ci__past-title" title={push.title} brought={push.manual ? undefined : brought} urls={urls} />
        <span className="ci__dots">
          {push.runs.length > 1 &&
            push.runs.map((run) => (
              <span
                key={run.id}
                className={`ci-status-dot ci-status-dot--${runLook(run)}`}
                title={t.ci.workflow(run.workflow, t.ci.status[runLook(run)])}
                aria-label={t.ci.workflow(run.workflow, t.ci.status[runLook(run)])}
                role="img"
              />
            ))}
        </span>
        <span className="ci__line-time">{length === null ? '' : formatClock(length)}</span>
        <span className="ci__past-ago">{formatAgo(push.runs.at(-1)!.createdAt, now)}</span>
      </div>
    </li>
  )
}
