import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { t } from '../i18n/index.js'
import { Tipped } from '../ui/Tipped.js'
import { CheckIcon, CopyIcon } from '../ui/icons.js'
import { canCopy, useCopied } from '../ui/useCopied.js'
import { CallBody, CallSources, COPIED_MS, shownPath } from './CallBody.js'
import { scopeText } from './callView.js'
import { Thumbs, ThumbStack } from './Thumbs.js'
import { filePathOf, isPictureRead, summarize, toolKind, type Call, type EditTotal } from './toolGroups.js'
import type { TranscriptMedia } from './transcriptMedia.js'
import { isSlow, usualOf, usualText, useUsual } from './usualTimes.js'
import { formatTook } from '../format.js'
import { isCheckCall, useChecks } from './checkRuns.js'
import { PageCallText, PageCards } from './PageCards.js'
import { CommandStopContext, StopCommandButton, useStopsInRow } from './CommandStop.js'

interface Props {
  calls: Call[]
  media: TranscriptMedia
  onOpen: (place: number) => void
}

/**
 * The calls between two texts: one line that opens into the calls, or the call itself when it is alone. The group keeps
 * which calls are open, so a lone call opened before a second one joins stays open, and so does the group around it.
 * One call and several are one tree (BTN-2127): the open call is never mounted again, only the group's line and the new
 * row come in. A closed lone call leaves its fold instead (`seat`), so the closed group does not play a closing.
 * A command that runs in the background stands under the folded line too, for the stop in its row (BTN-2129). The row
 * stays while the turn waits for that command and the stop is in the turn line, so the feed does not move (BTN-2143).
 */
