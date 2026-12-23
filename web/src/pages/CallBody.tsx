import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CallIo, CallIoQuery } from '../../../src/sessions/callIo.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import { CodeBlock } from '../ui/CodeBlock.js'
import { FoldBody } from '../ui/Fold.js'
import { useLateContent } from '../ui/unfold.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { diffOf, grepGroups, marked, numberedLines, pathParts, type Hunk, type NumberedLine } from './callView.js'
import { toolKind, type Call } from './toolGroups.js'
import './callBody.css'

/** Where an opened call reads its arguments and output, and the session's working folder its paths are named from. */
export interface CallSource {
  load: (tool: string, query: CallIoQuery) => Promise<CallIo | null>
  workdir: string | null
  /** The session still runs: a call without an end may yet get its output. */
  live: boolean
}

export const CallSources = createContext<CallSource | null>(null)

/** A copy button's check stays up this long under a call's output and in a file call's line, as `CommandBlock`'s. */
export const COPIED_MS = 2_000

/** A parameter value over this many lines or characters stands under its key, its first lines shown. */
const LONG_LINES = 5
const LONG_CHARS = 320

/**
 * What an opened call shows under its line (BTN-2079): its arguments and output, read on the first opening, drawn by
 * the kind of tool — a read's numbered lines, a search's hits by file, an edit's diff, a command and its output, or the
 * parameters and the result of any other call.
 */
export function CallBody({ call }: { call: Call }) {
  const { line, failure } = call
  const source = useContext(CallSources)
  const [io, setIo] = useState<CallIo | null | undefined>(undefined)
  // The shown answer was read after the call or its session ended: until then its output may still come (BTN-2127).
  const [final, setFinal] = useState(false)
  const [failed, setFailed] = useState(false)
  const [all, setAll] = useState(false)
  /** The shown answer is the one to "Show all". */
  const [whole, setWhole] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const done = line.took !== undefined || failure !== null
  useEffect(() => {
    if (source === null || line.tool === undefined) {
      setIo(null)
      setFinal(true)
      return
    }
    let alive = true
    setFailed(false)
    source.load(line.tool, { subject: line.subject, ...(all ? { all: true } : {}) }).then(
      (found) => {
        if (!alive) return
        setIo(found)
        setWhole(all)
        setFinal(done || !source.live)
      },
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
    }
  }, [source, line.tool, line.subject, all, done, attempt])

  // A new state of the body (the output after the skeleton, an error, a re-read) glides to its height (BTN-2101); the
  // fold's own opening and closing stay with the fold.
  const frame = useRef<HTMLDivElement>(null)
  const stage = useMemo(() => ({}), [failed, io, final, failure])
  useHeightGlide(frame, stage)
  // The answer to an opening, "Show all" or a retry; a running command's later output moves nothing (BTN-2322).
  useLateContent(!failed && (io === undefined || (all && !whole)))

  const command = commandOf(line, io)
  return (
    <div className="call-io" ref={frame}>
      {failed ? (
        <p className="call-io__state">
          {t.session.chat.tools.io.failed}{' '}
          <button type="button" className="link-button" data-unfolds onClick={() => setAttempt(attempt + 1)}>{t.session.chat.tools.io.retry}</button>
        </p>
      ) : (
        <IoParts line={line} io={io} command={command} onAll={() => setAll(true)} quiet={failure !== null} running={!final} />
      )}
      {failure !== null && <pre className={`tools__detail${call.stopped ? '' : ' tools__detail--failed'}`}>{failure}</pre>}
    </div>
  )
}

interface PartsProps {
  line: FeedLine
  /** `undefined` — still reading. */
  io: CallIo | null | undefined
  command: string | null
  onAll: () => void
  /** The call shows its error: no note that nothing is recorded. */
  quiet: boolean
  /** The call had not ended when it was read: its output is still to come. */
  running: boolean
}

