import { useState, type ReactNode } from 'react'
import { POSTPONE_DAYS, type LeakAction, type LeakApplyItem, type LeaksInventory, type LoadKind, type StatsLeaks, type UnusedRow } from '../../../src/stats/leaks.js'
import type { Around } from '../i18n/leaks-ru.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Segmented } from '../stats/common.js'
import { formatDay, localDay } from '../stats/period.js'
import { Band } from '../ui/blocks.js'
import { adviceOf } from './advice.js'
import { normText, type FindingRow } from './findings.js'
import { FindingWindow } from './FindingWindow.js'
import { itemsOf, type Item } from './items.js'
import { promptOf } from './prompt.js'
import '../stats/overview.css'

const DAY_MS = 24 * 60 * 60 * 1000

const keyOf = (kind: LoadKind, name: string) => `${kind}\n${name}`

const dayOf = (iso: string) => formatDay(localDay(new Date(iso)), false)

/** Why a row's "Turn off" is greyed: an MCP server no package brings or the tracker's; `null` — it may go. */
function offBlocked(row: UnusedRow, inventory: LeaksInventory | null): string | null {
  if (row.kind === 'skill') return null
  const server = inventory?.servers[row.name]
  if (server === undefined) return t.leaks.unused.offUnknown
  return server.tracker ? t.leaks.unused.offTracker : null
}

const around = ([before, after]: Around, name: ReactNode): ReactNode => (
  <>
    {before}
    <strong>{name}</strong>
    {after}
  </>
)

/** A line of "What Even Keel will do" for a row's choice. */
function planLine(row: UnusedRow, action: LeakAction, project: string, inventory: LeaksInventory | null, until: string): ReactNode {
  const { unused } = t.leaks
  if (action === 'postpone') return around(unused.postpone(until), row.name)
  if (action === 'keep') return around(unused.keep, row.name)
  if (row.kind === 'skill') return around(unused.hide(row.name), row.name)
  const pkg = inventory?.servers[row.name]?.pkg ?? row.name
  return pkg === row.name ? around(unused.off(project), row.name) : around(unused.offPackage(project, row.name), pkg)
}

const actionWord = (kind: LoadKind, action: LeakAction): string => {
  const { actions } = t.leaks.unused
  return action === 'off' && kind === 'skill' ? actions.hide : actions[action]
}

/**
 * The "Connected but barely used" window (BTN-2032): each MCP server or skill turned off, postponed for a week or kept;
 * "Apply" changes only Even Keel's settings — the project's packages, the hidden skills — and its own choices.
 */
export function UnusedModal({
  finding,
  leaks,
  inventory,
  project,
  label,
  period,
  trim,
  load,
  onNorm,
  onClose,
}: {
  finding: FindingRow
  leaks: StatsLeaks
  inventory: LeaksInventory | null
  /** The project's id, and its label for the text. */
  project: string
  label: string
  period: string
  /** "Trim the tools" is on: hidden skills work. */
  trim: boolean
  /** Opened from the start's servers or skills: the first of them is picked. */
  load?: LoadKind
  onNorm: () => void
  onClose: () => void
}) {
  const { send, sending, failure } = useCommand()
  const [picked, setPicked] = useState<Record<string, LeakAction>>({})
  const { unused } = t.leaks
  const { rows } = leaks.unused
  const until = dayOf(new Date(Date.now() + POSTPONE_DAYS * DAY_MS).toISOString())
  const chosen = rows.flatMap((row) => {
    const action = picked[keyOf(row.kind, row.name)]
    return action === undefined ? [] : [{ row, action }]
  })
  const hides = chosen.some(({ row, action }) => row.kind === 'skill' && action === 'off')
  const advice = adviceOf('unused', leaks, inventory, finding, period)
  const items = itemsOf('unused', leaks, inventory, {})
  const first = load === undefined ? undefined : rows.find((row) => row.kind === load)

  const pick = (row: UnusedRow, action: LeakAction) =>
    setPicked((now) => {
      const key = keyOf(row.kind, row.name)
      const next = { ...now }
      if (next[key] === action) delete next[key]
      else next[key] = action
      return next
    })

  const apply = async () => {
    const sent: LeakApplyItem[] = chosen.map(({ row, action }) => ({ kind: row.kind, name: row.name, action }))
    if (await send('leaks/apply', { project, items: sent })) onClose()
  }

  const choice = (item: Item) => {
    const row = rows.find((each) => keyOf(each.kind, each.name) === item.key)
    if (row === undefined) return null
    const blocked = offBlocked(row, inventory)
    return (
      <>
        <section className="finding__part">
          <h3 className="finding__label">{t.leaks.window.parts.choice}</h3>
          <Segmented<LeakAction | ''>
            label={unused.choose(row.name)}
            options={[
              ['off', actionWord(row.kind, 'off'), blocked ?? undefined],
              ['postpone', unused.actions.postpone],
              ['keep', unused.actions.keep],
            ]}
            value={picked[item.key] ?? ''}
            blocked={blocked === null ? [] : ['off']}
            onChange={(action) => action !== '' && pick(row, action)}
          />
          {row.recountFrom !== null && <p className="finding__say">{unused.recountTip(dayOf(row.recountFrom))}</p>}
        </section>
        <section className="finding__part">
          <h3 className="finding__label">{unused.plan}</h3>
          {chosen.length === 0 ? (
            <p className="finding__say">{unused.nothing}</p>
          ) : (
            <ul className="finding__plan">
              {chosen.map(({ row: each, action }) => (
                <li key={keyOf(each.kind, each.name)}>{planLine(each, action, label, inventory, until)}</li>
              ))}
              {hides && !trim && <li>{unused.hideTrimOff}</li>}
            </ul>
          )}
        </section>
        {failure !== null && <Band tone="error">{say(failure)}</Band>}
      </>
    )
  }

  return (
    <FindingWindow
      title={unused.title}
      label={label}
      project={project}
      sub={advice.sub}
      why={advice.why}
      todo={advice.do}
      own={unused.note}
      items={items}
      total={items.length}
      first={first === undefined ? undefined : keyOf(first.kind, first.name)}
      prompt={promptOf({ id: 'unused', project: label, sub: advice.sub, norm: normText('unusedShare', leaks.norms.unusedShare), items, total: items.length })}
      chosen={(item) => {
        const action = picked[item.key]
        return action === undefined ? null : actionWord(item.key.startsWith('skill\n') ? 'skill' : 'mcp', action)
      }}
      extra={choice}
      action={
        <button type="button" className="button button--primary finding__apply" disabled={chosen.length === 0 || sending} onClick={() => void apply()}>
          {unused.apply}
        </button>
      }
      onNorm={onNorm}
      onClose={onClose}
    />
  )
}
