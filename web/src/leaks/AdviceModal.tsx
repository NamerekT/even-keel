import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { InstructionRow, LeakId, LeaksInventory, OnlyOn, StartBreakdown, StatsLeaks } from '../../../src/stats/leaks.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { formatRatio, formatShare, formatUsd, modelLabel } from '../stats/format.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { EffortBars } from '../ui/RunLabelTag.js'
import { approx, callText, machinesText, minutes, normText, NORM_OF, type FindingRow } from './findings.js'
import { SessionChat } from './SessionChat.js'
import { TaskCell, type ChatOf } from './TaskCell.js'
import '../tools/addPackage.css'

interface Table {
  head: string[]
  rows: ReactNode[][]
  /** Its first column is a task (`TaskCell`); `calls` — the ones after it hold calls and errors, which need the room more. */
  first?: 'task' | 'calls'
}

const TABLE_CLASS = {
  plain: 'leaks-advice__table',
  task: 'leaks-advice__table leaks-advice__table--tasks',
  calls: 'leaks-advice__table leaks-advice__table--tasks leaks-advice__table--calls',
}

interface Advice {
  subtitle: string
  why: string
  do: readonly string[]
  /** The concrete cases behind the figure: its columns, then its rows. */
  table?: Table
  /** What the machines tell besides: the start's parts, the hooks set up. */
  more?: Table & { title: string }
}

const ERROR_CHARS = 140
const COMMAND_CHARS = 80
const TOP_ITEMS = 3
const TOP_COMMANDS = 5

type Names = Readonly<Record<string, string>>

/** Draws the task of a row and what it opens. */
type TaskOf = (of: ChatOf) => ReactNode

const nowrap = (text: ReactNode) => <span className="leaks-advice__nowrap">{text}</span>

/** A file's or a hook's name with whose it is and, when not on every machine, where it is under it: a phone fits it. */
function namedCell(name: string, whose: string, machines: OnlyOn, names: Names): ReactNode {
  return (
    <>
      <code className="leaks-advice__nowrap">{name}</code>
      <span className="leaks-advice__event">{whose}</span>
      {machines !== null && (
        <span className="leaks-advice__event">{t.leaks.hooks.only(machinesText(machines, names))}</span>
      )}
    </>
  )
}

function startTable(start: StartBreakdown | null, names: Names): Advice['more'] {
  if (start === null) return undefined
  const { table, parts } = t.leaks.start
  return {
    title: `${t.leaks.start.breakdown} — ${t.leaks.start.breakdownOf(names[start.machine] ?? start.machine)}`,
    head: [table.part, table.tokens, table.items],
    rows: start.parts.map((part) => [
      parts[part.kind],
      nowrap(approx(part.tokens)),
      part.items.slice(0, TOP_ITEMS).map((item) => `${item.name} ${approx(item.tokens)}`).join(', '),
    ]),
  }
}

function hooksTable(inventory: LeaksInventory, names: Names): Table {
  const { config, levels } = t.leaks.hooks
  return {
    head: [config.event, config.matcher, config.command],
    rows: inventory.hooks.map((hook) => [
      namedCell(hook.event, levels[hook.level], hook.machines, names),
      hook.matcher === null ? t.leaks.hooks.everyTool : <code className="leaks-advice__nowrap">{hook.matcher}</code>,
      <code title={hook.command}>{hook.command.length > COMMAND_CHARS ? `${hook.command.slice(0, COMMAND_CHARS)}…` : hook.command}</code>,
    ]),
  }
}

function sectionsText(row: InstructionRow): string {
  return row.sections
    .slice(0, TOP_ITEMS)
    .map((section) => `${section.title === '' ? t.leaks.instructions.intro : section.title} ${t.leaks.kb(section.bytes)}`)
    .join(', ')
}