function IoParts({ line, io, command, onAll, quiet, running }: PartsProps) {
  const words = t.session.chat.tools.io
  const kind = toolKind(line.name)
  const output = io?.output
  const cut = io?.outputSize !== undefined
  if (kind === 'run')
    return (
      <>
        {command !== null && <Part label={words.command}><Out text={command} /></Part>}
        {output !== undefined ? (
          <Part label={words.output} count={output === '' ? undefined : words.lineCount(lineCount(output))} cut={cut} onAll={onAll}>
            <Out text={output} end />
          </Part>
        ) : (io === undefined || running) && (
          <Part label={words.output}>{io === undefined ? <Skeleton /> : <Waiting />}</Part>
        )}
      </>
    )
  if (io === undefined) return <Skeleton />
  if (io === null || (io.input === undefined && output === undefined)) return running ? <Waiting /> : quiet ? null : <p className="call-io__state">{words.none}</p>
  if (kind === 'read' && output !== undefined)
    return <Part cut={cut} onAll={onAll}><Numbered lines={numberedLines(output, line.range?.from ?? 1)} /></Part>
  if (kind === 'edit') {
    const hunks = diffOf(io.input)
    if (hunks !== null) return <Part><Diff hunks={hunks} /></Part>
  }
  if (line.name === 'Grep' && output !== undefined) {
    const groups = grepGroups(output)
    const pattern = typeof io.input?.pattern === 'string' ? io.input.pattern : (line.subject ?? '')
    if (groups !== null) return <Part cut={cut} onAll={onAll}><Hits groups={groups} pattern={pattern} ignoreCase={io.input?.['-i'] === true} /></Part>
  }
  const params = kind === 'other' || kind === 'search' ? Object.entries(io.input ?? {}) : []
  return (
    <>
      {params.length > 0 && <Part label={words.params}><Params entries={params} /></Part>}
      {(output !== undefined || running) && (
        <Part label={kind === 'other' ? words.result : undefined} cut={cut} onAll={onAll}>
          {output !== undefined ? <Out text={output} /> : <Waiting />}
        </Part>
      )}
    </>
  )
}

/** A labelled part of the body; a cut output ends with "Show all". */
function Part({ label, count, cut = false, onAll, children }: { label?: string; count?: string; cut?: boolean; onAll?: () => void; children: ReactNode }) {
  return (
    <section className="call-io__part">
      {label !== undefined && (
        <span className="call-io__label">
          {label}
          {count !== undefined && <span className="call-io__count">{count}</span>}
        </span>
      )}
      {children}
      {cut && onAll !== undefined && (
        <button type="button" className="link-button call-io__all" data-unfolds onClick={onAll}>{t.session.chat.tools.io.showAll}</button>
      )}
    </section>
  )
}

/** A block of plain monospace text with its copy button; `end` — scrolled to its last line, as a log is read. */
function Out({ text, end = false, copy, children }: { text: string; end?: boolean; copy?: string; children?: ReactNode }) {
  const box = useRef<HTMLPreElement>(null)
  useLayoutEffect(() => {
    if (end && box.current !== null) box.current.scrollTop = box.current.scrollHeight
  }, [end, text])
  return (
    <CodeBlock className="call-io__box" textRef={box} copy={copy ?? text} copiedMs={COPIED_MS}>
      {children ?? text}
    </CodeBlock>
  )
}

function Numbered({ lines }: { lines: NumberedLine[] }) {
  return (
    <Out text={lines.map((line) => line.text).join('\n')}>
      {lines.map((line, index) => (
        <span key={index} className="call-io__row">
          <span className="call-io__num">{line.number}</span>
          <span className="call-io__code">{line.text}</span>
        </span>
      ))}
    </Out>
  )
}

function Hits({ groups, pattern, ignoreCase }: { groups: ReturnType<typeof grepGroups> & object; pattern: string; ignoreCase: boolean }) {
  const workdir = useContext(CallSources)?.workdir ?? null
  const text = groups.flatMap((group) => [group.file, ...group.hits.map((hit) => `${hit.number}: ${hit.text}`)]).join('\n')
  return (
    <Out text={text}>
      {groups.map((group, index) => (
        <span key={index} className="call-io__group">
          <span className="call-io__file">{shownPath(group.file, workdir)}</span>
          {group.hits.map((hit, place) => (
            <span key={place} className="call-io__row">
              <span className="call-io__num">{hit.number}</span>
              <span className="call-io__code">
                {marked(hit.text, pattern, ignoreCase).map((piece, at) => (piece.hit ? <mark key={at} className="call-io__hit">{piece.text}</mark> : piece.text))}
              </span>
            </span>
          ))}
        </span>
      ))}
    </Out>
  )
}

