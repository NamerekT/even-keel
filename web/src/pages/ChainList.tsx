import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { isOwnName } from '../../../src/chain/fix.js'
import type { ContextScale } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { chainRefusal } from '../chainRefusal.js'
import { blockMetered, type ChainBlock, type Ghost, type ReadyButton, type TaskLinks } from '../state.js'
import { archiveView } from '../ui/archive.js'
import { ListFoot } from '../ui/ListFoot.js'
import { usePageSize } from '../ui/pageSize.js'
import { inOrder, underWayFirst, withOrder } from '../ui/chainOrder.js'
import { isStopName, isTaskRow, placeAfter, regrouped, stopGaps, stopIdOf, stopMoves, taskNumbers } from '../ui/chainStops.js'
import { Lamp } from '../ui/Lamp.js'
import { landingIndex, revealElement } from '../ui/landing.js'
import { railsOf, tiersOf, type Rail, type Tier } from '../ui/look.js'
import { rowLinkSearch } from '../parents.js'
import { milestoneView, type EmptyMilestones, type Section } from '../ui/milestones.js'
import { chainPlace, looseGhost, takesGhost, type MilestoneRules } from '../ui/addGhost.js'
import { AddGhost } from './AddGhost.js'
import { placeLeaving, type Mark, type Motion, type Slot } from '../ui/motion.js'
import { firstGroup, type GroupTone } from '../ui/runningGroup.js'
import { useRowGlide } from './useRowGlide.js'
import { useRowSizes } from './useRowSizes.js'
import { droppedOrder, milestonePage, staysInView, stepsTo, type MilestonePage } from '../ui/chainPage.js'
import { relatives } from '../ui/reorder.js'
import './chain.css'
import { ChangelogButton } from './ChangelogDialog.js'
import { ChainArchive } from './ChainArchive.js'
import { Block, type Relation } from './ChainRow.js'
import { AddAction, StopChooser, StopGap, StopRow } from './ChainStop.js'
import { Divider, HiddenCount } from './ChainDivider.js'
import type { Arrival } from './useArrival.js'
import { useLockedEntry } from './useLockedEntry.js'
import { useChainDrag, type ChainDrag, type Landing } from './useChainDrag.js'
import { useChainMotion, useSwitched } from './useChainMotion.js'
import { useGhostSections, useMilestoneFold, useMoreRows } from './useFolds.js'
import { useKeptScroll } from './useKeptScroll.js'
import { useRevealed } from './useRevealed.js'
import { useStopChoice } from './useStopChoice.js'
import { useStopSlide } from './useStopSlide.js'
import type { ArchivePages } from './useArchivePages.js'
import { Bracket } from '../ui/Bracket.js'

/** How long the ghost takes to grow open or fold shut. */
const GHOST_MS = 250
const NO_MEMBERS: readonly string[] = []
const NO_GAPS: ReturnType<typeof stopGaps> = new Map()

/** Where the choice of a new stop is open: the gap above a row, or the end of a section. */
const gapKey = (row: string) => `gap:${row}`
const endKey = (section: number) => `end:${section}`

interface Props {
  project: string
  chain: ChainBlock[]
  scale: ContextScale
  focus: string
  /** A backlog task shown at the place it would take in the chain. */
  ghost: Ghost | null
  arrival: Arrival | null
  incoming: string | null
  links: (task: string) => TaskLinks
  /** The "Move to Todo" button of a locked blocker, `null` for none. */
  ready: (block: ChainBlock) => ReadyButton | null
  /** The ghost and the arrival of a locked blocker its button puts into the chain, as `useArrival` gives them; none — no ghost. */
  entry?: Entry
  /** The task has the "To the backlog" button. */
  unready: (block: ChainBlock) => boolean
  onCard: (task: string) => void
  /** The built-in tracker's add ghosts (BTN-770); `null` — the project is on another tracker. */
  adding?: Adding | null
  /** Stop blocks can be put into this chain (BTN-980); those it has are rows of `chain` (`withStops`). */
  stoppable?: boolean
  /** The feed's view switch, at the right of its top row (BTN-1041). */
  switcher?: ReactNode
  /** The address search a row's link keeps, so a row of the parents view opens its panel there. */
  rowSearch?: string
  /**
   * The project's older closed tasks from the server (BTN-1445); none — the chain holds its whole archive, as the parents
   * view does (BTN-1971): the server's pages are closed tasks of every kind.
   */
  past?: ArchivePages
  /** The machine the chain is filtered to; `undefined` — all machines. A switch of it is no motion of the chain (BTN-1577). */
  machine?: string
}

