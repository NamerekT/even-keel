import { useId, useState } from 'react'
import type { CheckOutcome } from '../../../src/sessions/checks.js'
import { formatAgoLong, formatClock, formatLineTime, formatTook } from '../format.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { NextIcon } from '../ui/icons.js'
import { TipFacts } from '../ui/TipFacts.js'
import { Tipped } from '../ui/Tipped.js'
import type { CheckBlock, CheckRun } from './checkRuns.js'
import type { UsualTimes } from './usualTimes.js'
import './chatChecks.css'

const LAMP: Record<CheckOutcome, string> = { passed: 'lamp lamp--done', failed: 'lamp lamp--error', running: 'lamp lamp--working', stopped: 'lamp', unknown: 'lamp' }

/** How long a run went: its own time once over, the time since its start while it runs; `null` — its end never came. */
function lengthOf(run: CheckRun, now: Date): number | null {
  return run.took ?? (run.outcome === 'running' ? Math.max(0, now.getTime() - Date.parse(run.at)) : null)
}

/** A short length the way the feed writes it, "0 с" under a second too. */
function lengthText(ms: number): string {
  return formatTook(ms) ?? `0 ${t.units.second}`
}

/** A call with more runs of one kind names these and counts the rest, so a tip never outgrows the screen. */
const RUNS_SHOWN = 4

/** What a call ran, a run a line, a long one cut with an ellipsis: the whole command is in the feed (BTN-2506). */
function RunLines({ run, className }: { run: CheckRun; className: string }) {
  const rest = run.shown.length - RUNS_SHOWN
  return (
    <code className={className}>
      {run.shown.slice(0, RUNS_SHOWN).map((text) => (
        <span key={text} className="chat-check__run">
          {text}
        </span>
      ))}
      {rest > 0 && <span className="chat-check__run-rest">{t.session.chat.checks.moreRuns(rest)}</span>}
    </code>
  )
}

interface ListProps {
  blocks: CheckBlock[]
  usual: UsualTimes
  /** Scrolls the feed to a call. */
  onCall: (tool: string) => void
}

/**
 * The checks the session ran (BTN-1304): a block a kind, the failed one first with its output open; without any, a
 * line of what will show here.
 */
export function ChecksList({ blocks, usual, onCall }: ListProps) {
  const running = blocks.some((block) => block.last.outcome === 'running')
  const now = useNow(running ? 1000 : 30_000)
  if (blocks.length === 0) return <p className="placeholder chat-checks__empty">{t.session.chat.checks.empty}</p>
  return (
    <div className="chat-checks">
      {blocks.map((block) => (
        <CheckCard key={block.kind} block={block} usual={usual} now={now} onCall={onCall} />
      ))}
    </div>
  )
}

function CheckCard({ block, usual, now, onCall }: { block: CheckBlock; usual: UsualTimes; now: Date; onCall: (tool: string) => void }) {
  const text = t.session.chat.checks
  const { last } = block
  const [open, setOpen] = useState(last.outcome === 'failed')
  const outputId = useId()
  const running = last.outcome === 'running'
  const before = running ? block.runs.at(-2) : undefined
  const length = lengthOf(last, now)
  const when = running ? text.since(formatLineTime(last.at)) : formatAgoLong(new Date(Date.parse(last.at) + (length ?? 0)).toISOString(), now)
  const output = last.tail !== undefined && last.tail !== ''
  // On the output's line, centred on it; a run with no output keeps it on the runs' line, not on a line of its own.
  const toCall = (
    <Tipped inline align="end" tip={text.toCallTip} className="chat-check__to-call">
      <button type="button" className="button button--small" onClick={() => onCall(last.tool)}>
        {text.toCall}
      </button>
    </Tipped>
  )
  return (
    <section className={`chat-check chat-check--${last.outcome}`} aria-label={text.kinds[block.kind]}>
      <header className="chat-check__head">
        <span className={LAMP[last.outcome]} aria-hidden="true" />
        <span className="chat-check__kind">{text.kinds[block.kind]}</span>
        <span className="chat-check__outcome">{text.outcome[last.outcome]}</span>
        <span className="chat-check__when">{when}</span>
      </header>
      <RunLines run={last} className="chat-check__command" />
      {length !== null && <Meter run={last} length={length} usual={usual[last.command]} />}
      {before !== undefined && (
        <p className="chat-check__before">{text.previous(formatLineTime(before.at), text.outcome[before.outcome], before.took === undefined ? null : formatClock(before.took))}</p>
      )}
      {output && (
        <div className="chat-check__output-wrap">
          <div className="chat-check__row">
            <FoldToggle className="chat-check__output-toggle" aria-controls={outputId} aria-expanded={open} onClick={() => setOpen(!open)}>
              {text.output}
            </FoldToggle>
            {toCall}
          </div>
          <FoldBody id={outputId} open={open}>
            <pre className="chat-check__output">{last.tail}</pre>
          </FoldBody>
        </div>
      )}
      <div className="chat-check__row">
        <div className="chat-check__runs">
          <span className="chat-check__runs-label">{text.runs}</span>
          {block.runs.map((run) => (
            <RunDot key={run.tool} run={run} usual={usual[run.command]} now={now} onCall={onCall} />
          ))}
        </div>
        {!output && toCall}
      </div>
    </section>
  )
}

