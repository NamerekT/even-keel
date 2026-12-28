import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useMatch, useNavigate } from 'react-router'
import { applyMove, entriesOf, idsOf, type Move, type ProjectFolder } from '../../../src/projects/folders.js'
import { t } from '../i18n/index.js'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { useLivePart } from '../live/context.js'
import { machineProjects } from '../machineView.js'
import { projectPath } from '../projectLookup.js'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { AnchorIcon, FlaskIcon } from '../ui/icons.js'
import { stillMotion } from '../ui/landing.js'
import { OrderGlide } from '../ui/OrderGlide.js'
import { FolderRow, FolderTile } from './Folder.js'
import { FolderCard, FolderSheet } from './FolderCard.js'
import { RailEdges } from './RailEdges.js'
import { liftedNext, useQuietOpen } from './railFold.js'
import { RailKeys } from './RailKeys.js'
import { RailRow, RailTile } from './RailRow.js'
import { folderSummary, isFolder, railGroups, type RailFolderItem, type RailItem, type RailRow as Row, type RailView } from './railRows.js'
import type { Hold } from './railSlide.js'
import { useFolderCard } from './useFolderCard.js'
import { useRailDrag, type Carried, type RailDrag } from './useRailDrag.js'
import { useRailOrder } from './useRailOrder.js'

/** How long the full row beside a tile waits for the pointer to come to it. */
const FLY_CLOSE_MS = 150

interface Fly {
  project: string
  top: number
  /** Opened by the keyboard: read, not reached by Tab. */
  inert: boolean
}

interface Props {
  view: RailView
  folded: boolean
  /** A phone's screen: a folder opens as a sheet. */
  phone?: boolean
  over: boolean
  send: (name: string, body: Record<string, unknown>) => Promise<boolean>
  /** What of the list keeps an unlocked rail out. */
  onHold?: (what: Hold, on: boolean) => void
}

const newFolderId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, '0')).join('')

const idOf = (item: RailItem) => (isFolder(item) ? item.folder.id : item.project)

