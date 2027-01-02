import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { FilePiece, Grown, GrownBy, LeakFile, LeakFileText, LeakGrowth, PieceMeasure } from '../../../src/leaks/file-model.js'
import { say, t } from '../i18n/index.js'
import { SourceView } from '../pages/FileTab.js'
import { ReadFailure } from '../pages/ReadFailure.js'
import { NextIcon } from '../ui/icons.js'
import { stillMotion } from '../ui/landing.js'
import { ListFoot } from '../ui/ListFoot.js'
import { usePageSize } from '../ui/pageSize.js'
import { portionOf } from '../ui/portion.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { memoryFile, type Item, type ItemFact, type ItemFile } from './items.js'
import { TaskLink } from './TaskLink.js'
import type { FileReads, Reading } from './useLeakFile.js'
import '../pages/chatFile.css'
import './fileInside.css'

/** The biggest pieces of a file: a digest, not a page of a list. */
const TOP_PIECES = 6
const TOP_TASKS = 3
/** Laying out a longer Markdown holds the page up: it shows as numbered lines. */
const LAID_OUT_CHARS = 131_072
/** Fewer bytes than this would read as "0 KB". */
const LEAST_KB = 100

const sizeText = (bytes: number): string => (bytes < LEAST_KB ? t.leaks.window.file.bytes(bytes) : t.leaks.kb(bytes))