function Diff({ hunks }: { hunks: Hunk[] }) {
  const text = hunks.flatMap((hunk) => hunk.lines.filter((line) => line.kind !== '-').map((line) => line.text)).join('\n')
  return (
    <Out text={text}>
      {hunks.map((hunk, index) => (
        <span key={index} className="call-io__hunk">
          {(hunk.head !== undefined || index > 0) && <span className="call-io__hunk-head">{hunk.head ?? '⋯'}</span>}
          {hunk.lines.map((line, place) => (
            <span key={place} className={`call-io__row call-io__diff call-io__diff--${line.kind === '+' ? 'add' : line.kind === '-' ? 'remove' : 'same'}`}>
              <span className="call-io__num" aria-hidden>{line.kind}</span>
              <span className="call-io__code">{line.text}</span>
            </span>
          ))}
        </span>
      ))}
    </Out>
  )
}

/** "Parameters": each key in mono and its value in plain text, a list as tags, a long value under its key. */
function Params({ entries }: { entries: [string, unknown][] }) {
  return (
    <dl className="call-io__params">
      {entries.map(([key, value]) => {
        const text = typeof value === 'string' ? value : null
        const long = text !== null && (text.length > LONG_CHARS || text.split('\n').length > LONG_LINES)
        return (
          <div key={key} className={`call-io__param${long ? ' call-io__param--long' : ''}`}>
            <dt className="call-io__key">{key}</dt>
            <dd className="call-io__value">{long ? <LongValue text={text!} /> : <Value value={value} />}</dd>
          </div>
        )
      })}
    </dl>
  )
}

function Value({ value }: { value: unknown }) {
  if (typeof value === 'string') return <>{value}</>
  if (Array.isArray(value) && value.every((each) => typeof each !== 'object' || each === null))
    return (
      <span className="call-io__tags">
        {value.map((each, index) => <span key={index} className="tag">{String(each)}</span>)}
      </span>
    )
  if (value !== null && typeof value === 'object') return <pre className="call-io__json">{JSON.stringify(value, null, 2)}</pre>
  return <>{String(value)}</>
}

/** A long value: its first lines fading out, "Show in full" opening it in place with the fold's own motion. */
function LongValue({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <>
      <FoldBody id={id} open={open} preview className={`call-io__long${open ? ' call-io__long--open' : ''}`}>
        <span className="call-io__long-text">{text}</span>
      </FoldBody>
      <button type="button" className="link-button call-io__all" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t.session.chat.tools.io.fold : t.session.chat.tools.io.full}
      </button>
    </>
  )
}

/**
 * A shimmering bar in a box exactly one line of output high (BTN-2081), while the output is read: a one-line output or
 * `Waiting` takes its place without moving the feed.
 */
function Skeleton() {
  return (
    <div className="call-io__skeleton" role="status" aria-label={t.session.chat.tools.io.reading}>
      <span className="call-io__bar" />
    </div>
  )
}

/** A call that still runs has no output yet (BTN-2127): the same box, with calm words instead of the bar. */
const Waiting = () => <p className="call-io__waiting">{t.session.chat.tools.io.waiting}</p>

/** A file's path: its folder muted, its name plain; from the working folder when inside it. */
export function shownPath(path: string, workdir: string | null) {
  const { folder, name } = pathParts(path, workdir)
  return (
    <span className="call-path">
      {folder !== '' && <span className="call-path__folder">{folder}</span>}
      <span className="call-path__name">{name}</span>
    </span>
  )
}

function commandOf(line: FeedLine, io: CallIo | null | undefined): string | null {
  const command = io?.input?.command
  if (typeof command === 'string') return command
  if (Array.isArray(command)) return command.join(' ')
  return line.detail ?? null
}

const lineCount = (text: string) => text.replace(/\n$/, '').split('\n').length