export function RailList({ view, folded, phone = false, over, send, onHold }: Props) {
  const list = useRef<HTMLUListElement>(null)
  const nav = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    nav.current = list.current!.parentElement
  }, [])
  const open = useMatch('/p/:id')?.params.id ?? null
  const navigate = useNavigate()
  const machines = useMachineFilter()
  const [quietOpen, setQuietOpen] = useQuietOpen()
  const [testsOpen, setTestsOpen] = useTestsOpen(send)
  const [digits, setDigits] = useState<readonly (string | null)[] | null>(null)
  const [keyDigits, setKeyDigits] = useState<readonly (string | null)[] | null>(null)
  const [fly, setFly] = useState<Fly | null>(null)
  const closing = useRef<number | undefined>(undefined)

  const [order, folders, change] = useRailOrder(view.rows.map((row) => row.project), view.folders, send)
  const byProject = new Map(view.rows.map((row) => [row.project, row]))
  const rows = order.map((project) => byProject.get(project)!)
  const inFolder = (project: string) => folders.find((folder) => folder.projects.includes(project))

  // Under the pointer the parts of the list stand as they were: no row leaves from under it.
  const kept = useRef<{ quiet: readonly string[]; lifted: string[] }>({ quiet: view.quiet, lifted: [] })
  if (!over) kept.current.quiet = view.quiet
  const { quiet } = kept.current
  const openRow = open === null || inFolder(open) !== undefined ? undefined : byProject.get(open)
  const hidden = openRow !== undefined && (openRow.test ? !testsOpen : quiet.includes(openRow.project) && !quietOpen)
  kept.current.lifted = liftedNext(kept.current.lifted, { over, open, hidden })
  const groups = railGroups(rows, quiet, kept.current.lifted, folders)
  const main = groups.main.map(idOf)
  /** The main part as its places: what a move of the list rearranges. */
  const entries = entriesOf(groups.main.flatMap((item) => (isFolder(item) ? item.folder.projects : [item.project])), folders)

  const busyDrag = useRef(false)
  const card = useFolderCard(nav, () => busyDrag.current)
  const opened = card.card === null ? undefined : groups.main.filter(isFolder).find((item) => item.folder.id === card.card!.folder)

  const onDrop = (move: Move | null, zone: 'list' | 'card', source: Carried) => {
    if (move !== null) {
      // A row from under a fold joins the list's places first: it goes into one of them.
      change(applyMove(entries, move, newFolderId()))
    }
    if (source.kind !== 'member') return
    if (zone === 'card') card.pin()
    else if (move !== null || phone) card.close()
  }
  const signature = `${main.join(' ')}|${folders.map((folder) => `${folder.id}:${folder.projects.join(',')}`).join(' ')}`
  const { drag, ghostRef, onPointerDown, onClickCapture, settle } = useRailDrag({
    nav,
    list,
    folded,
    phone,
    signature,
    onLift: (source) => {
      setFly(null)
      if (source.kind !== 'member') card.close()
    },
    onDrop,
  })
  busyDrag.current = drag !== null

  const dragging = drag !== null
  useLayoutEffect(() => {
    onHold?.('drag', dragging)
    return () => onHold?.('drag', false)
  }, [dragging, onHold])
  const cardShown = opened !== undefined
  useLayoutEffect(() => {
    onHold?.('card', cardShown)
    return () => onHold?.('card', false)
  }, [cardShown, onHold])

  const refocus = useRef<{ folder: string | null; id: string } | null>(null)
  useLayoutEffect(() => {
    if (refocus.current === null) return
    const { folder, id } = refocus.current
    const root = folder === null ? rowIn(list.current, id) : nav.current?.querySelector<HTMLElement>(`[data-in][data-project="${id}"]`)
    root?.querySelector<HTMLElement>('[data-press-key], [data-folder-key]')?.focus()
    refocus.current = null
  })

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const by = event.key === 'ArrowUp' ? -1 : 1
    const inside = (event.target as Element).closest<HTMLElement>('[data-in]')
    if (inside !== null) {
      const { folder, project } = inside.dataset
      const from = Number(inside.dataset.in)
      const to = from + by
      event.preventDefault()
      if (to < 0 || to >= (opened?.rows.length ?? 0)) return
      refocus.current = { folder: folder!, id: project! }
      card.pin()
      change(applyMove(entries, { kind: 'inside', folder: folder!, from, to }, ''))
      return
    }
    const id = (event.target as Element).closest<HTMLElement>('li[data-main]')?.dataset.glide
    const from = id === undefined ? -1 : main.indexOf(id)
    if (from < 0) return
    event.preventDefault()
    const to = from + by
    if (to < 0 || to >= main.length) return
    refocus.current = { folder: null, id: id! }
    change(applyMove(entries, { kind: 'entry', from, to }, ''))
  }

  // A project opened from elsewhere (the search, a hotkey) comes into sight, its folder with it.
  useEffect(() => {
    if (open === null) return
    rowIn(list.current, inFolder(open)?.id ?? open)?.scrollIntoView({ block: 'nearest', behavior: stillMotion() ? 'auto' : 'smooth' })
    card.close()
  }, [open])

  const flyAt = (event: PointerEvent | FocusEvent, inert: boolean) => {
    if (!folded || drag !== null || !(event.target instanceof Element)) return
    const item = event.target.closest<HTMLElement>('li[data-glide]')
    if (item === null || item.dataset.kind === 'folder') return
    window.clearTimeout(closing.current)
    const top = item.getBoundingClientRect().top - list.current!.parentElement!.getBoundingClientRect().top
    if (fly?.project !== item.dataset.glide) setFly({ project: item.dataset.glide!, top, inert })
  }
  const flyAway = () => {
    window.clearTimeout(closing.current)
    closing.current = window.setTimeout(() => setFly(null), FLY_CLOSE_MS)
  }
  useEffect(() => () => window.clearTimeout(closing.current), [])
  const flown = fly !== null && folded && drag === null && card.card === null ? byProject.get(fly.project) : undefined

  /** Pointing at a folder shows its card, pointing at another place puts an unpinned one away. */
  const pointAt = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || phone || drag !== null || !(event.target instanceof Element)) return
    const folder = event.target.closest<HTMLElement>('[data-folder-key]')?.dataset.folderKey
    if (folder !== undefined && (card.card === null || !card.card.pinned)) card.open(folder)
    else if (folder !== undefined || event.target.closest('[data-folder-card]') !== null) card.keep()
    else if (card.card !== null && !card.card.pinned && event.target.closest('li') !== null) card.close()
  }
  const press = (event: MouseEvent) => {
    const folder = (event.target as Element).closest<HTMLElement>('[data-folder-key]')?.dataset.folderKey
    if (folder === undefined) return
    setFly(null)
    if (card.card?.folder === folder && card.card.pinned) card.close()
    else card.open(folder, { pinned: true, focus: event.detail === 0 })
  }

  const picked = machines.selected
  const here = picked === null ? null : new Set(machineProjects(machines.cards, order, picked.id))
  const away = (item: RailItem) => {
    if (here === null) return false
    const rows = isFolder(item) ? item.rows : [item]
    return !rows.some((row) => here.has(row.project) || row.calls)
  }
  const Project = folded ? RailTile : RailRow
  const Folder = folded ? FolderTile : FolderRow

  const place = (item: RailItem, at: number | null) => {
    const id = idOf(item)
    const folder = isFolder(item)
    const classes = ['rail__item', away(item) && 'rail__item--away']
    // While a card is open its rows take the numbers.
    const digit = at === null || opened !== undefined ? null : (digits?.[at] ?? null)
    return (
      <li
        key={id}
        className={classes.filter(Boolean).join(' ')}
        data-glide={id}
        data-kind={folder ? 'folder' : undefined}
        data-main={at === null ? undefined : ''}
        data-at={at === null ? undefined : at}
        data-loose={at === null ? '' : undefined}
        data-calls={(folder ? folderSummary(item.rows, quiet).calls : item.calls) ? '' : undefined}
      >
        {folder ? (
          <Folder item={item} quiet={quiet} here={open !== null && item.folder.projects.includes(open)} open={opened?.folder.id === id} />
        ) : (
          <Project row={item} open={item.project === open} />
        )}
        {digit !== null && <span className="rail__digit">{digit}</span>}
      </li>
    )
  }

  const rename = (folder: ProjectFolder) => (name: string | null) => change(applyMove(entries, { kind: 'name', folder: folder.id, name }, ''))
  const cardProps = (item: RailFolderItem) => ({
    item,
    open,
    digits: card.card!.keyed ? keyDigits : digits,
    focus: card.card!.focus,
    onEdit: card.pin,
    onName: rename(item.folder),
    // A list that scrolls itself under a drag must not take the card along (`keepBeside`).
    onClose: () => {
      if (!busyDrag.current) card.close()
    },
    onChosen: card.close,
    handlers: { onPointerEnter: card.keep, onPointerLeave: card.pointAway },
  })

  return (
    <>
      <ul
        ref={list}
        className={drag === null ? 'rail__list' : 'rail__list rail__list--dragging'}
        onPointerDown={(event) => {
          setFly(null)
          onPointerDown(event)
        }}
        onClickCapture={onClickCapture}
        onClick={press}
        onKeyDown={onKeyDown}
        onScroll={() => setFly(null)}
        onPointerOver={(event) => {
          if (event.pointerType === 'mouse') flyAt(event, false)
          pointAt(event)
        }}
        onPointerLeave={(event) => {
          flyAway()
          if (event.pointerType === 'mouse') card.pointAway()
        }}
        onFocus={(event) => event.target.matches(':focus-visible') && flyAt(event, true)}
        onBlur={flyAway}
      >
        {groups.main.map((item, at) => place(item, at))}
        <Group name="quiet" icon={<AnchorIcon />} label={t.rail.quiet} tip={t.rail.quietTip} rows={groups.quiet} open={quietOpen} onToggle={setQuietOpen} item={(row) => place(row, null)} />
        <Group name="tests" icon={<FlaskIcon />} label={t.rail.tests} tip={t.rail.testsTip} rows={groups.test} open={testsOpen} onToggle={setTestsOpen} item={(row) => place(row, null)} />
      </ul>
      {/* Before `OrderGlide`: it measures where the rows end up, with nothing moved. */}
      <Settle drag={drag} settle={settle} />
      <OrderGlide list={list} order={`${main.join(' ')} ${drag === null}`} />
      <RailEdges list={list} folded={folded} watch={`${order.join(' ')} ${main.length} ${quietOpen} ${testsOpen} ${rows.map((row) => (row.calls ? 1 : 0)).join('')}`} />
      {flown !== undefined && (
        <div className="rail__fly" style={{ top: fly!.top }} inert={fly!.inert} onPointerEnter={() => window.clearTimeout(closing.current)} onPointerLeave={flyAway}>
          <RailRow row={flown} open={false} />
        </div>
      )}
      {/* The card and the sheet are the list's own places: a press, a drag and a key in them go the same way. */}
      {opened !== undefined && (
        <div className="rail__opened" onPointerDown={onPointerDown} onClickCapture={onClickCapture} onKeyDown={onKeyDown} onPointerOver={pointAt}>
          {phone ? <FolderSheet {...cardProps(opened)} /> : <FolderCard {...cardProps(opened)} folded={folded} anchor={() => nav.current?.querySelector(`[data-folder-key="${opened.folder.id}"]`) ?? null} />}
        </div>
      )}
      {drag !== null && <Ghost drag={drag} ghostRef={ghostRef} byProject={byProject} folders={groups.main.filter(isFolder)} quiet={quiet} />}
      <RailKeys
        onDigits={(next) => {
          setDigits(next)
          onHold?.('keys', next !== null)
        }}
        onPick={(index, labels) => {
          if (opened !== undefined) {
            const row = opened.rows[index]
            if (row !== undefined) {
              card.close()
              navigate(projectPath(row.project))
            }
            return false
          }
          const item = groups.main[index]
          if (item === undefined) return false
          if (!isFolder(item)) {
            navigate(projectPath(item.project))
            return false
          }
          setKeyDigits(labels)
          card.open(item.folder.id, { pinned: true, keyed: true })
          return true
        }}
        onRelease={() => {
          if (card.card?.keyed === true) card.close()
        }}
      />
    </>
  )
}