export interface Entry {
  point: (task: string | null) => void
  move: (task: string, title: string, locked: boolean) => void
  settle: (task: string) => void
}

export interface Adding {
  rules: MilestoneRules
  /** The project's milestones no task carries: empty groups, each with its ghost. */
  empty: EmptyMilestones
  /** The chain runs: the ghost's tip says the new task is taken in its turn. */
  running: boolean
}

const NO_MARKS: ReadonlyMap<Mark, number> = new Map()

interface Relatives {
  blockers: ReadonlySet<string>
  dependents: ReadonlySet<string>
}

export function ChainList(props: Props) {
  const { project, chain, scale, focus, ghost: aimed, arrival, incoming, links, ready, entry, unready, onCard, adding = null, stoppable = false, switcher, rowSearch, past, machine } = props
  const { ghost, leaving } = useLingering(aimed, chain)
  /** The ghost is a locked blocker's: its row stays in the chain beside it and its button is under the cursor. */
  const lockedAim = aimed !== null && chain.some((block) => block.id === aimed.id && block.locked)
  const stands = (block: ChainBlock) => block.id === ghost?.id && !block.locked && !block.open
  /** How a milestone's long list is cut: a stop and a row that asks for attention never hide. */
  const pageRules = (size: number, focus: string) => ({ size, focus, keeps: (block: ChainBlock) => block.stop !== undefined || staysInView(block), counts: (block: ChainBlock) => !stands(block) })
  /** How many rows of the archive the presses opened. */
  const [asked, setAsked] = useState(0)
  /** The archive's last press or fold: rows that come for an earlier one open nothing. */
  const unfolding = useRef(0)
  /** The presses of each milestone's "N more" button, by milestone; a fold of the milestone forgets them. */
  const [more, setMore] = useState<ReadonlyMap<string, number>>(new Map())
  const [collapses, setCollapses] = useState(0)
  const command = useCommand()
  // A drop's refusal is a toast in sight (BTN-1644), not the band under the list's last row the row buttons' errors take.
  const ordering = useCommand()
  const { send, failure } = command
  const sending = command.sending || ordering.sending
  const location = useLocation()
  const navigate = useNavigate()
  // A row's link keeps the page's query, the machine of the view with it (BTN-1575).
  const linkSearch = rowLinkSearch(location.search, rowSearch)
  const [pending, setPending] = useState<string[] | null>(null)
  const served = openIds(chain).join(',')
  useEffect(() => setPending(null), [served])

  const milestones = new Map(chain.map((block) => [block.id, block.milestone]))
  const milestoneOf = (row: string) => milestones.get(row) ?? null
  const ordered = pending === null ? underWayFirst(chain) : regrouped(withOrder(chain, pending), milestoneOf)
  const target = ghost?.id ?? arrival?.id ?? focus
  /** The rows of one portion of the long lists (BTN-2795). */
  const portion = usePageSize()
  const archive = archiveView(withGhost(ordered, ghost), asked, target, past?.older, portion)
  /** Opens one portion more of the archive, asking the server first for those the page does not have (BTN-1445). */
  const unfold = (button: 'open' | 'more') => {
    const count = archive.shown + portion
    const missing = Math.min(count, archive.shown + archive.hidden) - archive.loaded
    const press = ++unfolding.current
    const came = past?.press(missing, button)
    if (came === undefined || missing <= 0) setAsked(count)
    else void came.then(() => press === unfolding.current && setAsked(count))
  }
  // The next rows come before the press that shows them (BTN-2111); the feed itself refuses a call too many.
  const short = archive.shown > 0 && archive.loaded - archive.shown <= portion && (past?.older.left ?? 0) > 0
  const unknown = focus !== '' && !ordered.some((block) => block.id === focus)
  useEffect(() => {
    if (unknown) past?.seek(focus)
    if (short) past?.ahead()
  })
  const empty = adding?.empty
  const { view, settled, reveal, fold: keepRevealed } = useRevealed({
    blocks: archive.visible,
    ghost: stands,
    target,
    held: arrival?.id ?? focus,
    arriving: arrival !== null,
    empty,
  })
  // A ghost or an arrival behind a milestone's button stays there: only the address's focus (BTN-1188) and the arrival
  // the person asked to see (BTN-2257) open the page.
  const sought = arrival?.asked === true ? arrival.id : null
  const pages = view.sections.map((section) =>
    milestonePage(section.blocks, more.get(pageKey(section)) ?? 0, pageRules(portion, sought ?? focus)),
  )
  // The page opened for it stays open once its mark is over.
  useEffect(() => {
    const section = sought === null ? undefined : view.sections.find((each) => each.blocks.some((block) => block.id === sought))
    if (section === undefined) return
    const steps = stepsTo(section.blocks.filter((block) => !stands(block)), sought!, portion)
    setMore((current) => (steps <= (current.get(pageKey(section)) ?? 0) ? current : new Map(current).set(pageKey(section), steps)))
  }, [sought])
  const rows = pages.map((page) => [...page.head, ...page.kept])
  const blocks = rows.flat()
  const shown = new Set([...archive.archived, ...blocks].map((block) => block.id))
  const open = new Set(linkedIds(ordered))
  const numbers = taskNumbers(view.sections.flatMap((section) => section.blocks))
  const [hovered, setHovered] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  // Each view of the feed and each machine's keeps its own last frame: a switch of the view is no motion of the chain.
  const chainView = `${project}${rowSearch === undefined ? '' : `?${rowSearch}`}${machine === undefined ? '' : `@${machine}`}`
  const group = firstGroup(rows)
  const members = group?.members ?? NO_MEMBERS
  const grouped = useMemo(() => new Set(members), [members.join(',')])
  // The edge keeps its colour while the group breaks up.
  const lastTone = useRef<GroupTone>('working')
  if (group !== null) lastTone.current = group.tone
  const frameRef = useRef<HTMLDivElement>(null)
  const glide = useRef<(motion: Motion<ChainBlock>) => void>(() => {})
  useStopSlide(listRef, chainView)
  useRowSizes(listRef, chainView)
  const motion = useChainMotion(chainView, tasksOf(ordered), new Set([...shown].filter((id) => !isStopName(id))), incoming, grouped, (each) => glide.current(each))
  const switched = useSwitched(chainView)
  const real = blocks.filter((block) => !stands(block))
  const tiers = tiersOf(tasksOf(real).map((block) => ({ ...block, live: blockMetered(block) })))
  // The ghost takes the size the task will have where it lands, so the swap for the real block does not jump.
  const ghostTier = ghost === null ? 'far' : (tiersOf(tasksOf(blocks).map((block) => ({ ...block, live: blockMetered(block) }))).get(ghost.id) ?? 'far')
  const rails = railsOf(real)
  const kin = real.find((block) => block.id === hovered)?.parent ?? null
  const slots = placeLeaving(rows, motion.leaving)
  const copies = new Map(motion.leaving.toReversed().map((each) => [each.item.id, each]))

  // A locked blocker's ghost is not scrolled to: that would take its button from under the cursor; its landing is.
  const ghosted = aimed !== null && !lockedAim
  const coming = (ghosted ? aimed.id : null) ?? arrival?.id ?? null
  const lockedEntry = useLockedEntry(listRef, lockedAim ? aimed.id : null, arrival !== null && !arrival.flying ? arrival.id : null)
  useEffect(() => {
    if (coming === null) return
    const timer = setTimeout(() => {
      const element = listRef.current?.querySelector(`[data-block="${CSS.escape(coming)}"]`)
      if (element) revealElement(element)
    }, ghosted ? GHOST_MS : 0)
    return () => clearTimeout(timer)
  }, [coming, ghosted])

  const unfocus = (kept: ChainBlock[]) => {
    if (focus !== '' && !kept.some((block) => block.id === focus)) navigate({ search: location.search, hash: '' })
  }
  const collapseArchive = () => {
    unfolding.current += 1
    setAsked(0)
    unfocus(archiveView(ordered, 0, '').visible)
  }
  /** "Collapse" under the archive: back to its first portion. */
  const collapseArchiveRows = () => {
    unfolding.current += 1
    setAsked(portion)
    setCollapses((count) => count + 1)
    const first = archiveView(ordered, portion, '', past?.older, portion)
    unfocus([...first.visible, ...first.archived])
  }
  /** "Collapse" under a milestone: back to its first portion. */
  const collapseMilestone = (index: number) => {
    const section = view.sections[index]!
    const key = pageKey(section)
    setMore((current) => new Map([...current].filter(([each]) => each !== key)))
    setCollapses((count) => count + 1)
    const first = milestonePage(section.blocks, 0, pageRules(portion, ''))
    const others = rows.flatMap((each, at) => (at === index ? [] : each))
    unfocus([...archive.archived, ...others, ...first.head, ...first.kept])
  }
  const foldMilestones = (kept: number) => {
    keepRevealed(kept)
    const folded = view.sections.slice(view.fixed + kept).map(pageKey)
    setMore((current) => new Map([...current].filter(([key]) => !folded.includes(key))))
    unfocus(milestoneView(archive.visible, kept, '', empty).sections.flatMap((section) => section.blocks))
  }
  const fold = useMilestoneFold({
    listRef,
    view: chainView,
    sections: view.sections.length,
    onReveal: reveal,
    onFold: (index) => foldMilestones(index - view.fixed),
  })
  const rowsMotion = useMoreRows()
  useGhostSections(listRef)

  const dropped = useRef<string | null>(null)
  const { drag, landing, settling, dropped: justDropped, movable, held, carried, afterDrop } = useChainDrag({
    listRef,
    blocks,
    disabled: sending,
    onDrop: (order, moved) => {
      const full = droppedOrder(openIds(ordered), order, moved)
      const tasks = full.filter((id) => !isStopName(id))
      const stops = stopMoves(openIds(ordered), full, milestoneOf)
      const kept = tasks.join() === openIds(ordered).filter((id) => !isStopName(id)).join()
      // Two stops that swapped with no task between them: nothing the chain would see.
      if (kept && stops.length === 0) return
      setPending(full)
      dropped.current = isStopName(moved) ? t.chain.stops.stop : moved
      chainRefusal.set(null)
      const sent = kept
        ? ordering.send('chain/stop/move', { project, ...stops[0] })
        : ordering.send('chain/order', { project, order: tasks, ...(stops.length > 0 && { stops }) })
      void sent.then((ok) => ok || afterDrop(() => setPending(null)))
    },
  })
  useEffect(() => {
    if (ordering.failure !== null && dropped.current !== null) chainRefusal.set({ task: dropped.current, notice: ordering.failure })
  }, [ordering.failure])
  useRowGlide(listRef, frameRef, members, glide, chainView, held, carried)
  const keptScroll = useKeptScroll(chainView, collapses)

  const gaps = stoppable ? stopGaps(ordered) : NO_GAPS
  const choice = useStopChoice(project, chain, shown)
  const chooser = (lines: Rail[], stop?: ChainBlock) => (
    <StopChooser key="stop-choice" row={stop?.id} rails={lines} until={stop?.stop!.until} onPut={choice.put} onCancel={choice.close} />
  )
  // The family lines that run on past a row's edge, for the choice standing there.
  const linesPast = (row: string | undefined, edge: 'start' | 'end'): Rail[] =>
    (rails.get(row ?? '') ?? []).flatMap((rail) => (rail.part === edge ? [] : [{ ...rail, part: 'pass' }]))

  const selected = relativesOf(blocks, focus)
  const pointed = relativesOf(blocks, hovered)

  return (
    <div className="chain" style={{ '--key-chars': keyChars([...tasksOf(ordered), ...archive.archived]) } as CSSProperties}>
      {keptScroll}
      <ChainArchive
        archive={archive}
        switcher={switcher}
        bump={motion.bump ?? undefined}
        focus={focus}
        rowSearch={linkSearch}
        busy={past?.busy ?? null}
        onOpen={() => unfold('open')}
        onMore={() => unfold('more')}
        onFold={collapseArchive}
        portion={portion}
        onCollapse={collapseArchiveRows}
      />
      {motion.quiet && (
        <p className="chain__away" role="status">
          {t.chain.away(motion.quiet)}
        </p>
      )}
      <div ref={listRef} className={listClass(drag, landing, settling, choice.at !== null)} style={{ '--group-edge': `var(--lamp-${lastTone.current})` } as CSSProperties}>
        <div ref={frameRef} className="chain__group" aria-hidden="true">
          <span className="chain__group-caption">{t.chain.underWay}</span>
        </div>
        {view.sections.map((section, index) => (
          <section key={`${index}:${section.milestone}`} className={sectionClass(index, view.fixed, settled, leaving)}>
            {view.titled && (
              <Divider
                name={section.milestone ?? t.chain.noMilestone}
                count={index === fold.folding ? <HiddenCount tasks={openCount(section, ghost)} /> : t.chain.tasks(openCount(section, ghost))}
                hidden={index === fold.folding}
                toggle={
                  index < view.fixed
                    ? undefined
                    : index === fold.folding
                      ? { expanded: false, title: t.chain.nextMilestone, run: fold.unfold }
                      : { expanded: true, title: t.chain.foldMilestone, run: () => fold.fold(index) }
                }
                action={section.milestone === null || index === fold.folding ? undefined : <ChangelogButton project={project} milestone={section.milestone} />}
              />
            )}
            <ol className="chain__blocks" inert={fold.folding !== null && index >= fold.folding}>
              {withButton(slots[index]!, pages[index]!).map((slot) => {
                if (slot === 'more') {
                  return (
                    <MoreRows
                      key="more"
                      page={pages[index]!}
                      shown={rows[index]!.length}
                      onMore={(button) => {
                        rowsMotion.press(button)
                        setMore((current) => pressed(current, section, pages[index]!.steps))
                      }}
                      onCollapse={() => collapseMilestone(index)}
                    />
                  )
                }
                const { block } = slot
                if (block.stop !== undefined) {
                  if (choice.at === block.id) return chooser(rails.get(block.id) ?? [], block)
                  return (
                    <StopRow
                      key={block.id}
                      block={block}
                      rails={rails.get(block.id) ?? []}
                      movable={stoppable && movable(block)}
                      dragged={drag?.id === block.id}
                      dropped={block.id === justDropped}
                      offset={landing?.id === block.id ? landing.offset : drag?.offsets.get(block.id)}
                      onTime={sending ? undefined : () => choice.time(block)}
                      onRemove={sending ? undefined : () => void send('chain/stop/remove', { project, id: stopIdOf(block.id) })}
                    />
                  )
                }
                const row = slot.leaving ? (
                  <LeavingBlock
                    key={`leaving:${block.id}`}
                    block={block}
                    archived={copies.get(block.id)?.archived === true}
                    beat={copies.get(block.id)?.beat ?? 0}
                  />
                ) : stands(block) ? (
                  // In a milestone open only for the ghost the section folds, with the ghost whole in it.
                  <GhostBlock key={`ghost:${block.id}`} block={block} tier={ghostTier} leaving={leaving && index < settled} />
                ) : (
                  <Block
                    key={block.id}
                    project={project}
                    block={block}
                    search={linkSearch}
                    number={numbers.get(block.id)}
                    waits={block.blockedBy.filter((id) => open.has(id))}
                    links={links(block.id)}
                    scale={scale}
                    tier={tiers.get(block.id) ?? 'near'}
                    rails={rails.get(block.id) ?? []}
                    kin={kin !== null && block.parent === kin}
                    marks={motion.marks.get(block.id) ?? NO_MARKS}
                    grouped={!grouped.has(block.id) ? null : block.id === members[0] ? 'first' : 'inner'}
                    still={switched}
                    focused={block.id === focus}
                    movable={movable(block)}
                    relation={relationOf(block.id, drag, selected, pointed)}
                    dropped={block.id === justDropped}
                    arrival={arrival?.id === block.id ? arrival : null}
                    offset={landing?.id === block.id ? landing.offset : drag?.offsets.get(block.id)}
                    onHover={(inside) => setHovered((current) => (inside ? block.id : current === block.id ? null : current))}
                    onDismiss={sending ? undefined : () => void send('chain/dismiss', { project, task: block.id })}
                    onReassign={sending ? undefined : () => void send('chain/reassign', { project, task: block.id })}
                    ready={block.locked ? ready(block) : null}
                    onReady={sending ? undefined : () => {
                      if (entry !== undefined) {
                        lockedEntry.press(block.id)
                        // The button goes with the lock: the press holds the ghost till the landing, the pointer no longer.
                        entry.point(null)
                        entry.move(block.id, block.title ?? block.id, true)
                      }
                      void send('task/ready', { task: block.id }).then(() => entry?.settle(block.id))
                    }}
                    onAim={entry === undefined ? undefined : (on) => {
                      lockedEntry.aim(on ? block.id : null)
                      entry.point(on ? block.id : null)
                    }}
                    onUnready={!unready(block) ? null : sending ? undefined : () => void send('task/unready', { task: block.id })}
                    onCard={onCard}
                  />
                )
                const gap = slot.leaving ? undefined : gaps.get(block.id)
                // Always wrapped: a gap that comes or goes must not mount the row anew.
                return (
                  <Fragment key={row.key}>
                    {gap !== undefined &&
                      (choice.at === gapKey(block.id) ? chooser(linesPast(block.id, 'start')) : <StopGap onOpen={() => choice.open(gapKey(block.id), gap)} />)}
                    {row}
                  </Fragment>
                )
              })}
              {choice.at === endKey(index) && chooser(linesPast(section.blocks.at(-1)?.id, 'end'))}
              {index < settled && (ghostOf(section, adding) || (stoppable && endsInTask(section))) && (
                <li className="chain__add">
                  {ghostOf(section, adding) && (
                    <AddGhost
                      project={project}
                      place={chainPlace(section.milestone)}
                      label={section.milestone === null ? t.chain.add.task : t.chain.add.toMilestone(section.milestone)}
                      tip={adding?.running === true ? t.chain.add.queued : null}
                      onCard={onCard}
                    />
                  )}
                  {stoppable && endsInTask(section) && (
                    <AddAction
                      alone={!ghostOf(section, adding)}
                      onOpen={() => choice.open(endKey(index), placeAfter(openIds(ordered), section.blocks.findLast(isTaskRow)!.id, milestoneOf))}
                    />
                  )}
                </li>
              )}
              {section.blocks.some((block) => block.locked) && (
                <Bracket blockers=".block--locked" moves={drag?.offsets ?? null} settling={landing !== null || settling || justDropped !== null} />
              )}
            </ol>
          </section>
        ))}
      </div>
      {adding !== null && looseGhost(view.sections, adding.rules) && (
        <div className="chain__loose">
          <AddGhost
            project={project}
            place={chainPlace(null)}
            label={t.chain.add.task}
            tip={adding.running ? t.chain.add.queued : null}
            invite={!view.sections.some((section) => section.blocks.some((block) => block.open))}
            onCard={onCard}
          />
        </div>
      )}
      {view.next !== null && (
        <Divider
          name={view.next.milestone ?? t.chain.noMilestone}
          count={<HiddenCount tasks={openCount(view.next, ghost)} />}
          hidden
          toggle={{ expanded: false, title: t.chain.nextMilestone, run: fold.reveal }}
        />
      )}
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </div>
  )
}