function adviceOf(id: LeakId, leaks: StatsLeaks | null, inventory: LeaksInventory | null, row: FindingRow, names: Names, taskOf: TaskOf): Advice {
  const norms = leaks?.norms ?? inventory!.norms
  const norm = normText(NORM_OF[id], norms[NORM_OF[id]])
  const plain = `${row.value} ${row.caption}`
  const breakdown = inventory === null ? undefined : startTable(inventory.start, names)
  switch (id) {
    case 'start': {
      if (leaks === null) return { subtitle: t.leaks.advice.normed(row.value, norm), why: t.leaks.start.whyNewest(row.value, norm), do: t.leaks.start.do, more: breakdown }
      const { median, sessions } = leaks.start
      const extra = formatTokens(Math.max(0, (median ?? 0) - leaks.norms.startTokens))
      return { subtitle: t.leaks.advice.normed(row.value, norm), why: t.leaks.start.why(row.value, extra, sessions), do: t.leaks.start.do, more: breakdown }
    }
    case 'instructions': {
      const { rows } = inventory!.instructions
      const { table } = t.leaks.instructions
      return {
        subtitle: t.leaks.advice.normed(row.value, norm),
        why: t.leaks.instructions.why(row.value, norm),
        do: t.leaks.instructions.do,
        table: {
          head: [table.file, table.size, table.sections],
          rows: rows.map((each) => [namedCell(each.name, t.leaks.instructions.kinds[each.kind], each.machines, names), nowrap(t.leaks.kb(each.bytes)), sectionsText(each)]),
        },
      }
    }
    case 'bigFiles': {
      const { count, rows, tally } = inventory!.bigFiles
      const { table } = t.leaks.bigFiles
      const lines = String(norms.fileLines)
      return {
        subtitle: plain,
        why: tally ? t.leaks.bigFiles.whyRead(count, lines) : t.leaks.bigFiles.why(count, lines),
        do: t.leaks.bigFiles.do,
        table: {
          head: tally ? [table.file, table.lines, table.reads, table.tokens] : [table.file, table.lines],
          rows: rows.map((each) => {
            const cells: ReactNode[] = [<code>{each.path}</code>, each.lines]
            return tally ? [...cells, each.reads ?? 0, nowrap(approx(each.tokens ?? 0))] : cells
          }),
        },
      }
    }
    case 'hooks':
      if (leaks === null) {
        return { subtitle: plain, why: t.leaks.hooks.whyConfigured, do: t.leaks.hooks.do, table: inventory === null ? undefined : hooksTable(inventory, names) }
      }
      return hooksAdvice(leaks, inventory, row, norm, names)
  }
  return tallyAdvice(id, leaks!, plain, norm, taskOf)
}

function hooksAdvice(leaks: StatsLeaks, inventory: LeaksInventory | null, row: FindingRow, norm: string, names: Names): Advice {
  const { tokens, rows } = leaks.hooks
  const { table } = t.leaks.hooks
  const somewhere = rows.some((each) => each.machines !== null)
  return {
    subtitle: t.leaks.advice.normed(row.value, norm),
    why: t.leaks.hooks.why(formatTokens(tokens ?? 0), rows[0]?.firings ?? 0, norm),
    do: t.leaks.hooks.do,
    table: {
      head: somewhere ? [table.text, table.firings, table.tokens, table.machine] : [table.text, table.firings, table.tokens],
      rows: rows.map((each) => {
        const cells: ReactNode[] = [
          <>
            <code className="leaks-advice__event">{each.event}</code>
            <span title={each.text}>{each.text.length > ERROR_CHARS ? `${each.text.slice(0, ERROR_CHARS)}…` : each.text}</span>
          </>,
          nowrap(each.firings),
          nowrap(approx(each.tokens)),
        ]
        return somewhere ? [...cells, each.machines === null ? '' : nowrap(machinesText(each.machines, names))] : cells
      }),
    },
    more: inventory === null || inventory.hooks.length === 0 ? undefined : { title: t.leaks.hooks.configuredTable, ...hooksTable(inventory, names) },
  }
}

/** More work than estimated and more waiting for commands are two causes, each with its own advice; the tasks that only waited end the table. */
function overEstimateAdvice(leaks: StatsLeaks, plain: string, taskOf: TaskOf): Advice {
  const { count, closed, rows, waited } = leaks.overEstimate
  const { table, commands, norm, why, whyWaited, doOffered, doWaited, do: doWork } = t.leaks.overEstimate
  const offered = rows.filter((each) => each.splitOffered).map((each) => each.task)
  const shown = [...rows, ...waited.rows]
  const longest = shown
    .flatMap(({ task, commands: own }) => own.map((each) => ({ task, ...each })))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, TOP_COMMANDS)
  const waits = longest.length > 0 && (waited.count > 0 || rows.some((each) => each.waitMin > each.workMin))
  return {
    subtitle: plain,
    why: [...(count > 0 ? [why(count, closed, norm(leaks.norms.overEstimate))] : []), ...(waited.count > 0 ? [whyWaited(waited.count, closed, minutes(waited.minutes))] : [])].join(' '),
    do: [...(count > 0 ? doWork : []), ...(offered.length > 0 ? [doOffered(offered.join(', '))] : []), ...(waits ? doWaited : [])],
    table: {
      first: 'task',
      head: [table.task, table.estimate, table.worked, table.waited, table.ratio],
      rows: shown.map((each) => [
        taskOf({ task: each.task, title: each.title }),
        nowrap(minutes(each.estimateMin)),
        nowrap(minutes(each.workMin)),
        nowrap(each.waitMin === 0 ? '—' : minutes(each.waitMin)),
        formatRatio(each.ratio),
      ]),
    },
    more: {
      title: commands.title,
      head: [commands.command, commands.task, commands.times, commands.took],
      rows: longest.map((each) => [
        <code title={each.command}>{each.command.length > COMMAND_CHARS ? `${each.command.slice(0, COMMAND_CHARS)}…` : each.command}</code>,
        nowrap(each.task),
        each.times,
        nowrap(minutes(each.minutes)),
      ]),
    },
  }
}

