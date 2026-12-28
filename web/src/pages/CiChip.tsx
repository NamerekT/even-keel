import { Fold, FoldList, FoldSlot } from '../ui/Fold.js'
import { useEffect, useRef } from 'react'
import type { FixEpisode } from '../../../src/chain/launches.js'
import type { ActiveChain, MainCiView } from '../../../src/chain/model.js'
import { leadRun, pushStatus, runDurationMs, stuckSince, waitingJobs, type CiView } from '../../../src/ci/model.js'
import type { TrackerUrls } from '../../../src/state.js'
import { ciLevel, countedViews, worstCiLevel } from '../ci.js'
import { chainHoldOf, holdPlace, type ChainHold } from '../ciHold.js'
import { formatAgo, formatClock, formatMoment, formatSpan } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { CloseIcon, InfoIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { SEG_CLASS, type ChipLook } from './chipLook.js'
import { History, isDone, Length, Push, runsOf, short, type Fixes } from './CiRuns.js'
import { NoticeFixButton } from './FixButtons.js'
import './ci.css'

/** The address hash that opens the CI panel; a task id never equals it. */
export const CI_HASH = 'ci'

/** The hash that opens the CI panel on the runs of a fix of main that is over (BTN-153). */
export const ciHash = (fix: string) => `${CI_HASH}/${fix}`

/** Whether the hash opens the CI panel, and on which fix if on one. */
export function ciFocus(hash: string): { open: boolean; fix: string | null } {
  if (hash === CI_HASH) return { open: true, fix: null }
  return hash.startsWith(`${CI_HASH}/`) ? { open: true, fix: hash.slice(CI_HASH.length + 1) } : { open: false, fix: null }
}

const CI_CLASS: Record<ChipLook, string> = { tag: 'chip chip--ci', tab: 'side-tab', seg: SEG_CLASS }

/** The CI badge: a chip in the project head, a tab on the side column's card or a segment of the narrow head. It opens the CI panel. */
export function CiChip({ views, open, look = 'tag', onToggle }: { views: CiView[]; open: boolean; look?: ChipLook; onToggle: () => void }) {
  const now = useNow(1_000)
  const level = worstCiLevel(views, now)
  const running = countedViews(views).flatMap((view) => (view.current === null ? [] : runsOf(view.current))).filter((run) => run.status === 'running')
  const clock = running.length === 0 ? null : Math.max(...running.map((run) => runDurationMs(run, now) ?? 0))
  const label = t.ci.title(t.ci.levels[level])

  return (
    <button
      type="button"
      className={`${CI_CLASS[look]} chip--ci-${level}`}
      aria-expanded={open}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      <span className="ci-dot" aria-hidden="true" />
      {/* On a phone's tight head a running clock stands for the word (BTN-1162). */}
      {(look !== 'seg' || clock === null) && t.ci.chip}
      {clock !== null && <span className="count-badge">{formatClock(clock)}</span>}
    </button>
  )
}

/** What a card says beyond its CI's runs (BTN-829): the chain's wait in the card it concerns, the project's after-green commands in the first. */
interface Extras {
  hold: { hold: ChainHold; at: 'push' | 'pushed' | 'apart' } | null
  afterGreen: NonNullable<MainCiView['afterGreen']> | null
  /** The chain waits for the after-green commands: their row says so, not a line of its own. */
  held: boolean
  /** The name of the hub's machine they ran on, where the hub has several (BTN-1597). */
  machine?: string
}

const NO_EXTRAS: Extras = { hold: null, afterGreen: null, held: false }

/** The side panel with each CI's runs; a CI the project does not count goes after those it counts (BTN-828). */
export function CiPanel({
  views,
  urls,
  fixes,
  fix,
  main,
  wait,
  machine,
  onClose,
}: {
  views: CiView[]
  urls: TrackerUrls
  fixes: FixEpisode[]
  fix: string | null
  /** What the chain knows of the project's main (BTN-829). */
  main: MainCiView | undefined
  /** The project's chain's wait on main, if it waits. */
  wait: ActiveChain['ciWait']
  /** The name of the hub's own machine, where the hub has several: the after-green row names it (BTN-1597). */
  machine?: string
  onClose: () => void
}) {
  const episode = fixes.find((each) => each.id === fix)
  const now = useNow(1_000)
  const closeRef = useRef<HTMLButtonElement>(null)
  const ordered = [...views.filter((view) => view.counted), ...views.filter((view) => !view.counted)]
  const hold = chainHoldOf(wait, main)
  const place = hold === null ? null : holdPlace(hold, ordered)
  const known: Fixes = {
    episodes: fixes,
    marked: new Set([episode?.red, episode?.end?.commit].filter((commit) => commit != null)),
    pushes: main?.pushes ?? {},
  }
  const extrasOf = (index: number): Extras => ({
    hold: hold !== null && hold.kind !== 'after' && place?.index === index ? { hold, at: place.at } : null,
    afterGreen: index === 0 ? (main?.afterGreen ?? null) : null,
    held: hold?.kind === 'after',
    ...(machine !== undefined && { machine }),
  })

  useEffect(() => closeRef.current?.focus({ preventScroll: true }), [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.querySelector('dialog[open]') === null) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <aside className="panel ci-card" aria-label={t.ci.panel}>
      <header className="panel__head">
        <h2 className="panel__task">{t.ci.panel}</h2>
        <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closePanel} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      {ordered.map((view, index) => {
        const key = `${view.kind}-${view.remote}`
        const extras = extrasOf(index)
        return index > 0 && extras.hold === null && mirrors(view, ordered[0]!, now) ? (
          <CiMirror key={key} view={view} now={now} urls={urls} fixes={known} />
        ) : (
          <CiSection key={key} view={view} now={now} urls={urls} fixes={known} extras={extras} />
        )
      })}
    </aside>
  )
}

