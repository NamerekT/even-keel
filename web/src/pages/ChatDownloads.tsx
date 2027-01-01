import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { RECENT, type DownloadAct, type DownloadRow, type DownloadsView } from '../../../src/browser/download-list.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { AppDownloadsState } from '../desktop/bridge.js'
import { appDownloads, appFileDrag, folderName, useAppDownloads } from '../desktop/downloads.js'
import { language, say, t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { useNarrow } from '../layout/useNarrow.js'
import { downloadWays, pageEnd, pageStart, useDownloads, useSeen, type PageRoom } from '../live/downloadList.js'
import { Band } from '../ui/blocks.js'
import { BottomSheet } from '../ui/BottomSheet.js'
import { CheckIcon, CloseIcon, DownloadIcon, FileIcon, FolderIcon, OpenOutIcon, PhotoIcon, RefreshIcon } from '../ui/icons.js'
import { keepBeside, standBeside } from '../ui/keepBeside.js'
import { fromLayerAbove } from '../ui/layers.js'
import { ListWindow } from '../ui/ListWindow.js'
import { Pager } from '../ui/Pager.js'
import { Tipped } from '../ui/Tipped.js'
import './chatDownloads.css'
import { carryDownload, useCarriedAway } from './downloadCarry.js'

/** How long the list a person's download opened by itself stays. */
export const SHOWN_MS = 4000
/** The most files of one page of the window. */
const MAX_PAGE = 40
/** The characters of a name's end that are never cut. */
const NAME_END = 10

const words = () => t.session.chat.live.downloads

const dayOf = (at: number) => new Date(at).toDateString()
const shortDay = (at: number) => new Date(at).toLocaleDateString(language, { day: 'numeric', month: 'short' })
const timeOf = (at: number) => new Date(at).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function dayName(at: number): string {
  const day = new Date(at)
  const now = new Date()
  if (dayOf(at) === now.toDateString()) return words().today
  if (dayOf(at) === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return words().yesterday
  return day.toLocaleDateString(language, { day: 'numeric', month: 'long', ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}

interface RowWays {
  session: string
  saved: boolean
  onSaved: () => void
  onAct: (act: DownloadAct) => void
  /** Set for a file that lies in a folder of this computer: a press shows it there. */
  onShow?: () => void
  /** Set for a file the row can be dragged away with. */
  onCarry?: (event: DragEvent<HTMLElement>) => void
}

/** `dated` — a file of another day says its day in place of its time. */
function FileRow({ file, dated, session, saved, onSaved, onAct, onShow, onCarry }: RowWays & { file: DownloadRow; dated: boolean }) {
  const text = words()
  const { name, state, away } = file
  const cut = Math.max(0, name.length - NAME_END)
  const Icon = /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(name) ? PhotoIcon : FileIcon
  const facts =
    state === 'coming' ? (
      <span className="dl-row__wide">{text.coming(file.got ?? 0, file.size)}</span>
    ) : state === 'broken' || state === 'tooLarge' ? (
      <span className="dl-row__why">{text[state]}</span>
    ) : state === 'gone' ? (
      <span className="dl-row__wide">{text.gone}</span>
    ) : (
      <>
        <span className="dl-row__size">{text.size(file.size)}</span>
        <span className="dl-row__site">{file.site}</span>
      </>
    )
  const body = (
    <>
      <span className="dl-row__icon">
        <Icon />
      </span>
      <span className="dl-row__text">
        <span className="dl-row__name">
          <span>{name.slice(0, cut)}</span>
          <span>{name.slice(cut)}</span>
        </span>
        <span className="dl-row__facts">
          {facts}
          <span className="dl-row__at">{dated && dayOf(file.at) !== new Date().toDateString() ? shortDay(file.at) : timeOf(file.at)}</span>
        </span>
      </span>
    </>
  )
  const title = `${name}\n${text.by[file.by]}`
  const takes = state === 'ready' && away === undefined
  const link = { href: downloadWays.url(session, file.id), download: name, onClick: onSaved }
  // A link is dragged by itself: a row that does not go says so.
  const carry = { draggable: onCarry !== undefined, onDragStart: onCarry }
  // A file of this computer is shown even while the one that took it is away.
  const button = (label: string, press: () => void, icon: ReactNode, held = away) => (
    <button type="button" className="icon-button dl-row__act" title={label} aria-label={`${label}: ${name}`} aria-disabled={held !== undefined || undefined} onClick={held === undefined ? press : undefined}>
      {icon}
    </button>
  )
  const act = () => {
    if (onShow !== undefined && state === 'ready') return button(text.show, onShow, <FolderIcon />, undefined)
    if (takes) {
      return (
        <a className="icon-button dl-row__act" title={saved ? text.saved : text.save} aria-label={`${text.save}: ${name}`} data-done={saved || undefined} draggable={false} {...link}>
          {saved ? <CheckIcon /> : <DownloadIcon />}
        </a>
      )
    }
    if (state === 'ready') return button(text.save, () => {}, <DownloadIcon />)
    if (state === 'coming') return button(text.cancel, () => onAct('cancel'), <CloseIcon />)
    if (state === 'broken') return button(text.retry, () => onAct('retry'), <RefreshIcon />)
    if (state === 'tooLarge' && file.url !== undefined) {
      return (
        <a className="icon-button dl-row__act" href={file.url} target="_blank" rel="noreferrer" title={text.openOwn} aria-label={`${text.openOwn}: ${name}`}>
          <OpenOutIcon />
        </a>
      )
    }
    return <span className="dl-row__act" />
  }
  return (
    <li className="dl-row" data-state={state} data-away={away}>
      {onShow !== undefined && state === 'ready' ? (
        <button type="button" className="dl-row__open" title={title} onClick={onShow} {...carry}>
          {body}
        </button>
      ) : takes ? (
        <a className="dl-row__open" title={title} {...link} {...carry}>
          {body}
        </a>
      ) : (
        <span className="dl-row__open" title={title}>
          {body}
        </span>
      )}
      {act()}
      {state === 'coming' && file.size > 0 && (
        <span className="dl-row__bar">
          <span style={{ width: `${Math.min(100, ((file.got ?? 0) / file.size) * 100)}%` }} />
        </span>
      )}
    </li>
  )
}

/** The first download of the person in the app: whether the folder stays as it is (`docs/desktop/tabs.md`). */
function FolderQuestion({ app }: { app: AppDownloadsState }) {
  const text = words()
  const folder = folderName(app)
  return (
    <Band
      tone="note"
      className="dl__band dl__ask"
      action={
        <>
          <button type="button" className="button button--small" onClick={() => appDownloads()?.choose()}>
            {text.choose}
          </button>
          <button type="button" className="button button--small button--primary" onClick={() => appDownloads()?.stay()}>
            {text.keep(folder)}
          </button>
        </>
      }
    >
      <span title={app.folder}>{text.ask(folder)}</span>
    </Band>
  )
}

/** The question of the folder, the line that says why rows are pale, and the one of a press that failed. */
function Notes({ rows, failed, app }: { rows: readonly DownloadRow[]; failed: Notice | null; app: AppDownloadsState | null }) {
  const away = rows.find((each) => each.away !== undefined)?.away
  return (
    <>
      {app?.ask === true && <FolderQuestion app={app} />}
      {away !== undefined && (
        <Band tone="warn" className="dl__band">
          {words().away[away]}
        </Band>
      )}
      {failed !== null && (
        <Band tone="error" className="dl__band">
          <span role="alert">{say(failed)}</span>
        </Band>
      )}
    </>
  )
}

interface RecentProps {
  view: DownloadsView | null
  failed: Notice | null
  app: AppDownloadsState | null
  ways: (file: DownloadRow) => RowWays
  onAll: () => void
}

/** The last files, under the button or in a phone's sheet. */
function Recent({ view, failed, app, ways, onAll }: RecentProps) {
  const recent = view?.recent ?? []
  return (
    <>
      <Notes rows={recent} failed={failed} app={app} />
      {view !== null && view.total === 0 && <p className="dl__empty">{words().empty}</p>}
      {recent.length > 0 && (
        <ul className="dl__list">
          {recent.map((file) => (
            <FileRow key={file.id} file={file} dated {...ways(file)} />
          ))}
        </ul>
      )}
      {view !== null && view.total > RECENT && (
        <button type="button" className="dl__all" onClick={onAll}>
          {words().showAll(view.total)}
        </button>
      )}
    </>
  )
}

interface Turned {
  /** The first file of the page. */
  from: number
  /** The first files of the pages turned from. */
  back: number[]
}

const FIRST: Turned = { from: 0, back: [] }

/** The button of the chat's downloads in the address line, the last files under it and all of them in a window. */
export function ChatDownloads({ session, chat }: { session: string; chat: string }) {
  const narrow = useNarrow()
  /** `self` — opened by a download of the person's, and goes by itself. */
  const [list, setList] = useState<'shut' | 'open' | 'self'>('shut')
  const [all, setAll] = useState(false)
  const [search, setSearch] = useState('')
  const [turned, setTurned] = useState(FIRST)
  // The rows before the page too, to turn back after the window's height has changed.
  const fetchFrom = Math.max(0, turned.from - MAX_PAGE)
  const { answer, again } = useDownloads(session, all ? { q: search, from: fetchFrom, count: turned.from - fetchFrom + MAX_PAGE } : { q: '', from: 0, count: 0 })
  const view = answer?.view ?? null
  const { seen, see } = useSeen(chat)
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<Notice | null>(null)
  const app = useAppDownloads()
  const touch = useCoarsePointer()
  const [carried, beginCarry] = useCarriedAway()
  const asking = app?.ask === true
  // Read by listeners set before the app has asked.
  const asked = useRef(asking)
  asked.current = asking
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  const open = list !== 'shut'
  const looking = open || all

  const news = view?.news ?? null
  useEffect(() => {
    if (looking && news !== null) see(news.at)
  }, [looking, news?.at, see])

  /** `undefined` — no answer yet: what was there before this button is not news. */
  const known = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (view === null) return
    const before = known.current
    known.current = news?.at ?? 0
    if (before !== undefined && news !== null && news.at > before && news.by === 'person' && !looking) setList('self')
  }, [view])

  const stay = () => clearTimeout(leaving.current)
  const goLater = () => {
    stay()
    leaving.current = setTimeout(() => setList('shut'), SHOWN_MS)
  }
  // With the question of the folder it waits for the answer.
  useEffect(() => {
    if (list === 'self' && !asking) goLater()
    return stay
  }, [list, asking])

  const hide = () => {
    setList('shut')
    setFailed(null)
  }
  /** Closed by the person without an answer: the folder stays, and they are not asked again. */
  const shut = () => {
    if (asked.current) appDownloads()?.stay()
    hide()
  }

  useLayoutEffect(() => {
    const element = pop.current
    const owner = button.current
    if (!open || narrow || element === null || owner === null) return
    // Out of the way of what a row is carried to, and of the app's tab under it.
    if (carried) return void element.hidePopover?.()
    element.showPopover?.()
    const stand = () => {
      const at = owner.getBoundingClientRect()
      standBeside(element, at, 6)
      element.style.left = `${Math.max(8, Math.min(at.right - element.offsetWidth, window.innerWidth - element.offsetWidth - 8))}px`
    }
    stand()
    const leave = keepBeside(owner, element, stand, shut)
    const away = (event: Event) => {
      if (!(event.target instanceof Node && root.current?.contains(event.target)) && !fromLayerAbove(root.current, event.target)) shut()
    }
    document.addEventListener('pointerdown', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      leave()
    }
  }, [open, narrow, view?.recent.length, carried])

  /** How the row of a file goes with a drag; `undefined` — it does not. A finger drags nothing: a press opens a sheet. */
  const carrying = (file: DownloadRow): RowWays['onCarry'] => {
    if (narrow || touch || file.state !== 'ready') return
    const drag = app?.here.includes(file.id) === true ? appFileDrag() : null
    if (drag === null && file.away !== undefined) return
    return (event) => {
      if (drag !== null) {
        // The system's drag in the page's place: the file goes as one of this computer.
        event.preventDefault()
        drag(file.id)
      } else {
        carryDownload(event.dataTransfer, { url: downloadWays.url(session, file.id), name: file.name, size: file.size })
        event.dataTransfer.setDragImage(event.currentTarget, event.nativeEvent.offsetX, event.nativeEvent.offsetY)
      }
      // A list taken hold of no longer goes by itself.
      setList((now) => (now === 'self' ? 'open' : now))
      beginCarry()
    }
  }

  const ways = (file: DownloadRow): RowWays => ({
    session,
    saved: saved.has(file.id),
    onSaved: () => setSaved((before) => new Set(before).add(file.id)),
    onAct: (act) => {
      setFailed(null)
      downloadWays.act(session, file.id, act).then(again, (error: unknown) => setFailed(noticeOf(error)))
    },
    // A file gone meanwhile: the app tells its list anew, and the row says so.
    ...(app?.here.includes(file.id) === true && { onShow: () => void appDownloads()?.show(file.id).then((found) => found || again()) }),
    onCarry: carrying(file),
  })

  const openAll = () => {
    setSearch('')
    setTurned(FIRST)
    hide()
    setAll(true)
  }

  const coming = view?.coming ?? null
  const unseen = news !== null && news.at > seen && !looking
  const tip = coming !== null ? words().tipComing : unseen ? (news.failed ? words().tipFailed : words().tipNew) : words().title
  const recent = <Recent view={view} failed={failed} app={app} ways={ways} onAll={openAll} />

  return (
    <div ref={root} className="downloads">
      <Tipped inline acts tip={tip} off={open}>
        <button
          ref={button}
          type="button"
          className="icon-button live-tools__button downloads__button"
          aria-label={tip}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => (list === 'open' ? shut() : setList('open'))}
        >
          <DownloadIcon />
          {coming !== null && (
            <svg className="downloads__ring" viewBox="0 0 28 28" aria-hidden="true">
              <circle cx="14" cy="14" r="12" />
              <circle cx="14" cy="14" r="12" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - coming} />
            </svg>
          )}
          {coming === null && unseen && <span className="downloads__dot" data-failed={news.failed || undefined} />}
        </button>
      </Tipped>
      {open && narrow && (
        <BottomSheet title={words().title} onClose={shut} className="dl-sheet">
          <div onPointerDown={stay}>{recent}</div>
        </BottomSheet>
      )}
      {open && !narrow && (
        <div
          ref={pop}
          popover="manual"
          className="dl"
          role="dialog"
          aria-label={words().title}
          onPointerEnter={stay}
          onPointerLeave={() => list === 'self' && !asking && goLater()}
          onFocus={stay}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation()
            shut()
            button.current?.focus({ preventScroll: true })
          }}
        >
          <h2 className="dl__title">{words().title}</h2>
          {recent}
        </div>
      )}
      {all &&
        createPortal(
          <AllDownloads
            view={view}
            // The answer of an earlier page stays until the one asked for has come.
            from={answer === null || answer.asked.count === 0 ? null : answer.asked.from + answer.asked.count - MAX_PAGE}
            search={search}
            onSearch={(next) => {
              setSearch(next)
              setTurned(FIRST)
            }}
            turned={turned}
            onTurn={setTurned}
            ways={ways}
            failed={failed}
            app={app}
            carried={carried}
            onClose={() => {
              if (asked.current) appDownloads()?.stay()
              setAll(false)
              setFailed(null)
              button.current?.focus({ preventScroll: true })
            }}
          />,
          document.body,
        )}
    </div>
  )
}

