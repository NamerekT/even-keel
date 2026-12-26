import { useState, type CSSProperties, type ReactNode } from 'react'
import type { LeaksQuery, LoadKind } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { ReadFailure } from '../pages/ReadFailure.js'
import { Fact, FactList } from '../ui/blocks.js'
import { NextIcon } from '../ui/icons.js'
import { LIST_PAGE } from '../ui/listPage.js'
import { EffortBars } from '../ui/RunLabelTag.js'
import { AnswerStart, LoopTexts } from './CallTexts.js'
import { withInside } from './inside.js'
import type { Block, Item, ItemFact, Piece } from './items.js'
import { useLeakInside } from './keptRead.js'
import { hasCard, TaskLink, type ChatOf } from './TaskLink.js'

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

/** What is inside a row of a finding: its name and buttons, the cells of facts, then its blocks. */
export function FindingInside({ item: row, query, project, back, taskTip = t.leaks.window.openCard, onChat, onUnused, children }: InsideProps) {
  const { read, retry } = useLeakInside(row, query)
  const item = withInside(row, read)
  const { of } = item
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
          <FactCell key={fact.label} fact={fact} />
        ))}
      </FactList>
      {read.state === 'failed' && <ReadFailure error={read.error} onRetry={retry} />}
      {item.blocks.map((block, index) => (
        <BlockView key={`${read.state}|${index}`} block={block} onChat={onChat} onUnused={onUnused} />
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

function BlockView({ block, onChat, onUnused }: { block: Block; onChat: (of: ChatOf) => void; onUnused: (load: LoadKind) => void }) {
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
      return <Pieces block={block} onChat={onChat} />
    case 'answer':
      return <AnswerStart title={block.title} call={block.call} />
    case 'loop':
      return <LoopTexts block={block} />
  }
}

function Pieces({ block, onChat }: { block: Extract<Block, { kind: 'pieces' }>; onChat: (of: ChatOf) => void }) {
  const [shown, setShown] = useState(block.first)
  const { pieces } = block
  const rest = pieces === null ? 0 : pieces.length - shown
  // In a list some rows of which open a chat, the others keep the arrow's room: the bars stand in one column.
  const goes = pieces?.some((piece) => piece.chat !== undefined) === true
  return (
    <section className="finding__part">
      <h3 className="finding__label">{block.title}</h3>
      <div className="finding__pieces" style={block.hold === true ? ({ '--held': block.first } as CSSProperties) : undefined}>
        {pieces === null ? (
          <Bones count={block.first} />
        ) : (
          pieces.slice(0, shown).map((piece, index) => <PieceRow key={index} piece={piece} tone={block.tone} goes={goes} onChat={onChat} />)
        )}
      </div>
      {rest > 0 && (
        <button type="button" className="button button--small finding__smaller" onClick={() => setShown(shown + LIST_PAGE)}>
          {t.leaks.window.smaller(Math.min(rest, LIST_PAGE))}
        </button>
      )}
      {rest <= 0 && block.hold === true && <span className="button button--small finding__no-more" aria-hidden="true">&nbsp;</span>}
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

function PieceRow({ piece, tone, goes, onChat }: { piece: Piece; tone: 'wait' | undefined; goes: boolean; onChat: (of: ChatOf) => void }) {
  const content = (
    <>
      <span className="finding__cut" title={piece.name}>
        <span className={piece.code === true ? 'finding__code' : undefined}>{piece.name}</span>
        {piece.note !== undefined && <span className="finding__aside">{piece.note}</span>}
      </span>
      <span className="finding__meter">
        <span className={tone === 'wait' ? 'finding__wait' : 'finding__work'} style={{ width: `${piece.share * 100}%` }} />
      </span>
      <span className="finding__number">{piece.value}</span>
    </>
  )
  const { chat } = piece
  if (chat === undefined) return <div className={goes ? 'finding__piece finding__piece--room' : 'finding__piece'}>{content}</div>
  return (
    <button type="button" className="finding__piece finding__piece--room finding__piece--go" aria-description={piece.tip} onClick={() => onChat(chat)}>
      {content}
      <NextIcon />
    </button>
  )
}