/** The milestone a section's "N more" presses are kept under. */
function pageKey(section: Section<ChainBlock>): string {
  return section.milestone ?? ''
}

/** One press more than what shows, which a focused row may have opened past the presses made. */
function pressed(more: ReadonlyMap<string, number>, section: Section<ChainBlock>, steps: number): Map<string, number> {
  return new Map(more).set(pageKey(section), steps + 1)
}

/** The section's slots with the block of its long list after the last row of its head, above the rows kept past the cut. */
function withButton(slots: Slot<ChainBlock>[], page: MilestonePage<ChainBlock>): (Slot<ChainBlock> | 'more')[] {
  if (page.hidden === 0 && !page.collapsible) return slots
  const kept = new Set(page.kept.map((block) => block.id))
  const cut = slots.findIndex((slot) => !slot.leaving && kept.has(slot.block.id))
  const at = cut < 0 ? slots.length : cut
  return [...slots.slice(0, at), 'more', ...slots.slice(at)]
}

/** A row of the chain's width under a long milestone's rows (BTN-1188, BTN-2795). */
function MoreRows({ page, shown, onMore, onCollapse }: { page: MilestonePage<ChainBlock>; shown: number; onMore: (button: HTMLElement) => void; onCollapse: () => void }) {
  return (
    <li className="chain__page">
      <ListFoot shown={shown} next={page.next} collapsible={page.collapsible} tip={t.listFoot.hidden(page.hidden)} onMore={onMore} onCollapse={onCollapse} />
    </li>
  )
}

