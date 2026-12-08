import { useEffect, useId, useRef, type ReactNode } from 'react'
import type { LeakId, StatsLeaks } from '../../../src/stats/leaks.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { formatRatio, formatShare, formatUsd, modelLabel } from '../stats/format.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { EffortBars } from '../ui/RunLabelTag.js'
import { callText, minutes, normText, NORM_OF, type FindingRow } from './findings.js'
import '../tools/addPackage.css'

interface Advice {
  subtitle: string
  why: string
  do: readonly string[]
  /** The concrete cases behind the figure: its columns, then its rows. */
  table?: { head: string[]; rows: ReactNode[][] }
}

const ERROR_CHARS = 140

function adviceOf(id: LeakId, leaks: StatsLeaks, row: FindingRow): Advice {
  const norm = normText(NORM_OF[id], leaks.norms[NORM_OF[id]])
  const plain = `${row.value} ${row.caption}`
  switch (id) {
    case 'start': {
      const { median, sessions } = leaks.start
      const extra = formatTokens(Math.max(0, (median ?? 0) - leaks.norms.startTokens))
      return { subtitle: t.leaks.advice.normed(row.value, norm), why: t.leaks.start.why(row.value, extra, sessions), do: t.leaks.start.do }
    }
    case 'reread': {
      const { repeats, reads, share, files } = leaks.reread
      const { table } = t.leaks.reread
      return {
        subtitle: t.leaks.reread.subtitle(formatShare(share), norm),
        why: t.leaks.reread.why(repeats, reads, formatShare(share)),
        do: t.leaks.reread.do,
        table: { head: [table.file, table.repeats], rows: files.map((file) => [<code>{file.path}</code>, file.repeats]) },
      }
    }
    case 'ramp': {
      const { count, sessions, median, rows } = leaks.ramp
      const { table } = t.leaks.ramp
      return {
        subtitle: plain,
        why: t.leaks.ramp.why(count, sessions, norm, median === null ? '—' : formatTokens(median)),
        do: t.leaks.ramp.do,
        table: { head: [table.task, table.tokens], rows: rows.map((each) => [each.task ?? t.leaks.ramp.noTask, formatTokens(each.tokens)]) },
      }
    }
    case 'loops': {
      const { count, rows } = leaks.loops
      const { table } = t.leaks.loops
      return {
        subtitle: plain,
        why: t.leaks.loops.why(count, Math.max(0, ...rows.map((each) => each.times))),
        do: t.leaks.loops.do,
        table: {
          head: [table.call, table.error, table.times],
          rows: rows.map((each) => [
            <code>{callText(each.brief)}</code>,
            <span title={each.error}>{each.error.length > ERROR_CHARS ? `${each.error.slice(0, ERROR_CHARS)}…` : each.error}</span>,
            each.times,
          ]),
        },
      }
    }
    case 'overEstimate': {
      const { count, closed, rows } = leaks.overEstimate
      const { table } = t.leaks.overEstimate
      const offered = rows.some((each) => each.splitOffered)
      return {
        subtitle: plain,
        why: t.leaks.overEstimate.why(count, closed, t.leaks.overEstimate.norm(leaks.norms.overEstimate)),
        do: offered ? [...t.leaks.overEstimate.do, t.leaks.overEstimate.doOffered] : t.leaks.overEstimate.do,
        table: {
          head: offered ? [table.task, table.estimate, table.spent, table.ratio, table.split] : [table.task, table.estimate, table.spent, table.ratio],
          rows: rows.map((each) => {
            const cells: ReactNode[] = [<span title={each.title ?? undefined}>{each.task}</span>, minutes(each.estimateMin), minutes(each.activeMin), formatRatio(each.ratio)]
            return offered ? [...cells, each.splitOffered ? t.leaks.overEstimate.splitYes : ''] : cells
          }),
        },
      }
    }
    case 'bigModel': {
      const { cost, limit, rows } = leaks.bigModel
      const { table } = t.leaks.bigModel
      const why = t.leaks.bigModel.why(norm, formatUsd(cost))
      return {
        subtitle: plain,
        why: limit === null ? why : `${why} ${t.leaks.bigModel.whyLimit(formatShare(limit))}`,
        do: t.leaks.bigModel.do,
        table: {
          head: [table.task, table.estimate, table.run, table.cost],
          rows: rows.map((each) => [
            <span title={each.title ?? undefined}>{each.task}</span>,
            minutes(each.estimateMin),
            <span title={each.effort}>
              {modelLabel(each.model)}
              <EffortBars effort={each.effort} spaced className="leaks-advice__effort" />
            </span>,
            formatUsd(each.cost),
          ]),
        },
      }
    }
  }
}

/** "How to fix" of a finding Even Keel can only advise on: the files are the person's. */
export function AdviceModal({ row, leaks, project, onNorm, onClose }: { row: FindingRow; leaks: StatsLeaks; project: string; onNorm: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const advice = adviceOf(row.id, leaks, row)

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="add-package leaks-advice"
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
            {t.leaks[row.id].title}
          </h2>
          <p className="leaks-advice__subtitle">{t.leaks.advice.subtitle(project, advice.subtitle)}</p>
        </header>
        <div className="add-package__body">
          <section className="leaks-advice__part">
            <h3 className="leaks-advice__label">{t.leaks.advice.why}</h3>
            <p className="leaks-advice__text">{advice.why}</p>
          </section>
          <section className="leaks-advice__part">
            <h3 className="leaks-advice__label">{t.leaks.advice.do}</h3>
            <ul className="leaks-advice__list">
              {advice.do.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
          {advice.table !== undefined && advice.table.rows.length > 0 && (
            <section className="leaks-advice__part">
              <h3 className="leaks-advice__label">{t.leaks.advice.details}</h3>
              <table className="leaks-advice__table">
                <thead>
                  <tr>
                    {advice.table.head.map((cell) => (
                      <th key={cell}>{cell}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {advice.table.rows.map((cells, index) => (
                    <tr key={index}>
                      {cells.map((cell, at) => (
                        <td key={at}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          <p className="leaks-advice__own">{t.leaks.advice.ownFiles}</p>
        </div>
        <footer className="add-package__foot">
          <button type="button" className="leaks-advice__norm" onClick={onNorm}>
            {t.leaks.advice.changeNorm}
          </button>
          <span className="add-package__spacer" />
          <button type="button" className="button button--primary" onClick={onClose}>
            {t.leaks.advice.close}
          </button>
        </footer>
      </div>
    </dialog>
  )
}
