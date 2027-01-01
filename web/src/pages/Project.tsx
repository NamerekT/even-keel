import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import type { TrackerView } from '../../../src/tracker/health.js'
import { formatAgo } from '../format.js'
import { enteredChain } from '../enteredChain.js'
import { say, t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { machineBacklog, machineChain, severalMachines } from '../machineView.js'
import { isNarrow, useNarrow } from '../layout/useNarrow.js'
import { useWide } from '../rail/railRoom.js'
import { useCommand } from '../live/useCommand.js'
import {
  activeChain,
  backlogTasks,
  backlogWork,
  canUnready,
  chainBlocks,
  fixBlockOf,
  chainControls,
  chainStatus,
  projectLabel,
  projectPages,
  projectSlot,
  projectTasks,
  queuedAfter,
  readyButton,
  firstControl,
  taskLinks,
  withParents,
  trackerTitle,
  type ChainControl,
} from '../state.js'
import { focusAfterClose, focusOnEntry, nextOpenAfter } from '../ui/focus.js'
import { EnqueueIcon, KeepGoingIcon, RefreshIcon, StartIcon, StopIcon } from '../ui/icons.js'
import { Loading } from '../ui/Loader.js'
import { Morph } from '../ui/Morph.js'
import { taskRunLook } from '../taskRun.js'
import { Tipped } from '../ui/Tipped.js'
import { waitForms } from '../ui/waitStrip.js'
import { TrackerPages } from '../ui/TrackerPages.js'
import { chainWaits, waitHasFix, type ChainWait } from '../waits.js'
import type { ChainStatus } from '../state.js'
import { BACKLOG_HASH, BacklogChip, BacklogPanel } from './BacklogPanel.js'
import { ChainList, type Adding } from './ChainList.js'
import { CHATS_HASH, useChatAddress } from './chatAddress.js'
import { ChatsChip, ChatsPanel } from './ChatsPanel.js'
import { CardOverContext } from './ChatTaskRefs.js'
import { useProjectChats } from './useProjectChats.js'
import { FeedSwitch } from './FeedSwitch.js'
import { chainCalls, chainTo, feedView, parentBlocks, parentsTo } from '../parents.js'
import { BUILTIN } from '../../../src/builtin/model.js'
import { DEFAULT_RULES } from '../../../src/chain/rules.js'
import { emptyMilestones } from '../ui/addGhost.js'
import { underWayFirst } from '../ui/chainOrder.js'
import { taskNumbers, withStops } from '../ui/chainStops.js'
import { stopStrip } from './ChainStop.js'
import { RunStrip, type RunLine } from './RunStrip.js'
import { useProjectMilestones } from './useProjectMilestones.js'
import { RunWindow } from './RunWindow.js'
import { WaitLine } from './ChainWaits.js'
import { SEG_CLASS, type ChipLook } from './chipLook.js'
import { CI_HASH, CiChip, CiPanel, ciFocus } from './CiChip.js'
import { Flight } from './Flight.js'
import { HELP_HASH, HelpChip, HelpPanel } from './HelpPanel.js'
import { IdlePanel } from './IdlePanel.js'
import { NotFound } from './NotFound.js'
import { emptyCall } from './emptyCall.js'
import { ProjectName } from './ProjectName.js'
import { SessionPanel } from './SessionPanel.js'
import { SettingsChip } from './SettingsChip.js'
import { SettingsPanel, useSettingsDirty } from './SettingsPanel.js'
import { SETTINGS_HASH } from './settingsStore.js'
import { ProjectNotices } from './ProjectNotices.js'
import { DemoNotice } from './Demo.js'
import { FixButton } from './FixButtons.js'
import { readLate } from './status.js'
import { feedsUnread, termsRefused, unreadWhy } from './trackerDown.js'
import { useReportAddress } from './reportAddress.js'
import { ReportsCard } from './ReportsCard.js'
import { StatsStrip, useStrip } from './StatsStrip.js'
import { ToolsChip } from './ToolsLink.js'
import { ADD_PARAM, PACKAGES_PARAM } from '../tools/packageGroups.js'
import { BADGE_PARAM } from './BadgeButton.js'
import { useArchivePages } from './useArchivePages.js'
import { useArrival } from './useArrival.js'
import { chainRunControl } from '../hotkeys/actions.js'
import { lanesOf } from '../lanes.js'
import { useHotkey } from '../hotkeys/useHotkeys.js'
import { chunkOf } from '../ui/chunk.js'
import { LazyWindow } from '../ui/LazyWindow.js'
import { publishChats } from '../search/pageStore.js'
import { describable } from '../search/remote.js'
import { chatCall, OpenCard, useCardAddress } from './OpenCard.js'
import './project.css'

const OutsideView = lazy(async () => ({ default: (await import('./OutsideView.js')).OutsideView }))
const badgeDialogChunk = chunkOf(async () => (await import('./BadgeDialog.js')).BadgeDialog)
const reportWindowsChunk = chunkOf(async () => (await import('./ReportWindows.js')).ReportWindows)
const projectPackagesChunk = chunkOf(async () => (await import('../tools/ProjectPackages.js')).ProjectPackages)

/** The backlog of a narrow screen covers the chain: a ghost under it would only scroll the page unseen. */
const NO_AIM = () => {}

export function Project({ state, project: key }: { state: EvenKeelState; project: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const hash = decodeURIComponent(location.hash.slice(1))
  const close = useCallback(() => navigate({ search: location.search, hash: '' }), [navigate, location.search])
  const blocks = useMemo(() => chainBlocks(state, key), [state, key])
  const machines = useMachineFilter()
  const machine = machines.selected?.id
  // The stop blocks are rows of the chain's list alone: nothing else on the page takes them for tasks (BTN-980).
  const stopped = useMemo(() => withStops(blocks, state.chain.projects[key]?.stops), [blocks, state, key])
  const machineBlocks = useMemo(() => (machine === undefined ? stopped : machineChain(stopped, state, machines.cards, key, machine)), [stopped, state, machines.cards, key, machine])
  const parents = useMemo(() => parentBlocks(state, key), [state, key])
  // The feed shows the chain or, by the address, the project's parents (BTN-1041) or the tasks outside the chain and the
  // backlog (BTN-1428); the panel follows the parents where they are shown, the chain otherwise.
  const view = feedView(location.search, parents.length > 0)
  const showParents = view === 'parents'
  const shown = showParents ? parents : blocks
  const entered = useRef<string | null>(null)
  // Once per arrival, so the cross keeps the panel closed; not where the panel would cover the whole page.
  // A link to the fix of main by its name opens the row of its episode.
  const entry = fixBlockOf(shown, hash) ?? (entered.current === key || isNarrow() ? null : focusOnEntry(shown, hash))
  // Already the first frame shows the panel, the address catches up after it.
  const focus = entry ?? hash
  // A chat's id in the address — a notification's link (BTN-2056), a chat opened (BTN-2071) — opens the chats with its window over them.
  const chatAddress = useChatAddress(focus)
  useEffect(() => {
    entered.current = key
    if (entry !== null) navigate({ search: location.search, hash: entry }, { replace: true })
  })
  const previous = useRef(shown)
  // The task whose chat window is open, and whether its close moved the panel on while the chat held it there.
  const chatting = useRef<string | null>(null)
  const held = useRef(false)
  useEffect(() => {
    const next = focusAfterClose(previous.current, shown, focus)
    previous.current = shown
    if (next === null) return
    if (chatting.current === focus) held.current = true
    else navigate({ search: location.search, hash: next }, { replace: true })
  })
  const latest = useRef({ focus, search: location.search })
  latest.current = { focus, search: location.search }
  const onChatting = useCallback(
    (task: string, open: boolean) => {
      chatting.current = open ? task : null
      if (open || !held.current) return
      held.current = false
      const next = nextOpenAfter(previous.current, latest.current.focus)
      if (latest.current.focus === task && next !== null) navigate({ search: latest.current.search, hash: next }, { replace: true })
    },
    [navigate],
  )
  useEffect(() => {
    if (focus !== '') document.getElementById(focus)?.scrollIntoView({ block: 'nearest' })
  }, [focus])
  const showEntered = useRef<(task: string) => void>(() => {})
  const onCovered = useCallback(
    (task: string) => enteredChain.set({ task, place: taskNumbers(underWayFirst(machineBlocks)).get(task), show: () => showEntered.current(task) }),
    [machineBlocks],
  )
  const arrival = useArrival(state, key, blocks, onCovered)
  showEntered.current = (task) => {
    navigate(chainTo(location.search))
    arrival.show(task)
  }
  useEffect(() => () => enteredChain.set(null), [key])
  // The stats know a project by its key (Tally), not by its id.
  const statsKey = state.projectKeys[key] ?? key
  const strip = useStrip(statsKey, projectSlot(state, key))
  const wide = useWide()
  const narrow = useNarrow()
  const settings = state.config.projects[key]
  const settingsDirty = useSettingsDirty(key, settings)
  const builtin = state.trackers.some((view) => view.kind === BUILTIN && view.projects.includes(key))
  const ownTasks = projectTasks(state, key)
  const milestones = useProjectMilestones(key, builtin, ownTasks.map((task) => task.milestone?.label ?? '').join('\u0000'))
  const chats = useProjectChats(key)
  const past = useArchivePages(state, key)
  // The search bar finds the chats the page read (BTN-2084).
  useEffect(() => publishChats(key, chats.chats), [key, chats.chats])
  // The card's edits, counted for the "Outside the chain" view: it is read apart from the state (BTN-1673).
  const [edits, setEdits] = useState(0)
  // Each card opened over a chat (BTN-2027) counts here: an open card under the chat is raised to the top.
  const [lift, setLift] = useState(0)
  const { opened, open: openCard, close: closeCard, fields } = useCardAddress()
  const reports = useReportAddress()
  if (!state.projects.includes(key)) return <NotFound what={t.notFound.project(key)} />
  const rules = settings?.chain ?? DEFAULT_RULES
  const adding: Adding | null = !builtin
    ? null
    : {
        rules,
        empty: { names: emptyMilestones(milestones, [...ownTasks.map((task) => task.milestone?.label ?? null), ...blocks.map((block) => block.milestone)], rules), order: milestones.map((each) => each.name) },
        running: chainStatus(state.chain, key).kind === 'running',
      }

  const order = state.chain.projects[key]
  const flight = arrival.flight
  const selected = shown.find((block) => block.id === focus && !block.locked)
  const status = chainStatus(state.chain, key)
  const switcher = <FeedSwitch view={view} parents={parents.length > 0} calls={chainCalls(blocks, status)} />
  const allBacklog = backlogTasks(state, key)
  const backlog = machine === undefined ? allBacklog : machineBacklog(allBacklog, state, machines.cards, key, machine)
  const backlogWorks = backlogWork(state, key)
  // The built-in tracker's backlog always has its tab: its ghost makes the first task there.
  const backlogOpen = focus === BACKLOG_HASH && (backlog.length > 0 || builtin)
  const settingsOpen = focus === SETTINGS_HASH && settings !== undefined
  const ci = state.ci[key]
  const ciAt = ciFocus(focus)
  const ciOpen = ciAt.open && ci !== undefined
  const helpOpen = focus === HELP_HASH
  const chatsOpen = focus === CHATS_HASH || chatAddress.linked !== null
  const side = selected !== undefined || backlogOpen || chatsOpen || settingsOpen || ciOpen || helpOpen
  const column = side || wide
  // Over the side column the CI badge, Backlog, Settings and the help are tabs on its card; with no column they end the
  // head row, and on a narrow screen they are one block of segments at the end of the title row.
  const tabs = column && !narrow
  const look: ChipLook = tabs ? 'tab' : narrow ? 'seg' : 'tag'
  const toggle = (hash: string, open: boolean) => () => navigate({ search: location.search, hash: open ? '' : hash })
  const tools = (
    <>
      {ci !== undefined && <CiChip views={ci} open={ciOpen} look={look} onToggle={toggle(CI_HASH, ciOpen)} />}
      <BacklogChip
        count={backlog.length}
        always={builtin}
        open={backlogOpen}
        look={look}
        work={Object.keys(backlogWorks).length > 0}
        onToggle={toggle(BACKLOG_HASH, backlogOpen)}
      />
      <ChatsChip chats={chats.chats} open={chatsOpen} look={look} onToggle={toggle(CHATS_HASH, chatsOpen)} />
      {settings !== undefined && <SettingsChip open={settingsOpen} look={look} dirty={settingsDirty} onToggle={toggle(SETTINGS_HASH, settingsOpen)} />}
      <HelpChip open={helpOpen} look={look} onToggle={toggle(HELP_HASH, helpOpen)} />
    </>
  )
  // On a phone the problem chips stay in the title row, so the line under it keeps to the buttons.
  const toolsChip = <ToolsChip key={`tools-${key}`} project={key} trim={state.trimTools} packages={state.packages} pools={state.pools} />
  // On a narrow screen the switch sits in the head, beside the tools.
  const feedSwitcher = narrow ? undefined : switcher
  const feedFocus = focus === BACKLOG_HASH || focus === SETTINGS_HASH || chatsOpen || helpOpen || ciAt.open ? '' : focus
  const tracker = state.trackers.find((view) => view.projects.includes(key))
  const links = taskLinks(withParents(state.tasks, state.parents?.[key] ?? []), state.sessions, lanesOf(state.chain, key), state.chain.projects[key]?.blockers)
  const reportsOpen = reports.reports.length > 0 || reports.archive !== null || reports.settings !== null
  // A key in a chat's feed: the card over the chat, which stays open under it.
  const openCardOver = (task: string) => {
    openCard(task)
    setLift((count) => count + 1)
  }
  // The project's packages over its page (BTN-802), the settings panel kept open under them.
  const search = new URLSearchParams(location.search)
  const packagesOpen = search.has(PACKAGES_PARAM)
  const badgeOpen = search.has(BADGE_PARAM)
  const leavePackages = (...params: string[]) => {
    const next = new URLSearchParams(location.search)
    for (const param of params) next.delete(param)
    navigate({ search: next.toString(), hash: location.hash }, { replace: true })
  }

  const page = (
    <section className={side ? 'project project--panel' : 'project'}>
      <div className="page">
        <header className="project__head">
          <div className="project__ident">
            <h1 className="page__title project__title cap-text">{settings?.name == null ? projectLabel(state, key) : (state.projectKeys[key] ?? key)}</h1>
            {settings !== undefined && <ProjectName project={key} form={settings} />}
          </div>
          {tracker !== undefined && <TrackerRead project={key} tracker={tracker} title={trackerTitle(state, tracker.kind) ?? tracker.title} />}
          {narrow && toolsChip}
          {/* On a phone the panels' block takes a line of its own under the title, the view switch and the chain's buttons
              the next one. */}
          {narrow && <span className="project__break" aria-hidden="true" />}
          {narrow && <div className="hblock project__tools">{tools}</div>}
          {narrow && <span className="project__break" aria-hidden="true" />}
          {narrow && switcher}
          <ChainControls
            state={state}
            project={key}
            beside={narrow ? undefined : toolsChip}
          >
            {look === 'tag' && tools}
          </ChainControls>
        </header>
        <ProjectNotices key={`notices-${key}`} state={state} project={key} settingsOpen={settingsOpen} rows={blocks.flatMap((block) => (block.leftovers === undefined ? [] : [block.id]))} />
        <DemoNotice state={state} project={key} />
        {/* The built-in tracker's empty state is the chain's own ghost. */}
        {!builtin && <EmptyCall state={state} project={key} />}
        {blocks.length > 0 && order === undefined && <TrackerDown project={key} tracker={tracker} />}
        <FeedsDown state={state} project={key} />
        <TermsRefused state={state} project={key} />
        {view === 'outside' ? (
          <Suspense fallback={<Loading busy label={t.chain.outside.loading} fit="block" />}>
            <OutsideView key={`outside-${key}`} project={key} switcher={feedSwitcher} chain={blocks} edits={edits} onCard={openCard} />
          </Suspense>
        ) : showParents ? (
          // The parents are out of the chain's order: no ghosts, no moves, no buttons that put a task in or out of the chain.
          <ChainList
            key={`parents-${key}`}
            project={key}
            chain={parents}
            scale={state.context}
            focus={feedFocus}
            ghost={null}
            arrival={null}
            incoming={null}
            links={links}
            ready={() => null}
            unready={() => false}
            onCard={openCard}
            switcher={feedSwitcher}
            rowSearch={parentsTo('').search}
          />
        ) : (
          <Loading busy={blocks.length === 0 && order === undefined && tracker?.health.state !== 'down' && tracker?.health.state !== 'off'} label={t.project.chainLoading}>
            {blocks.length === 0 && (adding === null || order === undefined) ? (
              <>
                {feedSwitcher !== undefined && <div className="chain__top">{feedSwitcher}</div>}
                {emptyCall(state, key) === null && (order === undefined ? <NotLoaded project={key} tracker={tracker} /> : <p className="placeholder">{t.project.chainEmpty}</p>)}
              </>
            ) : (
              <ChainList
                key={key}
                project={key}
                chain={machineBlocks}
                scale={state.context}
                focus={feedFocus}
                ghost={arrival.ghost}
                arrival={arrival.arrival}
                incoming={arrival.incoming}
                links={links}
                ready={(block) => readyButton(state, key, block)}
                entry={arrival}
                unready={(block) => block.open && !block.locked && canUnready(state, key, block)}
                onCard={openCard}
                adding={adding}
                stoppable={order !== undefined && order.error === null}
                switcher={feedSwitcher}
                past={past}
                machine={machine}
              />
            )}
          </Loading>
        )}
        <StatsStrip project={statsKey} strip={strip} onCard={openCard} />
        <ReportsCard key={`reports-${key}`} state={state} project={key} address={reports} />
      </div>
      {column && (
        <div className={tabs ? 'project__side project__side--tabs' : 'project__side'}>
          {tabs && <div className="side-tabs">{tools}</div>}
          {selected !== undefined && (
            <SessionPanel
              key={selected.id}
              block={selected}
              scale={state.context}
              ci={ci !== undefined}
              onCard={openCard}
              onClose={close}
              onChatting={(open) => onChatting(selected.id, open)}
              talk={chatCall(location) === selected.id}
              onTalk={() => navigate({ search: location.search, hash: location.hash }, { replace: true })}
            />
          )}
          {backlogOpen && (
            <BacklogPanel
              project={key}
              describes={describable(state, key)}
              tasks={backlog}
              runOf={(task) => taskRunLook(state, key, task)}
              works={backlogWorks}
              ready={(task) => readyButton(state, key, { id: task.id, stage: task.status.category, locked: false })}
              links={links}
              onCard={openCard}
              onClose={close}
              onPoint={narrow ? NO_AIM : arrival.point}
              leaving={arrival.leaving}
              onMove={(task) => arrival.move(task.id, task.title)}
              onSettled={arrival.settle}
              adding={builtin ? key : null}
              changed={state.chain.projects[key]?.changed}
            />
          )}
          {chatsOpen && <ChatsPanel key={`chats-${key}`} project={key} chats={chats} address={chatAddress} onClose={close} />}
          {settingsOpen && <SettingsPanel key={`settings-${key}`} project={key} form={settings} config={state.config} configError={state.configError} tasks={projectTasks(state, key)} onClose={close} />}
          {ciOpen && (
            <CiPanel
              views={ci}
              urls={state.trackerUrls}
              fixes={state.fixes[key] ?? []}
              fix={ciAt.fix}
              main={state.mainCi[key]}
              wait={activeChain(state.chain, key)?.ciWait}
              {...(severalMachines(state) && state.ownMachine !== undefined && state.machineNames?.[state.ownMachine] !== undefined && { machine: state.machineNames[state.ownMachine] })}
              onClose={close}
            />
          )}
          {helpOpen && <HelpPanel blocks={blocks} ci={ci !== undefined} narrow={narrow} onClose={close} />}
          {!side && (
            <IdlePanel
              key={key}
              state={state}
              project={key}
              scene={{
                loaded: order !== undefined && order.error === null,
                blocks,
                backlog: backlog.length,
                status: chainStatus(state.chain, key),
                unattended: state.unattended,
                monthCost: strip.summary?.cost ?? null,
              }}
            />
          )}
        </div>
      )}
      {flight !== null && (
        <Flight key={flight.id} task={flight.id} title={flight.title} since={flight.since} onLand={() => arrival.land(flight.id)} />
      )}
      {badgeOpen && (
        <LazyWindow chunk={badgeDialogChunk} size="wide" label={t.common.opening} onClose={() => leavePackages(BADGE_PARAM)}>
          {(BadgeDialog) => <BadgeDialog key={`badge-${key}`} state={state} project={key} onClose={() => leavePackages(BADGE_PARAM)} />}
        </LazyWindow>
      )}
      {packagesOpen && (
        <LazyWindow chunk={projectPackagesChunk} size="wide" label={t.common.opening} onClose={() => leavePackages(PACKAGES_PARAM, ADD_PARAM)}>
          {(ProjectPackages) => (
            <ProjectPackages
              key={`packages-${key}`}
              state={state}
              project={key}
              adding={search.get(ADD_PARAM)}
              onAdded={() => leavePackages(ADD_PARAM)}
              onClose={() => leavePackages(PACKAGES_PARAM, ADD_PARAM)}
            />
          )}
        </LazyWindow>
      )}
      {reportsOpen && (
        <LazyWindow chunk={reportWindowsChunk} size="wide" label={t.common.opening} onClose={reports.close}>
          {(ReportWindows) => <ReportWindows state={state} address={reports} onTask={openCard} onShown={() => setLift((count) => count + 1)} />}
        </LazyWindow>
      )}
      {opened !== null && <OpenCard state={state} task={opened} lift={lift} onOpen={openCard} onClose={closeCard} fields={fields} onChanged={() => setEdits((count) => count + 1)} />}
    </section>
  )
  return <CardOverContext.Provider value={openCardOver}>{page}</CardOverContext.Provider>
}

/**
 * The tracker is read every 30 seconds; the button reads it now, for a change made there a moment ago. When it was last
 * read is the button's tip, and a line beside it only while the read fails or is late (BTN-1042). The tracker is named by
 * its own name (`title`: Huly), not its profile's (BTN-1382).
 */
function TrackerRead({ project, tracker, title }: { project: string; tracker: TrackerView; title: string }) {
  const { send, sending, failure } = useCommand()
  const now = useNow(5_000)
  const at = tracker.readAt[project]
  const when = at === undefined ? t.project.notRead : t.project.readAt(formatAgo(at, now))

  return (
    <span className="project__read">
      <Tipped
        inline
        tip={
          <>
            {t.project.refresh(title)}
            <br />
            {when}
          </>
        }
      >
        <button
          type="button"
          className="project__refresh"
          aria-label={t.project.refresh(title)}
          disabled={sending}
          aria-busy={sending ? true : undefined}
          onClick={() => void send('chain/refresh', { project })}
        >
          <RefreshIcon />
        </button>
      </Tipped>
      {failure !== null ? (
        <span className="project__read-at project__read-at--failed">{say(failure)}</span>
      ) : (
        readLate(tracker, project, now) && <span className="project__read-at project__read-at--late">{when}</span>
      )}
    </span>
  )
}

/** Tasks not read yet; while the project's tracker is down, why, with the place it is fixed at (BTN-788). */
function NotLoaded({ project, tracker }: { project: string; tracker: TrackerView | undefined }) {
  return unreadWhy(tracker) === null ? <p className="placeholder">{t.project.chainNotLoaded}</p> : <TrackerDown project={project} tracker={tracker} />
}

/** Why the tasks are not read while the tracker is down, also over the archive's rows of a chain (BTN-947); nothing while it is not down. */
function TrackerDown({ project, tracker }: { project: string; tracker: TrackerView | undefined }) {
  const unread = unreadWhy(tracker)
  if (unread === null) return null
  return (
    <div className="project__unread">
      <p className="project__error">{t.project.notLoadedBecause(unread.why)}</p>
      {unread.fix !== null && <FixButton project={project} fix={unread.fix} />}
    </div>
  )
}

/** Which feeds' tasks are not read while their tracker is down, and why, with the place it is fixed at (BTN-1210). */
function FeedsDown({ state, project }: { state: EvenKeelState; project: string }) {
  return feedsUnread(state, project).map(({ feeds, unread }) => (
    <div key={feeds.join()} className="project__unread">
      <p className="project__error">{t.project.feedsNotLoaded(feeds, unread.why)}</p>
      {unread.fix !== null && <FixButton project={project} fix={unread.fix} />}
    </div>
  ))
}

/** The project and feeds whose tasks are read but whose vocabulary is refused, with the place it is fixed at (EKR-106). */
function TermsRefused({ state, project }: { state: EvenKeelState; project: string }) {
  return termsRefused(state, project).map(({ keys, why, fix }) => (
    <div key={keys.join()} className="project__unread">
      <p className="project__error">{t.project.termsRefused(keys, why)}</p>
      <FixButton project={project} fix={fix} />
    </div>
  ))
}

/** A project with nothing to run says where the tasks come from and opens the project and its feeds in their trackers. */
function EmptyCall({ state, project }: { state: EvenKeelState; project: string }) {
  const call = emptyCall(state, project)
  if (call === null) return null
  return (
    <div className="project__call">
      {call}
      <TrackerPages pages={projectPages(state, project)} small />
    </div>
  )
}


/**
 * The chain's two buttons are one block of segments at any width, the primary button filled (BTN-1042), each an icon
 * and a word, the icon alone on a phone; the status hangs under them as a field's strip (BTN-1162).
 * `beside` (the problem chips) stands before it.
 */
function ChainControls({
  state,
  project,
  beside,
  children,
}: {
  state: EvenKeelState
  project: string
  beside?: ReactNode
  children?: ReactNode
}) {
  const { send, sending, failure } = useCommand()
  const status = chainStatus(state.chain, project)
  const waits = chainWaits(state, project)
  const controls = chainControls(status, state.chain.projects[project], state.config.projects[project]?.waitForTasks === true)
  const error = failure
  const after = queuedAfter(state.chain, project)
  // Why a queued project waits while a place is free (BTN-1975): its tasks stay with a machine off the link.
  const queueWait = status.kind === 'queued' ? state.queueWaits?.[project] : undefined
  const off = controls.off === null ? undefined : t.project.off[controls.off]
  useHotkey('chainRun', () => {
    const control = chainRunControl(controls)
    if (control !== null && !sending) void send(`chain/${control}`, { project })
  })

  // An icon before the word; on a phone the icon alone, the word its name for a screen reader.
  // The face slides to its new width and fades in when the word changes, so a press moves nothing in a jump; it keeps
  // one tree whether or not it has a tip, else a change would mount it anew.
  const button = (icon: ReactNode, label: string, name: ChainControl, onClick = () => void send(`chain/${name}`, { project }), tip?: string) => {
    const face = (
      <Tipped tip={tip} off={tip === undefined} inline>
        <Morph id={label} className="seg-button__face">
          {icon}
          <span className="seg-button__label">{label}</span>
        </Morph>
      </Tipped>
    )
    return (
      <button
        type="button"
        className={controls.primary === name ? `${SEG_CLASS} seg-button--primary` : SEG_CLASS}
        disabled={sending || !controls.enabled.includes(name)}
        title={controls.enabled.includes(name) ? undefined : off}
        aria-label={label}
        onClick={onClick}
      >
        {face}
      </button>
    )
  }

  // The buttons stay in place whatever the status, so a repeated click never lands on another one.
  const firstKind = firstControl(status, state.chain)
  const first =
    firstKind === 'resume'
      ? button(<StartIcon />, t.project.resume, 'resume')
      : firstKind === 'start'
        ? button(<StartIcon />, t.project.start, 'start')
        : button(<EnqueueIcon />, t.project.enqueue, 'start')
  const chain = activeChain(state.chain, project)
  const stopsAfter = chain?.stopAfter === true
  // A running chain stops once its session's turn ends, the session untouched; a paused one runs nothing, so it stops at once.
  const stop =
    status.kind === 'running'
      ? button(
          stopsAfter ? <KeepGoingIcon /> : <StopIcon />,
          stopsAfter ? t.project.keepGoing : t.project.stop,
          'stop',
          () => void send('chain/stopAfter', { project, on: !stopsAfter }),
          stopsAfter ? t.project.keepGoingTip : t.project.stopTip(chain?.current?.task ?? chain?.closing ?? null),
        )
      : status.kind === 'queued' || status.kind === 'awaiting'
        ? button(<StopIcon />, t.project.stop, 'stop', () => void send('chain/dequeue', { project }), status.kind === 'queued' ? t.project.dequeueTip : t.project.stopWaitingTip)
        : button(<StopIcon />, t.project.stop, 'stop')
  const stopsOn = chain?.current?.task ?? chain?.closing ?? null
  // All the chain says of its run is in the strip, its tip and its window, so nothing under the head moves the chain (BTN-2252).
  const standing = status.kind === 'idle' ? state.chain.projects[project]?.stops?.find((each) => each.reached !== undefined && each.until !== undefined) : undefined
  const line = standing === undefined ? runLine(status, waits[0], stopsAfter ? stopsOn : undefined, after === null ? null : projectLabel(state, after)) : stopStrip(standing.until!)
  const fixable = waits.filter(waitHasFix)
  const held = (fixable.length > 0 || queueWait !== undefined || error !== null) && (
    <RunWindow state={state} project={project} note={line.tip} waits={fixable} queueWait={queueWait} error={error} />
  )
  return (
    <div className="project__controls">
      {beside}
      {children}
      {/* The chain's status hangs under its buttons as a field's strip (BTN-1162). */}
      <div className="field-strip project__run">
        <div className="hblock project__buttons">
          {first}
          {stop}
        </div>
        <div className="field-strip__room">
          <RunStrip line={{ ...line, held: held || null, failed: error !== null }} openOn={error} />
        </div>
      </div>
    </div>
  )
}

/**
 * The strip's word for the chain and the whole of it in a tip: a chain told to stop after its session's turn
 * (`stopsOn`, `null` when no session is named), the first thing a running chain waits for, the project a queued one
 * waits behind.
 */
function runLine(status: ChainStatus, wait: ChainWait | undefined, stopsOn: string | null | undefined, after: string | null): RunLine {
  if (status.kind === 'running' && stopsOn !== undefined) return { kind: 'stopping', texts: [t.project.stopping], count: null, tip: t.project.stopsAfter(stopsOn) }
  if (status.kind === 'running' && wait !== undefined) {
    return { kind: 'waiting', texts: waitForms(wait, new Date()), count: null, tip: waitHasFix(wait) ? null : <WaitLine wait={wait} compact={false} /> }
  }
  if (status.kind === 'queued') {
    const tip = (
      <>
        <span>{t.chainStatus.position(status.position)}</span>
        {after !== null && <span>{t.project.after(after)}</span>}
      </>
    )
    return { kind: 'queued', texts: [t.chainStatus.queued], count: status.position, tip }
  }
  if (status.kind === 'awaiting') return { kind: 'awaiting', texts: [t.chainStatus.awaiting], count: null, tip: t.project.awaitingTip }
  return { kind: status.kind, texts: [t.chainStatus[status.kind]], count: null, tip: null }
}