function openCount(section: Section<ChainBlock>, ghost: Ghost | null): number {
  return section.blocks.filter((block) => !block.locked && block.id !== ghost?.id && !isOwnName(block.id) && block.stop === undefined).length
}

/** The rows without the stop blocks: what is counted, sized and moved as tasks. */
function tasksOf(blocks: ChainBlock[]): ChainBlock[] {
  return blocks.filter((block) => block.stop === undefined)
}

/** A stop can go to the section's end: it has an open task, and no stop after the last one already. */
function endsInTask(section: Section<ChainBlock>): boolean {
  const last = section.blocks.findLast((block) => isTaskRow(block) || block.stop !== undefined)
  return last !== undefined && last.stop === undefined
}

function ghostOf(section: Section<ChainBlock>, adding: Adding | null): boolean {
  return adding !== null && takesGhost({ ...section, blocks: tasksOf(section.blocks) }, adding.rules)
}

/** The chain with a stand-in for the ghost at its landing place, unless the task is in the chain already other than as a locked blocker. */
function withGhost(blocks: ChainBlock[], ghost: Ghost | null): ChainBlock[] {
  if (ghost === null || blocks.some((block) => block.id === ghost.id && !block.locked)) return blocks
  const stand: ChainBlock = {
    id: ghost.id,
    title: ghost.title,
    status: null,
    stage: null,
    lamp: 'ahead',
    open: false,
    locked: false,
    blockedBy: [],
    milestone: ghost.milestone,
    after: [],
    current: false,
    skipped: false,
    question: false,
    priority: 'none',
    estimate: null,
    parent: null,
    labels: [],
    run: null,
    session: null,
    sessions: [],
    limit: null,
    start: null,
  }
  let index = landingIndex(blocks, ghost.before, ghost.id)
  // A task that comes into a stop's milestone goes above the stop.
  while (blocks[index - 1]?.stop !== undefined && blocks[index - 1]!.milestone === ghost.milestone) index--
  // A locked blocker's stand joins the section of the task it stands before, as the locked rows do: its own milestone would split that section.
  if (blocks.some((block) => block.id === ghost.id)) stand.milestone = blocks[index]?.milestone ?? ghost.milestone
  return [...blocks.slice(0, index), stand, ...blocks.slice(index)]
}

