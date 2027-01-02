import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { LeaksQuery, LoadKind } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { ReadFailure } from '../pages/ReadFailure.js'
import { Fact, FactList } from '../ui/blocks.js'
import { NextIcon, PrevIcon } from '../ui/icons.js'
import { ListFoot } from '../ui/ListFoot.js'
import { usePageSize } from '../ui/pageSize.js'
import { portionOf } from '../ui/portion.js'
import { EffortBars } from '../ui/RunLabelTag.js'
import { AnswerStart, LoopTexts } from './CallTexts.js'
import { FileInside, readValue } from './FileInside.js'
import { withInside } from './inside.js'
import type { Block, Item, ItemFact, Piece } from './items.js'
import { useLeakInside } from './keptRead.js'
import { hasCard, TaskLink, type ChatOf } from './TaskLink.js'
import { useLeakFile } from './useLeakFile.js'

interface InsideProps {
  item: Item
  /** The page's, for a row whose inside is read as it is opened. */
  query: LeaksQuery | null
  /** The project's id. */
  project: string
  /** Before the name: the way back to the list on a phone. */
  back: ReactNode
  /** The tip of the task's button, where the card holds what the finding is about. */
  taskTip?: string
  onChat: (of: ChatOf) => void
  onUnused: (load: LoadKind) => void
  children?: ReactNode
}

/** A file opened over its row: where the row was scrolled to and the button that opened it get both back. */
interface Step {
  item: Item
  top: number
  from: Element | null
}

/**
 * What is inside a row of a finding, or in its place a file the row leads to, with a way back. What a file covers stays
 * mounted and hidden: it comes back as it was left, with nothing read again.
 */
export function FindingInside(props: InsideProps) {
  const [steps, setSteps] = useState<Step[]>([])
  const top = useRef<HTMLDivElement>(null)
  const back = useRef<Step | null>(null)
  const scroller = () => top.current?.parentElement ?? null

  useLayoutEffect(() => {
    const box = scroller()
    if (box === null) return
    const returned = back.current
    back.current = null
    if (returned !== null) {
      box.scrollTop = returned.top
      if (returned.from instanceof HTMLElement) returned.from.focus({ preventScroll: true })
    } else if (steps.length > 0) {
      box.scrollTop = 0
      box.querySelector<HTMLElement>('.finding__level:not([hidden]) .finding__up')?.focus({ preventScroll: true })
    }
  }, [steps])

  const open = (item: Item) => setSteps([...steps, { item, top: scroller()?.scrollTop ?? 0, from: document.activeElement }])
  const goUp = () => {
    back.current = steps.at(-1) ?? null
    setSteps(steps.slice(0, -1))
  }
  const levels = [props.item, ...steps.map((step) => step.item)]
  return levels.map((item, depth) => {
    const label = depth === 0 ? '' : t.leaks.window.file.up(levels[depth - 1]!.name)
    const over =
      depth === 0
        ? {}
        : {
            children: null,
            back: (
              <button type="button" className="icon-button finding__up" aria-label={label} title={label} onClick={goUp}>
                <PrevIcon />
              </button>
            ),
          }
    return (
      <div key={`${depth}|${item.key}`} ref={depth === 0 ? top : undefined} className="finding__level" hidden={depth < steps.length}>
        <Inside {...props} {...over} item={item} onOpen={open} />
      </div>
    )
  })
}

/** Its name and buttons, the cells of facts, its file, then its blocks. */
function Inside({ item: row, query, project, back, taskTip = t.leaks.window.openCard, onChat, onUnused, onOpen, children }: InsideProps & { onOpen: (item: Item) => void }) {
  const { read, retry } = useLeakInside(row, query)
  const item = withInside(row, read)
  const { of, file } = item
  const reads = useLeakFile(project, file)
  const { openSessions, openChat } = t.leaks.advice
  return (
    <>
      <div className="finding__head">
        {back}
        <div className="finding__names" title={item.place === '' ? item.name : `${item.place}\n${item.name}`}>
          <span className={item.code === true ? 'finding__name finding__name--code' : 'finding__name'}>{item.name}</span>
          <span className="finding__place">{item.place}</span>
        </div>
        {of !== undefined && hasCard(of.task) && (
          <TaskLink task={of.task} project={project} className="button button--small finding__task" title={taskTip}>
            {t.leaks.window.task}
          </TaskLink>
        )}
        {of !== undefined && (
          <button type="button" className="button button--small finding__session" title={of.sessionId === undefined ? openSessions : of.at === undefined ? openChat : t.leaks.window.openCall} onClick={() => onChat(of)}>
            {t.leaks.window.session}
          </button>
        )}
      </div>
      <FactList className="finding__facts">
        {item.facts.map((fact) => (
          <FactCell key={fact.label} fact={fact.read === undefined || file === undefined ? fact : { ...fact, value: readValue(fact.read, file, reads) }} />
        ))}
      </FactList>
      {file !== undefined && <FileInside item={file} project={project} reads={reads} onOpen={onOpen} />}
      {read.state === 'failed' && <ReadFailure error={read.error} onRetry={retry} />}
      {item.blocks.map((block, index) => (
        <BlockView key={`${read.state}|${index}`} block={block} onChat={onChat} onUnused={onUnused} onOpen={onOpen} />
      ))}
      {children}
    </>
  )
}