interface AllProps {
  view: DownloadsView | null
  /** The first file of the page the answer was asked for; `null` — not answered yet. */
  from: number | null
  search: string
  onSearch: (search: string) => void
  turned: Turned
  onTurn: (turned: Turned) => void
  ways: (file: DownloadRow) => RowWays
  failed: Notice | null
  app: AppDownloadsState | null
  /** A row is being dragged away: the window gets out of the way. */
  carried: boolean
  onClose: () => void
}

/** Every file of the chat by days: a page is as many as the window holds whole. */
function AllDownloads({ view, from, search, onSearch, turned, onTurn, ways, failed, app, carried, onClose }: AllProps) {
  const text = words()
  const list = useRef<HTMLDivElement>(null)
  const narrow = useNarrow()
  const [sizes, setSizes] = useState<PageRoom>({ room: 640, day: 36, row: narrow ? 60 : 36 })

  const measure = () => {
    const box = list.current
    if (box === null) return
    const style = getComputedStyle(box)
    const room = box.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0)
    const day = box.querySelector<HTMLElement>('.dlw__day')?.offsetHeight ?? 0
    const row = box.querySelector<HTMLElement>('.dl-row')?.offsetHeight ?? 0
    if (room <= 0 || day <= 0 || row <= 0 || (room === sizes.room && day === sizes.day && row === sizes.row)) return
    // Another height: the first file stays, the pages before it are counted anew.
    if (turned.back.length > 0) onTurn({ from: turned.from, back: [] })
    setSizes({ room, day, row })
  }
  const measured = useRef(measure)
  measured.current = measure
  useLayoutEffect(() => measured.current())
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || list.current === null) return
    const changes = new ResizeObserver(() => measured.current())
    changes.observe(list.current)
    return () => changes.disconnect()
  }, [])

  const rows = view?.rows ?? []
  const days = rows.map((each) => dayOf(each.at))
  const offset = view?.from ?? 0
  const found = view?.found ?? 0
  const start = from === null ? 0 : Math.max(0, Math.min(from, found - 1) - offset)
  const end = Math.min(pageEnd(days, start, sizes), start + MAX_PAGE)
  const shown = from === null ? [] : rows.slice(start, end)
  const [first, last] = [offset + start, offset + end]
  const whole = first === 0 && last >= found
  const page = first === 0 ? 0 : 1

  const older = () => onTurn({ from: last, back: [...turned.back, first] })
  const newer = () => onTurn({ from: turned.back.at(-1) ?? offset + pageStart(days, start, sizes), back: turned.back.slice(0, -1) })
  const count = found === 0 || shown.length === 0 ? '' : whole ? text.count(found) : text.range(first + 1, last, found)

  return (
    <ListWindow
      className="dlw"
      label={text.all}
      title={text.title}
      find={text.find}
      search={search}
      onSearch={onSearch}
      notes={<Notes rows={shown} failed={failed} app={app} />}
      list={list}
      foot={whole ? <span role="status">{count}</span> : <Pager label={text.all} text={count} page={page} last={last >= found} touch onPage={(next) => (next > page ? older() : newer())} />}
      onClose={onClose}
      away={carried}
    >
      {view !== null && from !== null && found === 0 && <p className="list-window__none">{view.total === 0 ? text.empty : text.none(search.trim())}</p>}
      {shown.map((file, index) => (
        <section key={file.id}>
          {(index === 0 || dayOf(shown[index - 1]!.at) !== dayOf(file.at)) && <h3 className="dlw__day">{dayName(file.at)}</h3>}
          <ul>
            <FileRow file={file} dated={false} {...ways(file)} />
          </ul>
        </section>
      ))}
    </ListWindow>
  )
}