/** The ghost stays a moment after the pointer leaves its button, to fold shut rather than vanish. */
function useLingering(ghost: Ghost | null, chain: ChainBlock[]): { ghost: Ghost | null; leaving: boolean } {
  const [kept, setKept] = useState<Ghost | null>(null)
  if (ghost !== null && ghost.id !== kept?.id) setKept(ghost)
  const taken = kept !== null && chain.some((block) => block.id === kept.id && block.open)
  const gone = ghost === null && kept !== null && !taken
  useEffect(() => {
    if (taken) setKept(null)
    if (!gone) return
    const timer = setTimeout(() => setKept(null), GHOST_MS)
    return () => clearTimeout(timer)
  }, [gone, taken])
  return gone ? { ghost: kept, leaving: true } : { ghost, leaving: false }
}

/** Sections past `settled` are open only to show the ghost: they grow and fold with it. */
function sectionClass(index: number, fixed: number, settled: number, leaving: boolean): string {
  const classes = ['chain__section']
  if (index >= fixed) classes.push('chain__section--revealed')
  if (index >= settled) classes.push('chain__section--ghost')
  if (index >= settled && leaving) classes.push('chain__section--gone')
  return classes.join(' ')
}

function GhostBlock({ block, tier, leaving }: { block: ChainBlock; tier: Tier; leaving: boolean }) {
  return (
    <li className={`block block--ghost block--${tier}${leaving ? ' block--ghost-out' : ''}`} data-block={block.id} aria-hidden="true">
      <span className="block__number" />
      <div className="block__head">
        <Lamp lamp="ahead" />
        <span className="block__key">{block.id}</span>
      </div>
      <span className="block__divider" />
      <p className="block__title">{block.title}</p>
      <div className="block__side">
        <span className="tag">{t.chain.ghost}</span>
      </div>
    </li>
  )
}