/** `+412` lines or `+3.1 KB`, a minus where the file shrank. */
export function grownText(grown: Grown, measure: PieceMeasure): string {
  const value = grown[measure]
  const size = Math.abs(value)
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${measure === 'lines' ? size : sizeText(size)}`
}

const measureOf = (file: ItemFile): PieceMeasure => (file.ask.kind === 'code' ? 'lines' : 'bytes')

/** A cell the row's file fills: `…` until it is read, a dash where it could not be told. */
export function readValue(read: NonNullable<ItemFact['read']>, item: ItemFile, { file, growth }: FileReads): string {
  if (read === 'grown') {
    if (growth.is === 'reading') return '…'
    if (growth.is === 'error') return '—'
    const { data } = growth
    if (data.state === 'ok') return grownText(data.net, measureOf(item))
    return data.state === 'untracked' ? t.leaks.window.unknown : '—'
  }
  if (file.is === 'reading') return '…'
  if (file.is === 'error' || file.data.state !== 'ok') return '—'
  return read === 'size' ? sizeText(file.data.bytes) : file.data.pieces === null ? '—' : String(file.data.pieces.length)
}

/** The line of the settings with a hook's command, from 1: a finding's command goes with its arguments after it. */
export function commandLine(text: string, command: string): number | null {
  const at = text.split('\n').findIndex((line) => {
    const said = /^\s*"command": (".*"),?$/.exec(line)?.[1]
    return said !== undefined && command.startsWith(JSON.parse(said) as string)
  })
  return at < 0 ? null : at + 1
}

interface Props {
  item: ItemFile
  /** The project's id. */
  project: string
  reads: FileReads
  /** Shows a file the memory's index leads to in the row's place. */
  onOpen: (item: Item) => void
}

/**
 * A file inside a row (BTN-2523): its biggest pieces beside the tasks that made it grow, and under them its text, scrolled
 * to the picked piece. The room of six pieces and three tasks is kept while they are read and where there are fewer, so
 * the text begins at one height in every row.
 */
export function FileInside({ item, project, reads, onOpen }: Props) {
  const { file, growth, again, goTo } = reads
  if (file.is === 'error') return <ReadFailure error={file.error} onRetry={again} />
  const grew = <Growth read={growth} item={item} project={project} onRetry={again} />
  if (file.is === 'reading') {
    return (
      <>
        <div className="finding__columns">
          <section className="finding__part">
            <h3 className="finding__label">{t.leaks.window.parts.inside}</h3>
            <Waiting lines={TOP_PIECES} />
          </section>
          {grew}
        </div>
        <div className="finding__file" />
      </>
    )
  }
  if (file.data.state !== 'ok') {
    const why = <p className="finding__say">{whyNoText(file.data, item)}</p>
    if (file.data.state === 'gone') return why
    return (
      <div className="finding__columns">
        <section className="finding__part finding__part--whole">
          <h3 className="finding__label">{t.leaks.window.parts.inside}</h3>
          {why}
        </section>
        {grew}
      </div>
    )
  }
  return <Opened item={item} text={file.data} grew={grew} goTo={goTo} onOpen={onOpen} />
}

function whyNoText(file: Exclude<LeakFile, LeakFileText>, item: ItemFile): string {
  const words = t.leaks.window.file
  switch (file.state) {
    case 'gone':
      return item.ask.kind === 'code' ? words.fine : words.gone
    case 'outside':
      return words.outside
    case 'binary':
      return words.binary(sizeText(file.bytes))
    case 'large':
      return words.large(sizeText(file.bytes))
  }
}

/** The fields a memory file begins with, between two `---`, as a block of code: Markdown reads them as one big heading. The lines keep their numbers. */
export const headFenced = (text: string): string => text.replace(/^---\r?\n([^]*?)\r?\n---(?=\r?\n|$)/, '```yaml\n$1\n```')

/** The lit lines of the text, from 1. */
type Spot = Pick<FilePiece, 'line' | 'lines'>

function Opened({ item, text, grew, goTo, onOpen }: { item: ItemFile; text: LeakFileText; grew: ReactNode; goTo: (line: number) => void; onOpen: (item: Item) => void }) {
  const [picked, setPicked] = useState<Spot | null>(() => {
    const command = item.command === undefined ? null : commandLine(text.text, item.command)
    return command === null ? (text.pieces?.[0] ?? null) : { line: command, lines: 1 }
  })
  const last = text.from + text.text.split('\n').length - 1
  const away = picked !== null && (picked.line < text.from || picked.line > last)
  useEffect(() => {
    if (away) goTo(picked.line)
  }, [picked])
  const turnTo = (line: number) => {
    setPicked(null)
    goTo(line)
  }
  // On a phone the text is under the screen's edge: a press on a piece brings it there.
  const shown = useRef<HTMLDivElement>(null)
  const pick = (piece: Spot) => {
    setPicked(piece)
    shown.current?.scrollIntoView({ block: 'nearest', behavior: stillMotion() ? 'auto' : 'smooth' })
  }
  const words = t.leaks.window.file
  return (
    <>
      <div className="finding__columns">
        <Made text={text} picked={picked} onPick={pick} onOpen={(name) => onOpen(memoryFile(name, item.machine))} />
        {grew}
      </div>
      <FileText text={text} spot={away ? null : picked} frame={shown} />
      {!text.whole && (
        <div className="finding__turn-lines">
          <span>{words.shown(text.from, last, text.lines)}</span>
          {text.from > 1 && (
            <button type="button" className="button button--small" onClick={() => turnTo(1)}>
              {words.start}
            </button>
          )}
          {last < text.lines && (
            <button type="button" className="button button--small" onClick={() => turnTo(last + 1)}>
              {words.next}
            </button>
          )}
        </div>
      )}
    </>
  )
}

function madeTitle({ look }: LeakFileText): string {
  const { declarations, hidden, records, sections } = t.leaks.window.parts
  return { code: declarations, index: records, markdown: sections, settings: hidden }[look]
}

function whyWhole({ look }: LeakFileText): string {
  const { notSplit, noSections, settings } = t.leaks.window.notes
  return look === 'code' ? notSplit : look === 'settings' ? settings : noSections
}

/** What the file is made of; a record of the memory's index has a button to its file. */
function Made({ text, picked, onPick, onOpen }: { text: LeakFileText; picked: Spot | null; onPick: (piece: Spot) => void; onOpen: (name: string) => void }) {
  const size = usePageSize()
  const [steps, setSteps] = useState(0)
  const { pieces, measure, look } = text
  const title = <h3 className="finding__label">{madeTitle(text)}</h3>
  if (pieces === null) {
    return (
      <section className="finding__part finding__part--whole">
        {title}
        <p className="finding__say">{whyWhole(text)}</p>
      </section>
    )
  }
  const longest = Math.max(1, pieces[0]?.[measure] ?? 1)
  const page = portionOf(pieces.length, steps, size, TOP_PIECES)
  return (
    <section className="finding__part">
      {title}
      <div className="finding__pieces">
        {pieces.slice(0, page.shown).map((piece) => (
          <div key={piece.line} className="finding__entry">
            <PieceLine piece={piece} measure={measure} share={piece[measure] / longest} code={look === 'code'} current={piece.line === picked?.line} onPick={() => onPick(piece)} />
            {look === 'index' && <span className="finding__leads">{piece.file !== undefined && <OpenButton name={piece.file} onOpen={onOpen} />}</span>}
          </div>
        ))}
      </div>
      <ListFoot
        className="finding__pieces-foot"
        shown={page.shown}
        next={page.next}
        collapsible={page.collapsible}
        tip={t.listFoot.hidden(pieces.length - page.shown)}
        onMore={() => setSteps(steps + 1)}
        onCollapse={() => setSteps(0)}
      />
    </section>
  )
}

function PieceLine({ piece, measure, share, code, current, onPick }: { piece: FilePiece; measure: PieceMeasure; share: number; code: boolean; current: boolean; onPick: () => void }) {
  const name = piece.name === '' ? t.leaks.instructions.intro : piece.name
  return (
    <button type="button" className="finding__piece finding__piece--pick" aria-pressed={current} onClick={onPick}>
      <span className="finding__cut" title={name}>
        <span className={code ? 'finding__code' : undefined}>{name}</span>
        <span className="finding__aside">{t.leaks.window.file.line(piece.line)}</span>
      </span>
      <span className="finding__meter">
        <span className="finding__work" style={{ width: `${share * 100}%` }} />
      </span>
      <span className="finding__number">{measure === 'lines' ? t.leaks.window.lines(piece.lines) : sizeText(piece.bytes)}</span>
    </button>
  )
}

function OpenButton({ name, onOpen }: { name: string; onOpen: (name: string) => void }) {
  const label = t.leaks.window.file.open(name)
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => onOpen(name)}>
      <NextIcon />
    </button>
  )
}

/** The text itself. Markdown is laid out in three runs, so the picked part is lit whole: a piece never cuts a block. */
function FileText({ text, spot, frame }: { text: LeakFileText; spot: Spot | null; frame: RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLElement>(null)
  const laidOut = (text.look === 'markdown' || text.look === 'index') && text.whole && text.text.length <= LAID_OUT_CHARS
  useLayoutEffect(() => {
    if (box.current === null) return
    const lit = box.current.querySelector<HTMLElement>('.finding__spot, .file-view__spot')
    box.current.scrollTop = lit?.offsetTop ?? 0
  }, [spot, text])
  const label = t.leaks.window.file.text(text.name)
  return (
    <div ref={frame} className="finding__file">
      {laidOut ? (
        <div ref={box as RefObject<HTMLDivElement>} className="file-view file-view--markdown" tabIndex={0} aria-label={label}>
          <Runs text={headFenced(text.text)} spot={spot} />
        </div>
      ) : (
        <SourceView text={text.text} kind="code" box={box} from={text.from} spot={spot} label={label} />
      )}
    </div>
  )
}

function Runs({ text, spot }: { text: string; spot: Spot | null }) {
  return useMemo(() => {
    if (spot === null) return <SessionMarkdown text={text} />
    const lines = text.split('\n')
    const run = (from: number, to?: number) => {
      const part = lines.slice(from, to).join('\n')
      return part.trim() === '' ? null : <SessionMarkdown text={part} />
    }
    const from = spot.line - 1
    return (
      <>
        {run(0, from)}
        <div className="finding__spot">{run(from, from + spot.lines)}</div>
        {run(from + spot.lines)}
      </>
    )
  }, [text, spot])
}

function Growth({ read, item, project, onRetry }: { read: Reading<LeakGrowth>; item: ItemFile; project: string; onRetry: () => void }) {
  return (
    <section className="finding__part finding__grew">
      <h3 className="finding__label">{t.leaks.window.parts.grew}</h3>
      <GrownRows read={read} item={item} project={project} onRetry={onRetry} />
    </section>
  )
}

function GrownRows({ read, item, project, onRetry }: { read: Reading<LeakGrowth>; item: ItemFile; project: string; onRetry: () => void }) {
  const words = t.leaks.window.file
  if (read.is === 'reading') return <Waiting lines={TOP_TASKS} />
  if (read.is === 'error') {
    return (
      <>
        <p className="finding__say" role="alert">
          {say(read.error)}
        </p>
        <button type="button" className="button button--small" onClick={onRetry}>
          {t.common.retry}
        </button>
      </>
    )
  }
  const { data } = read
  if (data.state !== 'ok') return <p className="finding__say">{data.state === 'untracked' ? words.untracked : words.gone}</p>
  if (data.by.length === 0) return <p className="finding__say">{words.none}</p>
  return (
    <div className="finding__pieces">
      {data.by.map((by) => (
        <GrownRow key={by.task ?? by.commit} by={by} measure={measureOf(item)} project={project} />
      ))}
    </div>
  )
}

/** A task opens its card; a commit without one is only named. */
function GrownRow({ by, measure, project }: { by: GrownBy; measure: PieceMeasure; project: string }) {
  const content = (
    <>
      <span className="finding__added">{grownText(by, measure)}</span>
      <span className="finding__cut finding__code">{by.task ?? by.commit}</span>
      <span className="finding__cut finding__what" title={by.title}>
        {by.title}
      </span>
    </>
  )
  if (by.task === null) return <div className="finding__grown">{content}</div>
  return (
    <TaskLink task={by.task} project={project} className="finding__grown finding__grown--go" title={t.leaks.window.openCard}>
      {content}
      <NextIcon />
    </TaskLink>
  )
}

function Waiting({ lines }: { lines: number }) {
  return (
    <div className="finding__pieces" role="status" aria-label={t.stats.reading}>
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="finding__waits">
          <span className="skeleton__block" />
        </div>
      ))}
    </div>
  )
}
