import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { formatAgoShort } from '../format.js'
import { t } from '../i18n/index.js'
import { useSharedNow } from '../layout/useNow.js'
import { CHATS_HASH } from '../pages/chatAddress.js'
import { projectPath } from '../projectLookup.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { seriesStyle } from '../ui/series.js'
import { still } from '../ui/still.js'
import { Tipped } from '../ui/Tipped.js'
import { untilForms, waitForms } from '../ui/waitStrip.js'
import type { ChainWait } from '../waits.js'
import { RailLamp } from './RailLamp.js'
import type { RailLine, RailRow as Row, TaskNote } from './railRows.js'

const nameOf = (row: Row) => (row.name === null ? row.key : `${row.key} ${row.name}`)

/** One project of the rail: its lamp, key and name, under them what goes on in it, at the right its chats. */
export const RailRow = still(function RailRow({ row, open }: { row: Row; open: boolean }) {
  const { line } = row
  const title = line.kind === 'task' && line.title !== null ? `${nameOf(row)}\n${line.title}` : nameOf(row)
  return (
    <div className={open ? 'rail-row rail-row--open' : 'rail-row'} {...pressBlock}>
      <span className="rail-row__mark">
        <RailLamp row={row} />
      </span>
      <span className="rail-row__text">
        <Link className="rail-row__name" to={projectPath(row.project)} title={title} aria-current={open ? 'page' : undefined} {...pressKey}>
          <span className="rail-row__key">{row.key}</span>
          {row.name !== null && <span className="rail-row__title">{row.name}</span>}
        </Link>
        <span className="rail-row__line">
          <Line project={row.project} line={line} />
        </span>
      </span>
      {row.chats !== null && <ChatsBadge project={row.project} chats={row.chats} />}
    </div>
  )
})

/** The folded rail's project: a square of its colour, its lamp and chats on the corners. */
export const RailTile = still(function RailTile({ row, open }: { row: Row; open: boolean }) {
  const key = row.key.slice(0, 6)
  const classes = ['rail-tile', open && 'rail-tile--open', key.length > 4 && 'rail-tile--long']
  return (
    <div className={classes.filter(Boolean).join(' ')} style={seriesStyle(row.slot)} {...pressBlock}>
      <Link className="rail-tile__key" to={projectPath(row.project)} aria-label={nameOf(row)} aria-current={open ? 'page' : undefined} {...pressKey}>
        {key}
      </Link>
      {row.lamp !== 'none' && (
        <span className="rail-tile__lamp">
          <RailLamp row={row} />
        </span>
      )}
      {row.chats !== null && <ChatsBadge project={row.project} chats={row.chats} />}
    </div>
  )
})

function ChatsBadge({ project, chats }: { project: string; chats: NonNullable<Row['chats']> }) {
  const label = chats.tone === 'waiting' ? t.rail.chatsWaiting(chats.count) : t.rail.chatsUnread(chats.count)
  return (
    <Link className={`rail-chats count-badge chats-badge--${chats.tone}`} to={`${projectPath(project)}#${CHATS_HASH}`} aria-label={label} title={label} draggable={false}>
      {chats.count}
    </Link>
  )
}

function Line({ project, line }: { project: string; line: RailLine }): ReactNode {
  switch (line.kind) {
    case 'task':
      return (
        <>
          <span className="rail-row__task">{line.task}</span>
          {line.rest.length > 0 && <MoreLanes tasks={line.rest} />}
          {line.note !== null && <Note project={project} task={line.task} note={line.note} />}
        </>
      )
    case 'wait':
      return <WaitWords wait={line.wait} />
    case 'queued':
      return t.rail.queued(line.place)
    case 'error':
      return (
        <span className="rail-row__cut rail-row__error" title={line.why}>
          {line.why}
        </span>
      )
    case 'ready':
      return <span className="rail-row__ready">{t.rail.ready(line.count)}</span>
    case 'chat':
      return <LastChat at={line.at} />
    case 'paused':
      return line.error === null ? t.rail.paused : <ErrorNote word={t.rail.paused} error={line.error} />
    default:
      return t.rail[line.kind]
  }
}

function MoreLanes({ tasks }: { tasks: string[] }) {
  return (
    <Tipped
      className="rail-row__more count-badge"
      inline
      focusable
      align="start"
      tip={
        <>
          {t.rail.moreLanes}
          {tasks.map((task) => (
            <span key={task} className="rail-row__lane">
              {task}
            </span>
          ))}
        </>
      }
    >
      +{tasks.length}
    </Tipped>
  )
}

/** A red word with the whole of the error in its tip. */
function ErrorNote({ word, error }: { word: string; error: string }) {
  return (
    <Tipped className="chip rail-row__paused rail-row__failed" tip={error} align="start" inline focusable>
      {word}
    </Tipped>
  )
}

function Note({ project, task, note }: { project: string; task: string; note: TaskNote }) {
  if (note.kind === 'question') {
    return (
      <Link className="chip rail-row__ask" to={`${projectPath(project)}#${task}`} title={t.rail.openQuestion} draggable={false}>
        {t.rail.question}
      </Link>
    )
  }
  if (note.kind === 'error') return <ErrorNote word={t.rail.error} error={note.error} />
  if (note.kind === 'paused' && note.error !== null) return <ErrorNote word={t.rail.paused} error={note.error} />
  if (note.kind === 'paused') return <span className="chip rail-row__paused">{t.rail.paused}</span>
  if (note.kind === 'limit') return note.until === null ? <span className="rail-row__cut">{t.chainStatus.waitFor.limit}</span> : <Until until={note.until} />
  return <WaitWords wait={note.wait} />
}

// The words that go with the time stand apart, so a tick of the clock draws them alone.

function Until({ until }: { until: string }) {
  const now = useSharedNow()
  return <span className="rail-row__cut">{Date.parse(until) > now.getTime() ? untilForms(until, now)[0] : t.chainStatus.waitFor.limit}</span>
}

function WaitWords({ wait }: { wait: ChainWait }) {
  return <span className="rail-row__cut">{waitForms(wait, useSharedNow())[0]}</span>
}

function LastChat({ at }: { at: string }) {
  return t.rail.lastChat(formatAgoShort(at, useSharedNow()))
}