/** The findings only Tally tells. */
function tallyAdvice(id: LeakId, leaks: StatsLeaks, plain: string, norm: string, taskOf: TaskOf): Advice {
  switch (id) {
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
        table: { first: 'task', head: [table.task, table.tokens], rows: rows.map(({ task, title, sessionId, tokens }) => [taskOf({ task, title, sessionId }), formatTokens(tokens)]) },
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
          first: 'calls',
          head: [table.task, table.call, table.error, table.times],
          rows: rows.map((each) => [
            taskOf({ task: each.task, title: each.title, sessionId: each.sessionId }),
            <code>{callText(each.brief)}</code>,
            <span title={each.error}>{each.error.length > ERROR_CHARS ? `${each.error.slice(0, ERROR_CHARS)}…` : each.error}</span>,
            each.times,
          ]),
        },
      }
    }
    case 'overEstimate':
      return overEstimateAdvice(leaks, plain, taskOf)
    case 'bigModel': {
      const { cost, limit, rows } = leaks.bigModel
      const { table } = t.leaks.bigModel
      const why = t.leaks.bigModel.why(norm, formatUsd(cost))
      return {
        subtitle: plain,
        why: limit === null ? why : `${why} ${t.leaks.bigModel.whyLimit(formatShare(limit))}`,
        do: t.leaks.bigModel.do,
        table: {
          first: 'task',
          head: [table.task, table.estimate, table.run, table.cost],
          rows: rows.map((each) => [
            taskOf({ task: each.task, title: each.title }),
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
    case 'heavy': {
      const { count, calls, tokens, rows } = leaks.heavy
      const { table } = t.leaks.heavy
      return {
        subtitle: plain,
        why: t.leaks.heavy.why(count, calls, formatTokens(tokens), norm),
        do: t.leaks.heavy.do,
        table: {
          head: [table.call, table.calls, table.avg, table.max],
          rows: rows.map((each) => [<code title={each.what}>{callText(each.what)}</code>, each.calls, approx(each.avgTokens), approx(each.maxTokens)]),
        },
      }
    }
    default:
      throw new Error(`no advice for ${id}`)
  }
}

function AdviceTable({ table, label }: { table: Table; label: string }) {
  return (
    <section className="leaks-advice__part">
      <h3 className="leaks-advice__label">{label}</h3>
      <table className={TABLE_CLASS[table.first ?? 'plain']}>
        <thead>
          <tr>
            {table.head.map((cell) => (
              <th key={cell}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((cells, index) => (
            <tr key={index}>
              {cells.map((cell, at) => (
                <td key={at}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/**
 * "How to fix" of a finding Even Keel can only advise on: the files are the person's. `leaks` — Tally's findings,
 * `null` while it is off; `inventory` — what the machines tell; `names` — the machines' names by id; `project` — its
 * label. A chat opened from a row stands beside the dialog, not in it: closing the chat never reaches the dialog.
 */
export function AdviceModal({
  row,
  leaks,
  inventory,
  project,
  projectId,
  names,
  onNorm,
  onClose,
}: {
  row: FindingRow
  leaks: StatsLeaks | null
  inventory: LeaksInventory | null
  project: string
  projectId: string
  names: Names
  onNorm: () => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const [chat, setChat] = useState<ChatOf | null>(null)
  const advice = adviceOf(row.id, leaks, inventory, row, names, (of) => <TaskCell of={of} project={projectId} onChat={setChat} />)

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  return (
    <>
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
            {advice.table !== undefined && advice.table.rows.length > 0 && <AdviceTable table={advice.table} label={t.leaks.advice.details} />}
            {advice.more !== undefined && advice.more.rows.length > 0 && <AdviceTable table={advice.more} label={advice.more.title} />}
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
      {chat !== null && <SessionChat of={chat} onClose={() => setChat(null)} />}
    </>
  )
}