/** The key column fits the longest key of the whole chain and its archive, folded parts too, so it does not jump on unfolding. */
function keyChars(blocks: ChainBlock[]): number {
  return Math.max(0, ...blocks.map((block) => block.id.length))
}

/** A copy of a block that left the chain, kept until it folds away: into the archive line if the task closed. */
function LeavingBlock({ block, archived, beat }: { block: ChainBlock; archived: boolean; beat: number }) {
  const style = { '--beat': `${beat}ms` } as CSSProperties
  return (
    <li className={`block block--${block.lamp} block--past block--leaving${archived ? ' block--archived' : ''}`} style={style} data-copy={block.id} aria-hidden="true" inert>
      <span className="block__number" />
      <div className="block__head">
        <Lamp lamp={block.lamp} />
        <span className="block__key">{block.id}</span>
      </div>
      <span className="block__divider" aria-hidden="true" />
      <p className="block__title">{block.title}</p>
      <div className="block__side" />
    </li>
  )
}

function relativesOf(blocks: ChainBlock[], id: string | null): Relatives | null {
  if (id === null || !blocks.some((block) => block.id === id && (block.open || block.locked))) return null
  const found = relatives(linkedIds(blocks), blockersOf(blocks), id)
  return { blockers: new Set(found.blockers), dependents: new Set(found.dependents) }
}

