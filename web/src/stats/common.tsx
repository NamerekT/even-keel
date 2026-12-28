import { Fold } from '../ui/Fold.js'
import type { TrackerUrls } from '../../../src/state.js'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { TALLY_DISABLED, TALLY_UNCHOSEN } from '../../../src/stats/mode.js'
import type { StatsAnswer } from '../../../src/stats/model.js'
import { say, t } from '../i18n/index.js'
import { openUpdateWindow } from '../layout/Updates.js'
import { every, whenInView } from '../live/background.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { openTab, SHARED_SCOPE } from '../pages/settingsStore.js'
import { stepPath } from '../pages/setupSteps.js'
import { issueLink } from '../state.js'
import { Band, CardHead } from '../ui/blocks.js'
import { HelpTip } from '../pages/settingsParts.js'
import { missingFields } from './connectionFields.js'

const REFRESH_MS = 5 * 60_000

export type Loaded<T> = { key: string; answer: StatsAnswer<T> } | { key: string; failure: string }

/**
 * A Tally answer for `key`, read again every 5 minutes while the tab is in view, on any device (BTN-2151). It is a background read and stays off the top bar (BTN-1257):
 * where it is shown says it is reading — a skeleton, the strip's own, a placeholder at the header's numbers.
 * Data of the previous key stays until the new one comes; a failure of the previous key is no answer to the new one.
 */
export function useStatsAnswer<T>(key: string | null, load: () => Promise<StatsAnswer<T>>, refresh = true): Loaded<T> | null {
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null)

  useEffect(() => {
    if (key === null) return
    let alive = true
    const run = () =>
      load().then(
        (answer) => alive && setLoaded({ key, answer }),
        (reason: unknown) => alive && setLoaded({ key, failure: reason instanceof Error ? reason.message : String(reason) }),
      )
    let poll: (() => void) | undefined
    const first = whenInView(() => {
      void run()
      if (refresh) poll = every(() => void run(), REFRESH_MS, true)
    })
    return () => {
      alive = false
      first()
      poll?.()
    }
  }, [key])

  return isStale(loaded, key) && loadedData(loaded) === null ? null : loaded
}

export function loadedData<T>(loaded: Loaded<T> | null): T | null {
  return loaded !== null && 'answer' in loaded && loaded.answer.state === 'ok' ? loaded.answer.data : null
}

/** Whether the answer on the page is not the one for `key` yet: nothing has come, or what is shown belongs to the previous filter. */
export function isStale(loaded: Loaded<unknown> | null, key: string | null): boolean {
  return loaded === null || loaded.key !== key
}

export type SkeletonShape = 'page' | 'tiles' | 'lines'

export function Skeleton({ shape }: { shape: SkeletonShape }) {
  return (
    <div className="skeleton" role="status" aria-label={t.stats.reading}>
      {shape !== 'lines' && (
        <div className="skeleton__row">
          {[0, 1, 2, 3].map((each) => (
            <span key={each} className="skeleton__block" />
          ))}
        </div>
      )}
      {shape === 'page' && <span className="skeleton__block skeleton__block--tall" />}
      {shape !== 'tiles' && [0, 1, 2].map((each) => <span key={each} className="skeleton__block skeleton__block--line" style={{ width: `${90 - each * 18}%` }} />)}
    </div>
  )
}

/** `onShorter` — where a shorter period would get the read through: the button of a read that ran out of time. */
export function AnswerNotice({ loaded, shape = 'lines', onShorter }: { loaded: Loaded<unknown> | null; shape?: SkeletonShape; onShorter?: () => void }) {
  if (loaded === null) return <Skeleton shape={shape} />
  if ('failure' in loaded) return <p className="notice notice--error">{t.stats.failed(loaded.failure)}</p>
  if (loaded.answer.state === 'off') return <OffNotice reason={loaded.answer.reason} />
  if (loaded.answer.state === 'timeout')
    return (
      <Band
        tone="error"
        action={onShorter && (
          <button type="button" className="button button--small" onClick={onShorter}>
            {t.stats.shorter}
          </button>
        )}
      >
        {t.stats.timeout}
      </Band>
    )
  if (loaded.answer.state === 'error')
    return (
      <p className="notice notice--error">
        {t.stats.dbError(loaded.answer.error)} <SettingsLink>{t.stats.connectionLink}</SettingsLink>
      </p>
    )
  if (loaded.answer.state === 'newer') return <NewerNotice {...loaded.answer} />
  return null
}