interface GhostProps {
  drag: RailDrag
  ghostRef: (element: HTMLElement | null) => void
  byProject: Map<string, Row>
  folders: RailFolderItem[]
  quiet: readonly string[]
}

/** What is carried, over everything, looking like the place it is over: a tile on the folded list, else a row. */
function Ghost({ drag, ghostRef, byProject, folders, quiet }: GhostProps) {
  const { source, as, width } = drag
  const folder = source.project === null ? folders.find((item) => item.folder.id === source.id) : undefined
  const row = source.project === null ? undefined : byProject.get(source.project)
  const Project = as === 'tile' ? RailTile : RailRow
  const Folder = as === 'tile' ? FolderTile : FolderRow
  return (
    <div ref={ghostRef} className={`rail-ghost rail-ghost--${as}`} popover="manual" style={as === 'row' ? { width } : undefined} aria-hidden="true" inert>
      {folder !== undefined ? <Folder item={folder} quiet={quiet} here={false} open={false} /> : row !== undefined && <Project row={row} open={false} />}
    </div>
  )
}

/** Once a drag is over and the list drawn anew, takes back what the drag moved. */
function Settle({ drag, settle }: { drag: RailDrag | null; settle: () => void }) {
  useLayoutEffect(() => {
    if (drag === null) settle()
  }, [drag])
  return null
}