/** A later CI that ran the first one's finished commit to the same end: its card would repeat the first (`docs/design.md`, "One fact once"). */
function mirrors(view: CiView, first: CiView, now: Date): boolean {
  const push = view.current
  const base = first.current
  if (push === null || base === null) return false
  const status = pushStatus(runsOf(push))
  return push.commit === base.commit && status === pushStatus(runsOf(base)) && isDone(status) && view.error === null && view.pushed === null && stuckSince(view, now) === null
}

const sectionClass = (view: CiView, now: Date, extra = '') => `ci ci--${ciLevel(view, now)}${view.counted ? '' : ' ci--uncounted'}${extra}`

function Lamp({ view, now }: { view: CiView; now: Date }) {
  return (
    <Tipped
      className="ci__lamp"
      inline
      focusable
      align="start"
      tip={
        <>
          <span>{t.ci.api[view.health]}</span>
          {view.checkedAt !== null && <span>{t.ci.checked(formatAgo(view.checkedAt, now))}</span>}
        </>
      }
    >
      <span className="ci-dot" aria-hidden="true" />
    </Tipped>
  )
}

/** A CI outside the project's `ci.kinds` judges nothing: it says so in its head. */
function Uncounted({ view }: { view: CiView }) {
  return view.counted ? null : (
    <span className="ci-status ci__uncounted" title={t.ci.uncountedTitle}>
      {t.ci.uncounted}
    </span>
  )
}

function AllRuns({ url }: { url: string }) {
  return (
    <a className="ci__all" href={url} target="_blank" rel="noreferrer" title={t.ci.allRuns} aria-label={t.ci.allRuns}>
      ↗
    </a>
  )
}

/** Each CI is a card: the verdict of its last push, its commit and tasks in view; workflows, jobs and history folded. */
function CiSection({ view, now, urls, fixes, extras }: { view: CiView; now: Date; urls: TrackerUrls; fixes: Fixes; extras: Extras }) {
  return (
    <section className={sectionClass(view, now)}>
      <header className="ci__head">
        <Lamp view={view} now={now} />
        <span className="ci__name cap-text">{t.ci.kinds[view.kind]}</span>
        <span className="ci__remote cap-text">{view.remote}</span>
        <Uncounted view={view} />
        <AllRuns url={view.url} />
      </header>
      <CiBody view={view} now={now} urls={urls} fixes={fixes} extras={extras} />
    </section>
  )
}

/** The chain's wait, in the words of the card it stands in: apart from the push it waits on, the line names the commit. */
function Hold({ hold, commit, now }: { hold: ChainHold; commit: string | null; now: Date }) {
  const text =
    hold.kind === 'late'
      ? (hold.unanswered === true ? t.ci.hold.unanswered : t.ci.hold.late)(commit, formatMoment(hold.until, now))
      : hold.kind === 'local'
        ? t.ci.hold.local(commit, formatMoment(hold.since, now))
        : t.ci.hold.verdict(commit, formatMoment(hold.since, now))
  return (
    <p className="ci__hold">
      <span className="ci-status-dot ci-status-dot--queued" aria-hidden="true" />
      <span>{text}</span>
    </p>
  )
}

/**
 * The last run of the project's `commands.afterGreen` (BTN-829): a dot, the label, how it went and, once over, when at
 * the right. That the next task waits for the running commands is the tip's, marked by an "i" after the text.
 */
export function AfterGreen({ run, held, now, machine }: { run: NonNullable<MainCiView['afterGreen']>; held: boolean; now: Date; machine?: string }) {
  const commit = short(run.commit)
  const end = run.running ? undefined : run.end
  const look = run.running ? 'running' : end === undefined ? 'notTaken' : end.state === 'done' ? 'success' : end.state === 'failed' ? 'failure' : 'notTaken'
  const text = run.running
    ? t.ci.after.running(commit, formatMoment(run.since, now))
    : end === undefined
      ? t.ci.after.unseen(commit, formatAgo(run.since, now))
      : end.state === 'done'
        ? t.ci.after.done(commit)
        : end.state === 'failed'
          ? t.ci.after.failed(end.command, end.code, commit)
          : t.ci.after.skipped(commit, say(end.reason))
  const waits = run.running && held
  return (
    <Tipped
      className="ci__after"
      focusable
      align="start"
      tip={
        <>
          <span>{t.ci.after.title}</span>
          {waits && <span>{t.ci.after.held}</span>}
          {end?.state === 'failed' && <span>{t.ci.after.failedTip}</span>}
        </>
      }
    >
      <span className={`ci-status-dot ci-status-dot--${look}`} aria-label={t.ci.status[look]} role="img" />
      <span className="ci__label">{t.ci.after.label}</span>
      <span className="ci__after-text">
        {machine !== undefined && <span className="tag ci__after-machine">{machine}</span>}
        {machine !== undefined && ' '}
        {text}
        {waits && (
          <span className="ci__after-mark">
            <InfoIcon />
          </span>
        )}
      </span>
      {end !== undefined && <span className="ci__after-ago">{formatAgo(end.at, now)}</span>}
    </Tipped>
  )
}