/** The database is newer than the running code (BTN-133): the way out is the update window, or a restart when the build on disk knows it. */
function NewerNotice({ version, known, restart }: { version: number; known: number; restart: boolean }) {
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const busy = sending || (state?.updates.progress ?? null) !== null
  const action = !restart ? (
    <button type="button" className="button button--small" onClick={openUpdateWindow}>
      {t.stats.openUpdates}
    </button>
  ) : state?.updates.canRestart === true ? (
    <button type="button" className="button button--small" disabled={busy} onClick={() => void send('updates/restart')}>
      {t.stats.restartNow}
    </button>
  ) : undefined
  return (
    <Band tone="error" action={action}>
      <span>{restart ? t.stats.restart(version, known) : t.stats.newer(version, known)}</span>
      {failure !== null && <span role="alert">{say(failure)}</span>}
    </Band>
  )
}

/** Stats the user turned off or has not chosen are not an error: a plain note with the way to turn them on. */
function OffNotice({ reason }: { reason: string }) {
  if (reason === TALLY_DISABLED)
    return (
      <p className="notice">
        {t.stats.disabled} <SettingsLink>{t.stats.disabledLink}</SettingsLink>
      </p>
    )
  if (reason === TALLY_UNCHOSEN)
    return (
      <p className="notice">
        {t.stats.unchosen} <Link to={stepPath('stats')}>{t.stats.unchosenLink}</Link>
      </p>
    )
  return (
    <p className="notice notice--warn">
      {t.stats.off(missingFields(reason))} <SettingsLink>{t.stats.connectionLink}</SettingsLink>
    </p>
  )
}

/** To the stats tab of the settings, where the mode and the connection fields are. */
function SettingsLink({ children }: { children: ReactNode }) {
  return (
    <Link to="/settings" onClick={() => openTab(SHARED_SCOPE, 'stats')}>
      {children}
    </Link>
  )
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  blocked = [],
  busy = false,
}: {
  label: string
  /** The value, what the item shows, its tip; an item that shows only an icon is named by its tip. */
  options: [T, ReactNode, string?][]
  value: T
  onChange: (value: T) => void
  /** Options greyed and not picked; the caller says why next to the switch. */
  blocked?: readonly T[]
  /** The picked value is on its way (`useOptimistic`): the items stay pressable, a new pick folds into the command. */
  busy?: boolean
}) {
  return (
    <div className="segmented" role="group" aria-label={label} aria-busy={busy || undefined}>
      {options.map(([option, text, title]) => (
        <button
          key={option}
          type="button"
          title={title}
          aria-label={typeof text === 'string' ? undefined : title}
          className={option === value ? 'segmented__item segmented__item--on' : 'segmented__item'}
          aria-pressed={option === value}
          aria-disabled={blocked.includes(option) || undefined}
          onClick={() => {
            if (!blocked.includes(option)) onChange(option)
          }}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

/** `url` — the link the launch log recorded, over the tracker's template. */
export function TaskKey({ id, trackerUrls, url = null }: { id: string; trackerUrls: TrackerUrls; url?: string | null }) {
  const link = url ?? issueLink(trackerUrls, id)
  return link === null ? (
    <span className="stats__key">{id}</span>
  ) : (
    <a className="stats__key" href={link} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
      {id}
    </a>
  )
}

export interface FoldControl {
  open: boolean
  onToggle: (open: boolean) => void
}

/** With `fold` the head opens and folds the section, and a folded one does not render its content. `remark` is a joke scribbled on the head's margin. */
export function Section({
  title,
  help,
  aside,
  remark,
  fold,
  busy = false,
  children,
}: {
  title: string
  help?: string
  aside?: ReactNode
  remark?: string | null
  fold?: FoldControl
  busy?: boolean
  children: ReactNode
}) {
  const notes = (
    <>
      {aside}
      {help && <HelpTip text={help} />}
      {remark && <span className="stats-remark"><span className="stats-remark__text">{remark}</span></span>}
    </>
  )
  if (fold === undefined) return (
    <section className="ui-card stats-section" aria-busy={busy}>
      <CardHead className="stats-section__head" title={title}>{notes}</CardHead>
      <div className="stats-section__body">{children}</div>
    </section>
  )
  return (
    <section className={fold.open ? 'ui-card stats-section' : 'ui-card stats-section stats-section--folded'} aria-busy={busy}>
      <Fold open={fold.open} onOpenChange={fold.onToggle} summary={title} summaryClassName="stats-section__fold"
        header={(toggle) => <CardHead className="stats-section__head stats-section__head--fold" title={toggle} onClick={(event) => {
          if (!(event.target as HTMLElement).closest('button')) fold.onToggle(!fold.open)
        }}>{notes}</CardHead>}
      >
        <div className="stats-section__body">{children}</div>
      </Fold>
    </section>
  )
}