const rowIn = (list: HTMLElement | null, id: string) => [...(list?.querySelectorAll<HTMLElement>('[data-glide]') ?? [])].find((row) => row.dataset.glide === id)

interface GroupProps {
  name: string
  icon: ReactNode
  label: string
  tip: string
  rows: Row[]
  open: boolean
  onToggle: (open: boolean) => void
  item: (row: Row) => ReactNode
}

/** A folded line at the end of the list with the projects under it; none — no line. */
function Group({ name, icon, label, tip, rows, open, onToggle, item }: GroupProps) {
  if (rows.length === 0) return null
  const id = `rail-${name}`
  const calls = rows.some((row) => row.calls)
  return (
    <>
      <li className="rail__group">
        <FoldToggle className="rail__fold" aria-expanded={open} aria-controls={id} aria-label={`${label}, ${rows.length}`} title={tip} onClick={() => onToggle(!open)}>
          <span className="rail__kind">{icon}</span>
          <span className="rail__word">{label}</span>
          <span className={calls ? 'count-badge chats-badge--waiting' : 'count-badge'}>{rows.length}</span>
        </FoldToggle>
      </li>
      <FoldBody as="li" id={id} open={open}>
        <ul className="rail__rows">{rows.map((row) => item(row))}</ul>
      </FoldBody>
    </>
  )
}

/** The test projects' fold is `showTests.home`, kept by the service; a press shows at once. */
function useTestsOpen(send: Props['send']): [open: boolean, setOpen: (open: boolean) => void] {
  const served = useLivePart((state) => state?.showTests.home ?? false)
  const [pressed, setPressed] = useState<boolean | null>(null)
  useEffect(() => setPressed(null), [served])
  const toggle = (on: boolean) => {
    setPressed(on)
    void send('view/tests', { page: 'home', on }).then((taken) => taken || setPressed(null))
  }
  return [pressed ?? served, toggle]
}
