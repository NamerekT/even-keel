import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { POSTPONE_DAYS, type LeakAction, type LeakApplyItem, type LeaksInventory, type LoadKind, type UnusedRow } from '../../../src/stats/leaks.js'
import type { Around } from '../i18n/leaks-ru.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Segmented } from '../stats/common.js'
import { formatDay, localDay } from '../stats/period.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Band } from '../ui/blocks.js'
import { approx, loadTokens } from './findings.js'
import '../tools/addPackage.css'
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

/**
 * The "Connected but barely used" window (BTN-2032): each MCP server or skill turned off, postponed for a week or kept;
 * "Apply" changes only Even Keel's settings — the project's packages, the hidden skills — and its own choices.
 */
export function UnusedModal({
  rows,
  inventory,
  project,
  label,
  period,
  trim,
  onClose,
}: {
  rows: readonly UnusedRow[]
  inventory: LeaksInventory | null
  /** The project's id, and its label for the text. */
  project: string
  label: string
  period: string
  /** "Trim the tools" is on: hidden skills work. */
  trim: boolean
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const { send, sending, failure } = useCommand()
  const [picked, setPicked] = useState<Record<string, LeakAction>>({})
  const { unused } = t.leaks
  const until = dayOf(new Date(Date.now() + POSTPONE_DAYS * DAY_MS).toISOString())
  const chosen = rows.flatMap((row) => {
    const action = picked[keyOf(row.kind, row.name)]
    return action === undefined ? [] : [{ row, action }]
  })
  const hides = chosen.some(({ row, action }) => row.kind === 'skill' && action === 'off')

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  const pick = (row: UnusedRow, action: LeakAction) =>
    setPicked((now) => {
      const key = keyOf(row.kind, row.name)
      const next = { ...now }
      if (next[key] === action) delete next[key]
      else next[key] = action
      return next
    })

  const apply = async () => {
    const items: LeakApplyItem[] = chosen.map(({ row, action }) => ({ kind: row.kind, name: row.name, action }))
    if (await send('leaks/apply', { project, items })) onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="add-package leaks-advice leaks-unused"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <div className="add-package__frame">
        <header className="leaks-advice__head">
          <h2 id={heading} className="add-package__title">
            {unused.title}
          </h2>
          <p className="leaks-advice__subtitle">{unused.subtitle(label, period)}</p>
        </header>
        <div className="add-package__body">
          <section className="leaks-advice__part">
            <h3 className="leaks-advice__label">{unused.each}</h3>
            <table className="leaks-advice__table leaks-unused__table">
              <thead>
                <tr>
                  <th>{unused.table.what}</th>
                  <th className="leaks-unused__number" title={unused.sizeTip}>
                    {unused.table.size}
                  </th>
                  <th className="leaks-unused__number">{unused.table.called}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const size = loadTokens(inventory?.start ?? null, row.kind, row.name)
                  const blocked = offBlocked(row, inventory)
                  const offWord = row.kind === 'skill' ? unused.actions.hide : unused.actions.off
                  return (
                    <tr key={keyOf(row.kind, row.name)}>
                      <td>
                        <span className="leaks-unused__name">
                          <strong>{row.name}</strong>
                          <span className="tag">{unused.kinds[row.kind]}</span>
                        </span>
                      </td>
                      <td className="leaks-unused__number leaks-unused__size">{size === null ? '—' : approx(size)}</td>
                      <td className="leaks-unused__number" title={row.recountFrom === null ? undefined : unused.recountTip(dayOf(row.recountFrom))}>
                        {row.called === 0 ? (
                          <span className="leaks-unused__never">{unused.never}</span>
                        ) : (
                          <span className="leaks-advice__nowrap">
                            {row.called} <span className="leaks-unused__of">{unused.of(row.sessions)}</span>
                          </span>
                        )}
                      </td>
                      <td className="leaks-unused__pick">
                        <Segmented<LeakAction | ''>
                          label={unused.choose(row.name)}
                          options={[
                            ['off', offWord, blocked ?? undefined],
                            ['postpone', unused.actions.postpone],
                            ['keep', unused.actions.keep],
                          ]}
                          value={picked[keyOf(row.kind, row.name)] ?? ''}
                          blocked={blocked === null ? [] : ['off']}
                          onChange={(action) => action !== '' && pick(row, action)}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
          <section className="leaks-advice__part">
            <h3 className="leaks-advice__label">{unused.plan}</h3>
            {chosen.length === 0 ? (
              <p className="leaks-advice__text leaks-unused__nothing">{unused.nothing}</p>
            ) : (
              <ul className="leaks-advice__list">
                {chosen.map(({ row, action }) => (
                  <li key={keyOf(row.kind, row.name)}>{planLine(row, action, label, inventory, until)}</li>
                ))}
                {hides && !trim && <li>{unused.hideTrimOff}</li>}
              </ul>
            )}
          </section>
          <p className="leaks-advice__own">{unused.note}</p>
          {failure !== null && <Band tone="error">{say(failure)}</Band>}
        </div>
        <footer className="add-package__foot">
          <span className="add-package__spacer" />
          <button type="button" className="button" onClick={onClose}>
            {unused.cancel}
          </button>
          <button type="button" className="button button--primary" disabled={chosen.length === 0 || sending} onClick={() => void apply()}>
            {unused.apply}
          </button>
        </footer>
      </div>
    </dialog>
  )
}