function relationOf(id: string, drag: ChainDrag | null, selected: Relatives | null, pointed: Relatives | null): Relation | null {
  if (drag !== null) return drag.id === id ? 'dragged' : roleIn(drag, id)
  // One task's links at a time: two tasks' keys and locks in one blue would not say whose they are. The pointed row
  // goes first, so the open one never hides it; off the rows the open one shows its own.
  const shown = pointed ?? selected
  return shown === null ? null : roleIn(shown, id)
}

function roleIn(found: Relatives, id: string): Relation | null {
  if (found.blockers.has(id)) return 'blocker'
  return found.dependents.has(id) ? 'dependent' : null
}

function openIds(blocks: ChainBlock[]): string[] {
  return blocks.filter(inOrder).map((block) => block.id)
}

function linkedIds(blocks: ChainBlock[]): string[] {
  return blocks.filter((block) => block.open || block.locked).map((block) => block.id)
}

function blockersOf(blocks: ChainBlock[]): Map<string, string[]> {
  return new Map(blocks.map((block) => [block.id, block.blockedBy]))
}

function listClass(drag: ChainDrag | null, landing: Landing | null, settling: boolean, choosing: boolean): string {
  const list = choosing ? 'chain__list chain__list--choosing' : 'chain__list'
  if (drag !== null) return `${list} chain__list--dragging`
  return landing !== null || settling ? `${list} chain__list--settling` : list
}