export function ToolGroup({ calls, media, onOpen }: Props) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const id = useId()
  const lone = calls.length === 1
  const [wasLone, setWasLone] = useState(lone)
  const [seat, setSeat] = useState(0)
  if (wasLone !== lone) {
    setWasLone(lone)
    if (!open) setSeat(seat + 1)
  }
  const keyOf = (call: Call, index: number) => call.line.tool ?? String(index)
  const focus = useContext(CallFocus)
  const stops = useContext(CommandStopContext)
  // A jump to one of its calls from the checks (BTN-1304) opens the group and the call's command.
  useLayoutEffect(() => {
    if (focus === null || !calls.some((call) => call.line.tool === focus.tool)) return
    setOpen(true)
    setOpened((now) => (now.has(focus.tool) ? now : new Set([...now, focus.tool])))
  }, [focus])
  const row = (call: Call, index: number) => {
    const key = keyOf(call, index)
    const toggle = () => {
      const next = new Set(opened)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      setOpened(next)
      if (lone) setOpen(next.has(key))
    }
    return <CallRow call={call} media={media} onOpen={onOpen} open={opened.has(key)} onToggle={toggle} />
  }
  const root = useRef<HTMLDivElement>(null)
  // An open call's line stands right under the group's, however many lines that one wraps to.
  useLayoutEffect(() => {
    const head = root.current?.querySelector<HTMLElement>(':scope > .tools__fold > .tools__head')
    if (lone || !open || !head) return
    const measure = () => root.current?.style.setProperty('--group-line', `${head.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(head)
    return () => {
      observer.disconnect()
      root.current?.style.removeProperty('--group-line')
    }
  }, [lone, open])
  const summary = summarize(calls)
  const rows = (shown: (call: Call) => boolean) => (
    <ul className="tools__calls">
      {calls.map((call, index) => shown(call) && <li key={keyOf(call, index)}>{row(call, index)}</li>)}
    </ul>
  )
  const inBackground = (call: Call) => stops.calls.get(call.line.tool ?? '')?.background !== undefined
  return (
    <div ref={root} className={`tools${lone ? ' tools--lone' : ''}`}>
      {/* The sticky line holds only within this box, so it never rides over what stands under the group (BTN-2751). */}
      <div className="tools__fold">
        {!lone && (
          <div className="tools__head">
            <FoldToggle className="tools__toggle" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
              <span className="tools__text">{t.session.chat.tools.summary(summary.counts)}</span>
              {summary.size !== null && <EditSize {...summary.size} />}
              {summary.failed > 0 && <span className="tools__failed">{t.session.chat.tools.failed(summary.failed)}</span>}
            </FoldToggle>
            {!open && <ThumbStack places={[...new Set(calls.flatMap((call) => media.byTool.get(call.line.tool ?? '') ?? []))]} items={media.items} onOpen={onOpen} />}
          </div>
        )}
        <FoldBody key={seat} id={id} open={lone || open}>
          {rows(() => true)}
        </FoldBody>
      </div>
      {!lone && !open && calls.some(inBackground) && rows(inBackground)}
      <PageCards calls={calls} />
    </div>
  )
}

/** The call to jump to: its tool id, and a count that grows with each jump, so a second press on one call still goes. */
export const CallFocus = createContext<{ tool: string; seq: number } | null>(null)

interface CallProps {
  call: Call
  media: TranscriptMedia
  onOpen: (place: number) => void
  open: boolean
  onToggle: () => void
}

/**
 * A call: its verb and subject; its arguments and output open under it (`CallBody`), framed together with its line, the
 * line staying at the feed's top while its body scrolls under it.
 */
function CallRow({ call, media, onOpen, open, onToggle }: CallProps) {
  const id = useId()
  const { line, failure, interrupted, expired, stopped } = call
  const stoppable = useStopsInRow(line.tool)
  const usual = useUsual()
  const checks = useChecks()
  // A picture's read has nothing to show under it but its error: the picture is its thumbnail (BTN-2081).
  const more = failure !== null || (!isPictureRead(line) && (line.tool !== undefined || line.detail !== undefined))
  const path = filePathOf(line)
  const mark = expired ? t.session.chat.tools.expired : interrupted ? t.session.chat.tools.interrupted : t.session.chat.tools.failure
  const head: ReactNode = (
    <>
      <CallText line={line} />
      {(line.added !== undefined || line.removed !== undefined) && <EditSize added={line.added ?? 0} removed={line.removed ?? 0} />}
      {line.edit !== undefined && line.edit.added + line.edit.removed > 0 && <EditSize added={line.edit.added} removed={line.edit.removed} />}
      {stopped ? <span>{t.session.chat.tools.stopped}</span> : failure !== null && <span className="tools__failed">{mark}</span>}
      {line.took !== undefined && isCheckCall(checks, line) && <Took ms={line.took} usual={usualOf(usual, line)} />}
    </>
  )
  return (
    <div className={`tools tools--call${open ? ' tools--open' : ''}`} data-call={line.tool}>
      <div className="tools__head row-action-host">
        {/* What may wrap stands apart from the buttons, which stay on the first row. */}
        <div className="tools__main">
          {more ? (
            <FoldToggle className="tools__toggle" aria-controls={id} aria-expanded={open} onClick={onToggle}>
              {head}
            </FoldToggle>
          ) : (
            <span className="tools__toggle tools__toggle--plain">{head}</span>
          )}
          <Thumbs places={media.byTool.get(line.tool ?? '') ?? []} items={media.items} onOpen={onOpen} />
        </div>
        {path !== null && <CopyPath path={path} />}
        {stoppable && <StopCommandButton line={line} />}
      </div>
      <FoldBody id={id} open={open}>
        {() => <CallBody call={call} />}
      </FoldBody>
    </div>
  )
}

/**
 * "Read web/src/pages/chats.css lines 530–546": the verb muted, a file by its path from the working folder (whole when
 * outside it), its folder muted; a search names its pattern, where it looked and what it found.
 */
function CallText({ line }: { line: FeedLine }) {
  const words = t.session.chat.tools
  const workdir = useContext(CallSources)?.workdir ?? null
  const kind = toolKind(line.name)
  if (line.page !== undefined) return <PageCallText page={line.page} />
  if (kind === 'run') {
    return (
      <span className="tools__text">
        {line.subject ?? words.ran}
        {line.edit !== undefined && <ChangedFiles edit={line.edit} workdir={workdir} />}
      </span>
    )
  }
  const verb = kind === 'read' ? words.read : kind === 'search' ? words.search : kind !== 'edit' ? null : line.name === 'Write' ? words.write : words.edit
  if (verb === null || line.subject === undefined) return <span className="tools__text">{line.text}</span>
  if (kind === 'search') {
    const scope = line.scope === undefined ? null : scopeText(line.scope, workdir)
    return (
      <span className="tools__text">
        {verb} <span className="tools__subject">{line.subject}</span>
        {scope !== null && <> {words.within} <span className="tools__subject">{scope}</span></>}
        {line.hits !== undefined && `, ${words.hits(line.hits.files, line.hits.matches)}`}
      </span>
    )
  }
  return (
    <span className="tools__text tools__text--file">
      <span className="tools__verb">{verb}</span>
      {shownPath(line.subject, workdir)}
      {line.range !== undefined && <span className="tools__range">{words.lines(line.range.from, line.range.to)}</span>}
    </span>
  )
}

const SHOWN_CHANGED = 2

/** The files a command changed, after its description: the first ones by path, the rest counted. */
function ChangedFiles({ edit, workdir }: { edit: NonNullable<FeedLine['edit']>; workdir: string | null }) {
  const shown = edit.files.slice(0, SHOWN_CHANGED)
  const rest = edit.files.length - shown.length + edit.more
  return (
    <span className="tools__changed">
      {shown.map((file) => <span key={file} className="tools__changed-file">{shownPath(file, workdir)}</span>)}
      {rest > 0 && <span className="tools__range">{t.session.chat.tools.moreFiles(rest, shown.length === 0)}</span>}
    </span>
  )
}

/**
 * "Copy path" at the right of a file call's line: the whole path as the agent named it, the check for 2 s as the output's
 * copy. Shown while the line is hovered or focused, always on a touch screen; none without the clipboard.
 */
function CopyPath({ path }: { path: string }) {
  const { copied, press } = useCopied(COPIED_MS)
  if (!canCopy()) return null
  const label = copied ? t.session.chat.tools.pathCopied : t.session.chat.tools.copyPath
  return (
    <Tipped tip={label} className={`tools__copy${copied ? ' tools__copy--copied' : ''}`}>
      <button type="button" className="row-action" aria-label={label} onClick={() => press(path)}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
    </Tipped>
  )
}

/**
 * How long a check call ran, "1:35"; nothing under a second. Over twice the command's usual time it is yellow, the usual
 * one in its tip.
 */
function Took({ ms, usual }: { ms: number; usual?: number }) {
  const text = formatTook(ms)
  if (text === null) return null
  if (!isSlow(ms, usual)) return <span className="tools__took">{text}</span>
  return (
    <Tipped inline align="start" className="tools__took tools__took--long" tip={t.session.chat.tools.usual(usualText(usual!, ms))}>
      {text}
    </Tipped>
  )
}

/** The lines an edit adds and removes: `+21 −3`. */
export function EditSize({ added, removed }: EditTotal) {
  return (
    <span className="edit-size" aria-label={t.session.chat.tools.size(added, removed)}>
      <span className="edit-size__added">+{added}</span>
      <span className="edit-size__removed">−{removed}</span>
    </span>
  )
}
