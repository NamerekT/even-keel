import { memo, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useMatch } from 'react-router'
import { say, t } from '../i18n/index.js'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { useNarrow } from '../layout/useNarrow.js'
import { useLivePart } from '../live/context.js'
import { machineProjects } from '../machineView.js'
import { AddProjectLink } from '../pages/SetupAsk.js'
import { SETUP } from '../pages/setupSteps.js'
import { dragShift, moveItem } from '../ui/drag.js'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { AnchorIcon, FlaskIcon, LockIcon, LockOpenIcon, PlusIcon, SidebarIcon } from '../ui/icons.js'
import { stillMotion } from '../ui/landing.js'
import { OrderGlide } from '../ui/OrderGlide.js'
import { RailEdges } from './RailEdges.js'
import { liftedNext, useQuietOpen, useRailFold, useRailLock } from './railFold.js'
import { RailKeys } from './RailKeys.js'
import { readRail } from './railRead.js'
import { RAIL_FOLDED, RAIL_OPEN, setRailWidth } from './railRoom.js'
import { RailRow, RailTile } from './RailRow.js'
import { railGroups, type RailRow as Row, type RailView } from './railRows.js'
import { useRailSlide, type Hold } from './railSlide.js'
import { useRailDrag } from './useRailDrag.js'
import { useRailCommand, useRailOrder } from './useRailOrder.js'
import './rail.css'

const SKELETONS = 8
/** How long the full row beside a tile waits for the pointer to come to it. */
const FLY_CLOSE_MS = 150

/** The list of every project at the left of the page (`docs/web/rail.md`); a phone and the first run have none. */
export const Rail = memo(function Rail() {
  const narrow = useNarrow()
  const setup = useMatch(SETUP) !== null
  return narrow || setup ? null : <RailBody />
})