/** The run's time against its usual one: a bar to the longer of the two with a mark at the usual, yellow past it, as CI's. */
function Meter({ run, length, usual }: { run: CheckRun; length: number; usual: number | undefined }) {
  const text = t.session.chat.checks
  if (usual === undefined) return <span className="chat-check__time">{run.outcome === 'running' ? formatClock(length) : lengthText(length)}</span>
  const usualMs = usual * 1000
  const slow = run.outcome !== 'failed' && length > usualMs
  const scale = Math.max(length, usualMs, 1)
  const shown = run.outcome === 'running' ? formatClock(length) : lengthText(length)
  const usualShown = run.outcome === 'running' || length >= 60_000 ? formatClock(usualMs) : lengthText(usualMs)
  return (
    <div className={`chat-check__meter${slow ? ' chat-check__meter--slow' : ''}`}>
      <span className="chat-check__track" role="meter" aria-label={text.usual(shown, usualShown)} aria-valuemin={0} aria-valuemax={usualMs} aria-valuenow={Math.min(length, usualMs)}>
        <span className="chat-check__fill" style={{ width: `${(length / scale) * 100}%` }} />
        <span className="chat-check__mark" style={{ left: `${(usualMs / scale) * 100}%` }} />
      </span>
      <span className="chat-check__time">{text.usual(shown, usualShown)}</span>
    </div>
  )
}

function RunDot({ run, usual, now, onCall }: { run: CheckRun; usual: number | undefined; now: Date; onCall: (tool: string) => void }) {
  const text = t.session.chat.checks
  const length = lengthOf(run, now)
  const took = length === null ? null : run.outcome === 'running' ? formatClock(length) : lengthText(length)
  const tip = (
    <TipFacts
      head={<RunLines run={run} className="chat-check__tip-command" />}
      rows={[
        [text.when, formatLineTime(run.at)],
        length === null || took === null ? null : [text.took, usual === undefined ? took : text.tookUsual(took, length >= 60_000 ? formatClock(usual * 1000) : lengthText(usual * 1000))],
        [text.result, text.outcome[run.outcome]],
      ]}
      notes={[text.runTip]}
    />
  )
  return (
    <Tipped inline align="start" tip={tip} className="chat-check__dot-tip">
      <button type="button" className={`chat-check__dot chat-check__dot--${run.outcome}`} aria-label={`${run.shown.join(', ')}, ${formatLineTime(run.at)}, ${text.outcome[run.outcome]}`} onClick={() => onCall(run.tool)} />
    </Tipped>
  )
}

/** How long the chip's run went, ticking while it runs; `null` — nobody knows. */
function useRunLength(run: CheckRun): string | null {
  const now = useNow(run.outcome === 'running' ? 1000 : 60_000)
  const length = lengthOf(run, now)
  if (length === null) return null
  return run.outcome === 'running' ? formatClock(length) : lengthText(length)
}

/** The last check under the field (BTN-1304): its lamp, kind and time; a press opens the panel on the checks. */
export function CheckChip({ run, onOpen }: { run: CheckRun; onOpen: () => void }) {
  const text = t.session.chat.checks
  const length = useRunLength(run)
  const label = text.chip(text.kinds[run.kind], text.outcome[run.outcome])
  return (
    <Tipped inline align="start" tip={label} className="chat-check-chip__tip">
      <button type="button" className={`chat-check-chip chat-check-chip--${run.outcome}`} aria-label={label} onClick={onOpen}>
        <span className={LAMP[run.outcome]} aria-hidden="true" />
        <span className="chat-check-chip__kind">{text.kinds[run.kind]}</span>
        {length !== null && <span className="chat-check-chip__time">{length}</span>}
      </button>
    </Tipped>
  )
}

/**
 * The last check in a phone's usage sheet, which stands in for the line under the field: its lamp, kind, outcome and
 * time across the sheet; a press opens the checks' screen.
 */
export function CheckSheetRow({ run, onOpen }: { run: CheckRun; onOpen: () => void }) {
  const text = t.session.chat.checks
  const length = useRunLength(run)
  return (
    <button type="button" className={`chat-check-row chat-check-row--${run.outcome}`} aria-label={text.chip(text.kinds[run.kind], text.outcome[run.outcome])} onClick={onOpen}>
      <span className={LAMP[run.outcome]} aria-hidden="true" />
      <span className="chat-check-row__kind">{text.kinds[run.kind]}</span>
      <span className="chat-check-row__outcome">{text.outcome[run.outcome]}</span>
      {length !== null && <span className="chat-check-row__time">{length}</span>}
      <NextIcon />
    </button>
  )
}