/** A mirror's "same commit" and its length beside it, wrapping together. */
export function MirrorTime({ length }: { length: number }) {
  return (
    <span className="ci__mirror-time">
      <span className="ci__same" title={t.ci.sameTitle}>
        {t.ci.same}
      </span>
      <Length length={length} />
    </span>
  )
}

/** A mirror is one line — the dot, the name, "same commit" and its length — and opens into the whole card. */
function CiMirror({ view, now, urls, fixes }: { view: CiView; now: Date; urls: TrackerUrls; fixes: Fixes }) {
  const length = runDurationMs(leadRun(runsOf(view.current!), now), now)
  return (
    <section className={sectionClass(view, now, ' ci--mirror')}>
      <Fold
        className="ci__mirror"
        summaryClassName="ci__mirror-toggle"
        header={(toggle) => (
          <header className="ci__head">
            <Lamp view={view} now={now} />
            {toggle}
            <AllRuns url={view.url} />
          </header>
        )}
        summary={
          <span className="ci__mirror-line">
            <span className="ci__name cap-text">{t.ci.kinds[view.kind]}</span>
            <span className="ci__remote cap-text">{view.remote}</span>
            <Uncounted view={view} />
            <MirrorTime length={length ?? 0} />
          </span>
        }
      >
        {() => <CiBody view={view} now={now} urls={urls} fixes={fixes} extras={NO_EXTRAS} />}
      </Fold>
    </section>
  )
}

function CiBody({ view, now, urls, fixes, extras }: { view: CiView; now: Date; urls: TrackerUrls; fixes: Fixes; extras: Extras }) {
  const stuck = stuckSince(view, now)
  const queued = stuck !== null && view.current !== null && runsOf(view.current).some((run) => run.status === 'queued' && run.createdAt === stuck)
  const hold = (at: 'push' | 'pushed' | 'apart') =>
    extras.hold?.at === at ? <Hold hold={extras.hold.hold} commit={at === 'apart' ? short(extras.hold.hold.commit) : null} now={now} /> : null
  return (
    <div className="ci__body">
      <FoldSlot>{hold('apart')}</FoldSlot>
      <FoldSlot>
        {view.error !== null && (
          <div className="ci__trouble">
            <p className={`notice ${view.health === 'off' ? 'notice--warn' : 'notice--error'} ci__notice`}>{say(view.error)}</p>
            <NoticeFixButton project={null} notice={view.error} />
          </div>
        )}
      </FoldSlot>
      <FoldSlot>
        {stuck !== null && (
          <p className="notice notice--warn ci__notice">
            {queued ? t.ci.stuckRun(formatAgoSpan(stuck, now)) : t.ci.stuckPush(short(view.pushed!.commit), formatAgoSpan(stuck, now))}
          </p>
        )}
      </FoldSlot>
      <FoldSlot>{stuck === null && view.pushed !== null && <p className="ci__state">{t.ci.pushed(short(view.pushed.commit))}</p>}</FoldSlot>
      <FoldList gapless appear={false} items={waitingJobs(view.current, now).map((job) => ({
        key: `${job.name}:${job.since}`,
        children: <p className="ci__state">{t.ci.jobWaits(job.name, formatAgoSpan(job.since, now))}</p>,
      }))} />
      <FoldSlot>{hold('pushed')}</FoldSlot>
      {view.current !== null && (
        <Push
          current={view.current}
          brought={view.current.manual ? undefined : view.brought?.[view.current.commit]}
          busy={view.busy}
          retries={view.retries}
          now={now}
          urls={urls}
          fixes={fixes}
          hold={hold('push')}
        />
      )}
      <FoldSlot>{extras.afterGreen !== null && <AfterGreen run={extras.afterGreen} held={extras.held} now={now} {...(extras.machine !== undefined && { machine: extras.machine })} />}</FoldSlot>
      {view.history.length > 0 ? (
        <History runs={view.history} now={now} marked={fixes.marked} pushes={fixes.pushes} brought={view.brought ?? {}} urls={urls} />
      ) : (
        view.checkedAt !== null && view.health === 'ok' && <p className="ci__state">{t.ci.noRuns}</p>
      )}
    </div>
  )
}

/** How long ago `at` was, as a span without "ago". */
function formatAgoSpan(at: string, now: Date): string {
  return formatSpan(new Date(2 * now.getTime() - Date.parse(at)).toISOString(), now)
}