function RailBody() {
  const view = useLivePart(readRail)
  const [folded, fold] = useRailFold()
  const [chosen, hovers, choose] = useRailLock()
  // An empty list holds the only "Add project", so it never goes away.
  const lockable = hovers && view?.rows.length !== 0
  const locked = !lockable || chosen
  const zone = useRef<HTMLDivElement>(null)
  const { out, hold, focus } = useRailSlide(locked, zone)
  // An unlocked list lies over the page and takes none of its width.
  const width = folded ? RAIL_FOLDED : RAIL_OPEN
  useLayoutEffect(() => setRailWidth(locked ? width : 0), [locked, width])
  useLayoutEffect(() => () => setRailWidth(0), [])

  const { send, failure } = useRailCommand()
  const [over, setOver] = useState(false)
  const classes = ['rail', folded && 'rail--folded', !locked && 'rail--loose', !out && 'rail--away']
  return (
    <div ref={zone} className="rail-zone" {...focus}>
      {!locked && (
        <div className="rail-edge" aria-hidden="true">
          {!out && view?.rows.some((row) => row.calls) && <i className="rail-edge__mark" />}
        </div>
      )}
      <nav className={classes.filter(Boolean).join(' ')} style={{ width }} aria-label={t.rail.label} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
        {view === null ? <Skeleton /> : <RailList view={view} folded={folded} over={over && out} send={send} onHold={hold} />}
        {failure !== null && (
          <p className="notice notice--error rail__failure" role="alert">
            {say(failure)}
          </p>
        )}
        <div className="rail__foot">
          <AddProject />
          <span className="rail__keep">
            {lockable && (
              <button type="button" className="icon-button rail__lock" aria-pressed={locked} aria-label={t.rail.lock} title={locked ? t.rail.lockedTip : t.rail.looseTip} onClick={() => choose(!locked)}>
                {locked ? <LockIcon /> : <LockOpenIcon />}
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-expanded={!folded}
              aria-label={folded ? t.rail.unfold : t.rail.fold}
              title={folded ? t.rail.unfold : t.rail.fold}
              onClick={() => fold(!folded)}
            >
              <SidebarIcon />
            </button>
          </span>
        </div>
      </nav>
    </div>
  )
}

/** The same list as a page of its own: a phone's screen with no project picked. */
export function RailPage() {
  const view = useLivePart(readRail)
  const { send, failure } = useRailCommand()
  return (
    <nav className="rail rail--page" aria-label={t.rail.label}>
      {view === null ? <Skeleton /> : <RailList view={view} folded={false} over={false} send={send} />}
      {failure !== null && (
        <p className="notice notice--error rail__failure" role="alert">
          {say(failure)}
        </p>
      )}
      <div className="rail__foot">
        <AddProject />
      </div>
    </nav>
  )
}

function Skeleton() {
  return (
    <ul className="rail__list" aria-hidden="true">
      {Array.from({ length: SKELETONS }, (_, index) => (
        <li key={index} className="rail-skeleton" />
      ))}
    </ul>
  )
}

/** Apart from the rail: whether the setup is done is read off the whole state. */
function AddProject() {
  const state = useLivePart((each) => each)
  if (state === null) return <span />
  return (
    <AddProjectLink state={state} className="rail__add" label={t.rail.add}>
      <PlusIcon />
      <span className="rail__word">{t.rail.add}</span>
    </AddProjectLink>
  )
}

interface Fly {
  project: string
  top: number
  /** Opened by the keyboard: read, not reached by Tab. */
  inert: boolean
}

interface ListProps {
  view: RailView
  folded: boolean
  over: boolean
  send: ReturnType<typeof useRailCommand>['send']
  /** What of the list keeps an unlocked rail out. */
  onHold?: (what: Hold, on: boolean) => void
}

function RailList({ view, folded, over, send, onHold }: ListProps) {
  const list = useRef<HTMLUListElement>(null)
  const open = useMatch('/p/:id')?.params.id ?? null
  const machines = useMachineFilter()
  const [quietOpen, setQuietOpen] = useQuietOpen()
  const [testsOpen, setTestsOpen] = useTestsOpen(send)
  const [digits, setDigits] = useState<readonly (string | null)[] | null>(null)
  const [fly, setFly] = useState<Fly | null>(null)
  const closing = useRef<number | undefined>(undefined)

  const [order, move] = useRailOrder(view.rows.map((row) => row.project), send)
  const byProject = new Map(view.rows.map((row) => [row.project, row]))
  const rows = order.map((project) => byProject.get(project)!)

  // Under the pointer the parts of the list stand as they were: no row leaves from under it.
  const kept = useRef<{ quiet: readonly string[]; lifted: string[] }>({ quiet: view.quiet, lifted: [] })
  if (!over) kept.current.quiet = view.quiet
  const { quiet } = kept.current
  const openRow = open === null ? undefined : byProject.get(open)
  const hidden = openRow !== undefined && (openRow.test ? !testsOpen : quiet.includes(openRow.project) && !quietOpen)
  kept.current.lifted = liftedNext(kept.current.lifted, { over, open, hidden })
  const groups = railGroups(rows, quiet, kept.current.lifted)
  const main = groups.main.map((row) => row.project)

  const refocus = useRef<string | null>(null)
  const { drag, onPointerDown, onClickCapture } = useRailDrag(list, main, (from, to) => {
    if (from !== to) move(moveItem(main, from, to))
  })
  const dragging = drag !== null
  useLayoutEffect(() => {
    onHold?.('drag', dragging)
    return () => onHold?.('drag', false)
  }, [dragging, onHold])
  useLayoutEffect(() => {
    if (refocus.current === null) return
    rowIn(list.current, refocus.current)?.querySelector<HTMLElement>('[data-press-key]')?.focus()
    refocus.current = null
  })
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const project = (event.target as Element).closest<HTMLElement>('li[data-main]')?.dataset.glide
    const from = project === undefined ? -1 : main.indexOf(project)
    if (from < 0) return
    event.preventDefault()
    const to = from + (event.key === 'ArrowUp' ? -1 : 1)
    if (to < 0 || to >= main.length) return
    refocus.current = project!
    move(moveItem(main, from, to))
  }

  // A project opened from elsewhere (the search, a hotkey) comes into sight.
  useEffect(() => {
    if (open !== null) rowIn(list.current, open)?.scrollIntoView({ block: 'nearest', behavior: stillMotion() ? 'auto' : 'smooth' })
  }, [open])

  const flyAt = (event: PointerEvent | FocusEvent, inert: boolean) => {
    if (!folded || drag !== null || !(event.target instanceof Element)) return
    const item = event.target.closest<HTMLElement>('li[data-glide]')
    if (item === null) return
    window.clearTimeout(closing.current)
    const top = item.getBoundingClientRect().top - list.current!.parentElement!.getBoundingClientRect().top
    if (fly?.project !== item.dataset.glide) setFly({ project: item.dataset.glide!, top, inert })
  }
  const flyAway = () => {
    window.clearTimeout(closing.current)
    closing.current = window.setTimeout(() => setFly(null), FLY_CLOSE_MS)
  }
  useEffect(() => () => window.clearTimeout(closing.current), [])
  const flown = fly !== null && folded && drag === null ? byProject.get(fly.project) : undefined

  const picked = machines.selected
  const here = picked === null ? null : new Set(machineProjects(machines.cards, order, picked.id))
  const Project = folded ? RailTile : RailRow
  const item = (row: Row, index: number | null) => {
    const held = drag !== null && drag.id === row.project
    const classes = ['rail__item', here !== null && !here.has(row.project) && !row.calls && 'rail__item--away', held && 'rail__item--held']
    const shift = drag === null || index === null || held ? 0 : dragShift(index, drag.from, drag.to, drag.step)
    const digit = index === null ? null : (digits?.[index] ?? null)
    return (
      <li
        key={row.project}
        className={classes.filter(Boolean).join(' ')}
        data-glide={row.project}
        data-main={index === null ? undefined : ''}
        data-calls={row.calls ? '' : undefined}
        style={shift === 0 ? undefined : { translate: `0 ${shift}px` }}
      >
        <Project row={row} open={row.project === open} />
        {digit !== null && <span className="rail__digit">{digit}</span>}
      </li>
    )
  }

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
        onKeyDown={onKeyDown}
        onScroll={() => setFly(null)}
        onPointerOver={(event) => event.pointerType === 'mouse' && flyAt(event, false)}
        onPointerLeave={flyAway}
        onFocus={(event) => event.target.matches(':focus-visible') && flyAt(event, true)}
        onBlur={flyAway}
      >
        {groups.main.map((row, index) => item(row, index))}
        <Group name="quiet" icon={<AnchorIcon />} label={t.rail.quiet} tip={t.rail.quietTip} rows={groups.quiet} open={quietOpen} onToggle={setQuietOpen} item={item} />
        <Group name="tests" icon={<FlaskIcon />} label={t.rail.tests} tip={t.rail.testsTip} rows={groups.test} open={testsOpen} onToggle={setTestsOpen} item={item} />
      </ul>
      <OrderGlide list={list} order={`${main.join(' ')} ${drag === null}`} />
      <RailEdges list={list} folded={folded} watch={`${order.join(' ')} ${main.length} ${quietOpen} ${testsOpen} ${rows.map((row) => (row.calls ? 1 : 0)).join('')}`} />
      {flown !== undefined && (
        <div className="rail__fly" style={{ top: fly!.top }} inert={fly!.inert} onPointerEnter={() => window.clearTimeout(closing.current)} onPointerLeave={flyAway}>
          <RailRow row={flown} open={false} />
        </div>
      )}
      <RailKeys
        projects={main}
        onDigits={(next) => {
          setDigits(next)
          onHold?.('keys', next !== null)
        }}
      />
    </>
  )
}

const rowIn = (list: HTMLElement | null, project: string) => [...(list?.querySelectorAll<HTMLElement>('[data-glide]') ?? [])].find((row) => row.dataset.glide === project)

interface GroupProps {
  name: string
  icon: ReactNode
  label: string
  tip: string
  rows: Row[]
  open: boolean
  onToggle: (open: boolean) => void
  item: (row: Row, index: null) => ReactNode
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
        <ul className="rail__rows">{rows.map((row) => item(row, null))}</ul>
      </FoldBody>
    </>
  )
}

/** The test projects' fold is `showTests.home`, kept by the service; a press shows at once. */
function useTestsOpen(send: ListProps['send']): [open: boolean, setOpen: (open: boolean) => void] {
  const served = useLivePart((state) => state?.showTests.home ?? false)
  const [pressed, setPressed] = useState<boolean | null>(null)
  useEffect(() => setPressed(null), [served])
  const toggle = (on: boolean) => {
    setPressed(on)
    void send('view/tests', { page: 'home', on }).then((taken) => taken || setPressed(null))
  }
  return [pressed ?? served, toggle]
}