function FactCell({ fact }: { fact: ItemFact }) {
  const label = (
    <>
      {fact.mark !== undefined && <span className={`finding__mark finding__mark--${fact.mark}`} />}
      <span className="finding__cut" title={fact.label}>
        {fact.label}
      </span>
    </>
  )
  return (
    <Fact label={label} className="finding__fact">
      <dd className="finding__cut" title={fact.tip}>
        {fact.value}
        {fact.effort !== undefined && <EffortBars effort={fact.effort} spaced className="finding__effort" />}
      </dd>
    </Fact>
  )
}

function BlockView({ block, onChat, onUnused, onOpen }: { block: Block; onChat: (of: ChatOf) => void; onUnused: (load: LoadKind) => void; onOpen: (item: Item) => void }) {
  switch (block.kind) {
    case 'split':
      return (
        <div className="finding__split" aria-hidden="true">
          <span className="finding__work" style={{ flexGrow: block.work }} />
          {block.wait > 0 && <span className="finding__wait" style={{ flexGrow: block.wait }} />}
        </div>
      )
    case 'note':
      return (
        <section className="finding__part">
          {block.title !== undefined && <h3 className="finding__label">{block.title}</h3>}
          <p className="finding__say">{block.text}</p>
        </section>
      )
    case 'text':
      return (
        <section className="finding__part">
          <h3 className="finding__label">{block.title}</h3>
          <div className={`finding__text${block.code === true ? ' finding__text--code' : ''}${block.hold === true ? ' finding__text--hold' : ''}`}>{block.text}</div>
        </section>
      )
    case 'unused':
      return (
        <button type="button" className="finding__go" onClick={() => onUnused(block.load)}>
          <span className="finding__cut">{t.leaks.window.toUnused}</span>
          <NextIcon />
        </button>
      )
    case 'pieces':
      return <Pieces block={block} onChat={onChat} onOpen={onOpen} />
    case 'open':
      return (
        <button type="button" className="finding__go" onClick={() => onOpen(block.item)}>
          <span className="finding__cut">{block.text}</span>
          <NextIcon />
        </button>
      )
    case 'answer':
      return <AnswerStart title={block.title} call={block.call} />
    case 'loop':
      return <LoopTexts block={block} />
  }
}

function Pieces({ block, onChat, onOpen }: { block: Extract<Block, { kind: 'pieces' }>; onChat: (of: ChatOf) => void; onOpen: (item: Item) => void }) {
  const size = usePageSize()
  const [steps, setSteps] = useState(0)
  const { pieces } = block
  const first = block.first ?? size
  const page = portionOf(pieces?.length ?? 0, steps, size, first)
  // In a list some rows of which open a chat or a file, the others keep the arrow's room: the bars stand in one column.
  const goes = pieces?.some((piece) => piece.chat !== undefined || piece.opens !== undefined) === true
  return (
    <section className="finding__part">
      <h3 className="finding__label">{block.title}</h3>
      <div className="finding__pieces" style={block.hold === true ? ({ '--held': first } as CSSProperties) : undefined}>
        {pieces === null ? (
          <Bones count={first} />
        ) : (
          pieces.slice(0, page.shown).map((piece, index) => <PieceRow key={index} piece={piece} tone={block.tone} goes={goes} onChat={onChat} onOpen={onOpen} />)
        )}
      </div>
      <ListFoot
        className="finding__pieces-foot"
        shown={page.shown}
        next={page.next}
        collapsible={page.collapsible}
        keepRoom={block.hold}
        tip={t.listFoot.hidden((pieces?.length ?? 0) - page.shown)}
        onMore={() => setSteps(steps + 1)}
        onCollapse={() => setSteps(0)}
      />
    </section>
  )
}

/** Rows still being read, each as high as a row. */
function Bones({ count }: { count: number }) {
  return (
    <div role="status" aria-label={t.common.reading}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="finding__piece">
          <span className="skeleton__block finding__bone" style={{ width: `${70 - index * 8}%` }} />
        </div>
      ))}
    </div>
  )
}

function PieceRow({ piece, tone, goes, onChat, onOpen }: { piece: Piece; tone: 'wait' | undefined; goes: boolean; onChat: (of: ChatOf) => void; onOpen: (item: Item) => void }) {
  const content = (
    <>
      <span className="finding__cut" title={piece.note === undefined ? piece.name : `${piece.name}\n${piece.note}`}>
        <span className={piece.code === true ? 'finding__code' : undefined}>{piece.name}</span>
        {piece.note !== undefined && <span className="finding__aside">{piece.note}</span>}
      </span>
      <span className="finding__meter">
        <span className={tone === 'wait' ? 'finding__wait' : 'finding__work'} style={{ width: `${piece.share * 100}%` }} />
      </span>
      <span className="finding__number">{piece.value}</span>
    </>
  )
  const { chat, opens } = piece
  if (opens !== undefined) {
    return (
      <button type="button" className="finding__piece finding__piece--room finding__piece--go" aria-description={t.leaks.window.file.open(opens.name)} onClick={() => onOpen(opens)}>
        {content}
        <NextIcon />
      </button>
    )
  }
  if (chat === undefined) return <div className={goes ? 'finding__piece finding__piece--room' : 'finding__piece'}>{content}</div>
  return (
    <button type="button" className="finding__piece finding__piece--room finding__piece--go" aria-description={piece.tip} onClick={() => onChat(chat)}>
      {content}
      <NextIcon />
    </button>
  )
}
