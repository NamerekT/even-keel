import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import type { ReviewView } from '../../../src/chain/dispatcher.js'
import type { TaskSession } from '../../../src/chain/launches.js'
import type { LimitHold } from '../../../src/chain/relay.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { Ask } from '../../../src/sessions/ask.js'
import type { SessionMail } from '../../../src/sessions/mail.js'
import type { RunningCommand } from '../../../src/sessions/feed.js'
import type { FeedLine, Turn } from '../../../src/sessions/transcript.js'
import { isOwnName } from '../../../src/chain/fix.js'
import type { ContextScale, SessionView } from '../../../src/state.js'
import { useDialogHotkey } from '../hotkeys/useHotkeys.js'
import { localized, say, t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { later } from '../live/background.js'
import { useLive } from '../live/context.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { useLastEscape } from '../ui/lastEscape.js'
import { Loader } from '../ui/Loader.js'
import { stillMotion } from '../ui/landing.js'
import { useLoader } from '../ui/loaderPhase.js'
import type { ChatHandover } from '../sessionStart.js'
import type { ChainBlock } from '../state.js'
import { useHandover } from './useHandover.js'
import { PullButton } from '../ui/PullChip.js'
import { CloseIcon, OpenOutIcon } from '../ui/icons.js'
import { ChatComposer, type ComposerHandle } from './ChatComposer.js'
import { ChatKey, ChatTitle } from './ChatHead.js'
import { useChatViewport } from './useChatViewport.js'
import { FeedEnd, useFeedNews } from './FeedEnd.js'
import { ChatFeed } from './chatFeed.js'
import { useFeedPin, watchFeed } from './feedPin.js'
import { ShutComposer } from './ComposerBox.js'
import { COPY_POLL_MS, COPY_WAIT_MS, followCopy, sourceAfter, sourceOf } from './copiedFeed.js'
import type { DraftOwner } from './useChatDraft.js'
import { useSiteHint, type SiteHint } from './siteHint.js'
import { ChatStatus, ChatUsageButton, useStatusFacts, type StatusFacts } from './ChatStatus.js'
import { chatEdits } from './chatEdits.js'
import { escapeFull, FoldChat, waitsIn } from './ChatMini.js'
import { ChatFrame, PanelToggle } from './ChatSidePanel.js'
import { appChat, useOpenChat } from '../desktop/agentTabs.js'
import { TabHost, useHostedTabs } from './liveTabs.js'
import './panelKinds.js'
import { ChatPanelOpen, useChatPanel } from './useChatPanel.js'
import { fileName } from './feedLine.js'
import { ChatMedia, focusMedia, mediaTab } from './chatMedia.js'
import { ChatFiles, sentFile, sharedFile, type ChatFilesState } from './feedFiles.js'
import { useOpenFile } from './useOpenFile.js'
import { ChatPlaces, ChatPlacesLink } from './chatPlaces.js'
import { ChatTaskPanel, useTaskPanelOpen } from './ChatTaskPanel.js'
import type { Decision } from './askPick.js'
import { answeredAsks, type Echo } from './composerHold.js'
import { MediaViewer } from './MediaViewer.js'
import { withPeers } from './latePeers.js'
import { limitStops, withLimitStops } from './limitStops.js'
import { useLocalPictures } from './localPictures.js'
import { isReply, observeMessages, sentFeed, shownLines, type FeedMark, type SentLine } from './sentLines.js'
import { feedEntries } from './toolGroups.js'
import { transcriptMedia } from './transcriptMedia.js'
import { TranscriptLines, UserBubble } from './TranscriptLines.js'
import { FootLine, HandoverLoader, TaskToggle, WindowTitle } from './TranscriptParts.js'
import { useSignInEntry } from './SignInCard.js'
import { isAgentText, turnEnds } from './turnEnds.js'
import { turnSession } from './turnPhase.js'
import { turnDrawing } from './turnDrawings.js'
import { TurnLine, turnLineShown, useTurnOver, useTurnPhase } from './TurnLine.js'
import { useFileDrop } from './useFileDrop.js'
import { NoticeFixButton } from './FixButtons.js'
import { SelectionReply, replyTarget } from './SelectionReply.js'
import { ChatTaskRefs } from './ChatTaskRefs.js'
import { runningCommand, UsualContext, useUsualTimes, withTook } from './usualTimes.js'
import { checkBlocks, checkRuns, ChecksContext, useFeedChecks, withEnded } from './checkRuns.js'
import { CheckChip, CheckSheetRow, ChecksList } from './ChatChecks.js'
import { CommandStopContext, useCommandStops } from './CommandStop.js'
import { backgroundTitle, keepCommands, turnCall } from './commandStops.js'
import { CallFocus } from './ToolCalls.js'
import { CallSources, type CallSource } from './CallBody.js'
import type { PanelTab } from './ChatTaskPanel.js'
import { ReadFailure } from './ReadFailure.js'
import './transcript.css'
// After the two it corrects: the chat's own layout and the task panel's (chatTask.css).
import './chatPanel.css'
import './chatMini.css'

const POLL_MS = 5_000
/** `--motion-fold` with a frame to spare: a jump to a call scrolls once the group's fold has opened. */
const FOLD_MS = 160

/** The current session of a chain task: the window becomes a chat that answers it. */
export interface ChatTarget {
  project: string
  task: string
  session: SessionView
  /** The task made way for the fix of a red main: the chat shows its question and takes no answer until the chain is back. */
  aside: boolean
  /** The task is skipped while the chain runs another one: the answer is kept for its turn (BTN-2187, `ChainBlock.held`). */
  held?: ChainBlock['held']
  /** The session is the current one of a running chain: a reply to it may go to a new session instead (BTN-757). */
  renews: boolean
  /** "Accept as answer" is offered under the field (BTN-885, `offersAccept`). */
  accepts?: boolean
  /** For the status line's ring of the session's context. */
  scale: ContextScale
  /** When the service began delivering the last answer to the session, for the turn line; `null` without one. */
  answeredAt: string | null
  /** The service is delivering that answer now. */
  delivering: boolean
  /** The session's chat mailbox: messages sent to it mid-turn and whether its hooks take them. */
  mail?: SessionMail
  /** The task's pull request in PR mode: the head links to it. */
  review?: ReviewView
  /** "New session with this message" on its way (BTN-1281): the window shows it instead of the feed. */
  handover: ChatHandover | null
}

export interface WindowTask {
  key: string
  title: string | null
  project?: string
  closed?: boolean
  /** A parent task's session, shown from the "Parents" view: it is only read, never answered (BTN-1041). */
  parent?: boolean
  /** The project whose main checkout the session works in: the foot counts what it has not pushed (BTN-1840). */
  checkout?: string
  /** The task's sessions, newest first, and what holds it: the feed tells where Even Keel stopped one on the limit (EKR-246). */
  runs?: TaskSession[]
  hold?: LimitHold | null
  /** Opens another session of the task. */
  onSession?: (sessionId: string) => void
}

/** What a foot of the window's own gets (a project chat, BTN-1231). */
export interface WindowFoot {
  status: ReactNode
  awaitingFirstPrompt: boolean
  handle: Ref<ComposerHandle>
  /** Questions the feed holds answers to: their panel is never offered again. */
  answered: ReadonlySet<string>
  /** A site of this session to offer the browser for (BTN-2225). */
  siteHint: SiteHint | null
  /** Shows a sent message and its chosen `files` in the feed until the transcript has it. */
  onSent: (line: FeedLine, files: File[], midTurn: boolean, decision?: Decision) => Echo
}

interface Props {
  /** `null` — a project chat before its first message: no session to read yet. */
  sessionId: string | null
  account: string | null
  /** The session still runs: new lines are fetched every few seconds. */
  live: boolean
  chat?: ChatTarget
  /**
   * The session's task, for the head: its key and title; without it the head shows the session's id. With `project` the
   * window has the task's field and draft; without a chat it is shut, `closed` — because the task is.
   */
  task?: WindowTask
  /** Opens the full card of a task; with it a chat of a tracker task gets its task panel (BTN-891). */
  onCard?: (task: string) => void
  onClose: () => void
  /** The browser closed the window itself and not on Escape: a phone's back gesture (BTN-2117). Absent — `onClose`. */
  onBack?: () => void
  /** The bottom of the window instead of the task chat's composer or the shut one. */
  foot?: (parts: WindowFoot) => ReactNode
  /** The status line's facts until the session tells its own: a project chat's choice. */
  known?: Pick<StatusFacts, 'agent' | 'model' | 'modelTitle' | 'effort' | 'branch'>
  /** Shown over a feed with nothing in it. */
  blank?: string
  /** The first message already accepted by a starting chat when its window is reopened. */
  initialPrompt?: FeedLine
  /** A line under the head, over the feed: a project chat's failed rename. */
  lead?: ReactNode
  /** The feed's opening line, scrolling with it: a project chat's link to the chat it goes on from (BTN-1956). */
  feedTop?: ReactNode
  /** The head's control left of its close button: a project chat's ⋯ menu (BTN-1775). */
  headMenu?: ReactNode
  /** A project chat's mailbox. */
  mail?: SessionMail
  /** A project chat's session: its turn line shows over the foot, as a task chat's does (BTN-1427). */
  session?: SessionView
  /** A project chat whose first message starts its session, for the turn line; told only until that message lands (BTN-2239). */
  launching?: boolean
  /**
   * A project chat's rename (BTN-1774): the head's title is edited in place and its key copies the session's id; it
   * answers with the title shown now.
   */
  rename?: (name: string) => Promise<string | null>
  /** A project chat's account in the status line is quiet, as on its card (BTN-1952); absent — the session's state tells. */
  accountQuiet?: boolean
  /** The sign-in card's "Another account…" (BTN-2024): a project chat's continue in a new session; absent — the accounts page. */
  onOtherAccount?: () => void
  /**
   * A new `sessionId` is always the same talk: a project chat changes its session only when a resume copies it, while a
   * task's chat may be handed over (EKR-238). Without it `SessionView.copyOf` tells the two apart.
   */
  oneTalk?: boolean
  /** Whose tabs the side panel holds (BTN-2219); absent — the task's, or the session's without one. */
  panelKey?: string
  /** The project whose packages a project chat's session gets; a task's is its own. */
  packagesOf?: string
  /** The machine of a project chat's session; a task's is known by its runs. */
  machine?: string
}

/** The whole transcript of a session: prompts, texts uncut, tool calls with their shell commands; with `chat`, a reply box under it. */
export function TranscriptWindow({ sessionId: session, account, live, chat, task, onCard, onClose, onBack, foot, known, blank, lead, feedTop, headMenu, initialPrompt, mail: ownMail, session: ownSession, launching, rename, accountQuiet, onOtherAccount, oneTalk, panelKey, packagesOf, machine }: Props) {
  const actions = useLive()
  const { transcript, onTranscript, state } = actions
  // The live hook gives new functions on every state event; the feed's addresses must not change with them.
  const urls = useRef(actions)
  urls.current = actions
  const mail = chat?.mail ?? ownMail ?? (task?.project && session ? state?.mailbox[session] : undefined)
  const sessionId = session ?? ''
  const [openedEmpty] = useState(session === null)
  const [openingTitle] = useState(task?.title)
  const shownSession = useRef(sessionId)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const escaped = useLastEscape()
  const shutHere = useRef(false)
  const shut = () => {
    shutHere.current = true
    dialogRef.current?.close()
  }
  const backdrop = useBackdropClose(dialogRef, shut, { exit: false })
  const listRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const composerRef = useRef<ComposerHandle>(null)
  const { pinned, pin, follow, refill, hush, handlers: pinHandlers, raised, under, away, toEnd, release, reveal } = useFeedPin(listRef, '.transcript__lines')
  const chatFeed = useMemo(() => ({ list: listRef, reveal }), [])
  /** How many lines of the session's transcript are read. */
  const count = useRef(0)
  const [recorded, setLines] = useState<FeedLine[] | null | undefined>(undefined)
  const recordedNow = useRef(recorded)
  recordedNow.current = recorded
  // While the session is a resume's copy whose transcript is not read yet: the feed of the one it copied stays (EKR-238).
  const copying = useRef<{ until: number } | null>(null)
  const [missing, setMissing] = useState(false)
  const [source, setSource] = useState(() => sourceOf(sessionId))
  // The session `lines` were read of: right after a handoff they are still the old session's for a render.
  const [readFor, setReadFor] = useState<string | null>(null)
  const [turn, setTurn] = useState<Turn | null>(null)
  const [commands, setCommands] = useState<RunningCommand[] | undefined>(undefined)
  const [workdir, setWorkdir] = useState<string | null>(null)
  const [error, setError] = useState<Notice | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** The last read failed: the next one catches up on what the broken link missed, no news to glide in. */
  const down = useRef(false)
  const [sent, setSent] = useState<SentLine[]>(() => initialPrompt === undefined ? [] : [{ id: 0, line: initialPrompt, after: 0, midTurn: false, first: true }])
  const sentCount = useRef(sent.length)
  // The picture on view by its key in `media.keys`, not its place: the list is built again as the message is delivered.
  const [viewing, setViewing] = useState<string | null>(null)
  const localPictures = useLocalPictures(source.talk)
  const { lines, awaitingFirstPrompt, starting } = useMemo(() => shownLines(session, recorded, sent), [session, recorded, sent])
  const news = useFeedNews(lines, away)
  const handing = useHandover(chat?.handover ?? null, sessionId, readFor === sessionId ? lines : undefined)
  // Everything the feed is built of is kept between renders: a live state event that leaves the feed alone must not
  // rebuild it, its cost grows with the chat (BTN-1919).
  const feed = useMemo(() => (lines == null ? null : sentFeed(lines, sent)), [lines, sent])
  const usual = useUsualTimes(task?.project ?? chat?.project, sessionId, lines)
  const all = feed?.all ?? null
  const marks = useMemo(() => feed?.marks ?? new Map<FeedLine, FeedMark>(), [feed])
  const delivered = useMemo(() => sent.filter((each) => each.failed !== true), [sent])
  useLayoutEffect(() => {
    setSent(now => observeMessages(now, mail?.mail ?? [], []))
  }, [mail?.mail, sessionId])
  const remoteUrl = chat?.session.remoteUrl
  // A reply sent from here counts after the transcript took over too: a late view of the session never brings its question back.
  const answered = useMemo(() => answeredAsks([...(all ?? []), ...delivered.map((each) => each.line)]), [all, delivered])
  const asks = useMemo(() => new Map<string, Ask>((all ?? []).flatMap((line) => (line.ask === undefined ? [] : [[line.ask.id, line.ask]]))), [all])
  const holderOf = useCallback((key: string) => source.earlier.get(key) ?? source.session, [source])
  const calls = useMemo<CallSource>(() => ({ load: (tool, query) => urls.current.call(holderOf(tool), tool, query), workdir, live }), [holderOf, workdir, live])
  const shared = useCallback((tool: string, index: number) => urls.current.sharedUrl(holderOf(tool), tool, index), [holderOf])
  const files = useMemo<Omit<ChatFilesState, 'open'>>(() => {
    const addresses = { sharedUrl: urls.current.sharedUrl, sentFileUrl: urls.current.sentFileUrl }
    return {
      shared: (share, tool, index) => sharedFile(share, tool, index, holderOf(tool), addresses),
      sent: (path) => sentFile(path, holderOf(fileName(path)), addresses),
    }
  }, [holderOf])
  const media = useMemo(
    () =>
      transcriptMedia(
        all ?? [],
        { image: (tool, index) => urls.current.imageUrl(holderOf(tool), tool, index), file: (name) => urls.current.sentFileUrl(holderOf(name), name), shared, local: localPictures.get, holder: holderOf },
        t.session.chat.picture,
      ),
    [all, holderOf, shared, localPictures],
  )
  const viewed = viewing === null ? -1 : media.keys.indexOf(viewing)
  const mediaKeys = useRef(media.keys)
  mediaKeys.current = media.keys
  const view = useCallback((place: number) => setViewing(mediaKeys.current[place] ?? null), [])
  // An answered question shows as the card of its answer; the one the session waits on is a folded line, its form under the chat.
  // A project chat passes its session as `session`, not `chat` (EKR-179).
  const waiting = (chat?.session ?? ownSession)?.ask
  const pending = waiting?.id
  const found = limitStops(task?.runs, sessionId, task?.hold ?? null)
  const limited = found.some((stop) => stop.wait !== null)
  const marksOfLimit = useMemo(() => found, [JSON.stringify(found)])
  const recordedEntries = useMemo(
    () => (all == null ? null : feedEntries(all.filter((line) => line.ask === undefined || !answered.has(line.ask.id)))),
    [all, answered],
  )
  const entries = useMemo(() => (recordedEntries === null ? null : withLimitStops(recordedEntries, marksOfLimit)), [recordedEntries, marksOfLimit])
  const sessionOpener = useRef(task?.onSession)
  sessionOpener.current = task?.onSession
  const openSession = useCallback((id: string) => sessionOpener.current?.(id), [])
  const lastText = useMemo(
    () => entries?.findLastIndex(isAgentText) ?? -1,
    [entries],
  )
  const said = useMemo(() => (lines === undefined ? undefined : (entries?.filter(isAgentText).length ?? 0)), [lines, entries])
  const accepts = chat?.accepts === true
  const accept = useCallback(() => composerRef.current?.accept?.(), [])
  const signIn = useSignInEntry(sessionId, entries, onOtherAccount, shut)
  const edits = chatEdits(state?.diffs, task)
  // Files dropped anywhere on the chat window join the composer's list, not only on its small field.
  const drop = useFileDrop(chat !== undefined || foot !== undefined, (files) => composerRef.current?.attach(files))
  const loader = useLoader(error === null && lines === undefined && handing.shown === null)
  // The list mounts once the loaders have left, so the effects that pin it to its end wait for that too.
  const listed = entries != null && loader === 'done' && handing.phase === 'done'
  const listedSession = chat?.session ?? state?.sessions.find((each) => each.sessionId === sessionId) ?? null
  const told = useStatusFacts(sessionId, account, listedSession)
  let facts = told
  if (known !== undefined) {
    facts = starting
      ? { ...told, ...known, context: null }
      : {
          ...told,
          agent: told.agent ?? known.agent,
          model: told.model ?? known.model,
          ...(told.model === null && known.modelTitle !== undefined ? { modelTitle: known.modelTitle } : {}),
          effort: told.effort ?? known.effort,
        }
  }
  const narrow = useNarrow()
  const scale = chat?.scale ?? state?.context ?? null
  // The checks the session ran (BTN-1304), in the side panel's tab and as a chip of the last one under the field.
  const canCheck = chat !== undefined || foot !== undefined
  const feedChecks = useFeedChecks(canCheck ? (task?.project ?? chat?.project) : undefined, lines)
  const working = (chat?.session ?? ownSession) === undefined ? turn?.tool != null : turnSession(chat?.session, ownSession, false) !== null
  const runs = useMemo(
    () => (lines == null ? [] : checkRuns(lines, feedChecks, { live, turning: working, call: turn?.tool ?? null, commands })),
    [lines, feedChecks, live, working, turn?.tool, commands],
  )
  const blocks = useMemo(() => checkBlocks(runs), [runs])
  const checkFailed = blocks.some((block) => block.last.outcome === 'failed')
  const [panelTab, setPanelTab] = useState<PanelTab>('task')
  const [checksScreen, setChecksScreen] = useState(false)
  const [focus, setFocus] = useState<{ tool: string; seq: number } | null>(null)
  const jump = useCallback((tool: string) => {
    setChecksScreen(false)
    setFocus((now) => ({ tool, seq: (now?.seq ?? 0) + 1 }))
  }, [])
  // The task panel at the left of the feed; a fix of main has no card, so its panel holds only the checks. On a phone
  // the button opens the full card over the chat, which shows again when it closes, and the chip opens the checks.
  useChatViewport(dialogRef, narrow)
  const project = chat?.project ?? task?.project
  const side = useChatPanel(panelKey ?? (project === undefined ? `session:${sessionId}` : `${project}/${chat?.task ?? task?.key}`), narrow)
  const viewBeside = (index: number) => {
    const tab = mediaTab([media.items[index]!])
    if (tab === null) return
    side.open(tab)
    setViewing(null)
    focusMedia(dialogRef.current)
  }
  const [places] = useState(() => new ChatPlaces())
  places.uncover = () => narrow && side.show(false)
  places.onView = () => (side.shown ? side.active : null)
  const tabHost = useHostedTabs(state, { session: sessionId, chat: side.chat, project: project ?? packagesOf, task: chat?.task, machine, takes: canCheck })
  useOpenChat(tabHost === null || side.folded ? null : appChat(tabHost))
  const siteHint = useSiteHint(canCheck ? (project ?? packagesOf) : undefined, side.chat, lines, side.folded, commands)
  const openFile = useOpenFile(side, tabHost)
  const chatFiles = useMemo<ChatFilesState>(() => ({ ...files, open: openFile }), [files, openFile])
  const paneled = side.shown && !narrow
  const taskPanel = useTaskPanelOpen(paneled)
  const cardTask = chat !== undefined && onCard !== undefined && task !== undefined && !isOwnName(task.key) ? task.key : null
  const hasPanel = cardTask !== null || canCheck
  const panel = hasPanel && taskPanel.open && !narrow
  const panelShown = panel || (hasPanel && taskPanel.leaving && !narrow)
  const toggleTask = () => {
    if (!hasPanel || side.folded) return
    if (narrow && cardTask !== null) onCard?.(cardTask)
    else if (narrow) setChecksScreen(!checksScreen)
    else taskPanel.choose(!taskPanel.open)
  }
  const openChecks = () => {
    setPanelTab('checks')
    if (narrow) setChecksScreen(true)
    else if (!taskPanel.open) taskPanel.choose(true)
  }
  const lastRun = runs.at(-1)
  const chip = canCheck && lastRun !== undefined ? <CheckChip run={lastRun} onOpen={openChecks} /> : undefined
  // On a phone the last check is a row of the ring's sheet; a press closes the sheet and opens the checks' screen.
  const sheetCheck =
    canCheck && lastRun !== undefined
      ? (close: () => void) => (
          <CheckSheetRow
            run={lastRun}
            onOpen={() => {
              close()
              openChecks()
            }}
          />
        )
      : undefined
  // A phone has no status line: the ring in the head opens its facts in a sheet (BTN-1948).
  const status = narrow ? null : <ChatStatus facts={facts} scale={scale} edits={edits} session={listedSession} starting={starting} check={chip} {...(accountQuiet === undefined ? {} : { quiet: accountQuiet })} />
  const checksList = <ChecksList blocks={blocks} usual={usual} onCall={jump} />
  const leaveForCard = (key: string) => {
    shut()
    onCard?.(key)
  }
  const onHotkey = useDialogHotkey('chatTask', toggleTask)
  const owner: DraftOwner | null = task?.project === undefined ? null : { project: task.project, task: task.key }

  useLayoutEffect(() => {
    // Otherwise the dialog focuses its first focusable element, the head's title, and its tip opens at once.
    // React's `autoFocus` sets no attribute, and the dialog looks only at the attribute.
    closeRef.current?.setAttribute('autofocus', '')
    dialogRef.current?.showModal()
  }, [])

  // A handoff keeps the window open and swaps only its feed for the new session's. A project chat's first session keeps
  // the message that started it on view until its transcript has it. A resume's copy is the same talk: the feed, the sent
  // lines and the reader's place stay, and its transcript goes on from them (EKR-238).
  useLayoutEffect(() => {
    const before = shownSession.current
    const changedSession = before !== '' && before !== sessionId
    const copyOf = listedSession?.copyOf
    const sameTalk = changedSession && (oneTalk === true || copyOf === before)
    shownSession.current = sessionId
    copying.current = sameTalk || copyOf !== undefined ? { until: Date.now() + COPY_WAIT_MS } : null
    count.current = 0
    setReadFor(null)
    setTurn(null)
    setCommands(undefined)
    setMissing(false)
    if (sameTalk) {
      setLines((now) => now ?? undefined)
      return
    }
    refill()
    setLines(undefined)
    setSource((now) => (now.session === sessionId ? now : sourceOf(sessionId)))
    if (changedSession) {
      setSent(observeMessages([], mail?.mail ?? [], []))
      setViewing(null)
    }
  }, [sessionId])

  // The viewer closes by itself only when its picture left the chat, not while the feed is being read again.
  useEffect(() => {
    if (viewing !== null && all != null && viewed < 0) setViewing(null)
  }, [viewing, all, viewed])

  // Retry closes a read still waiting, such as the poll's: one more of the same would only queue behind it.
  const retry = () => {
    setError(null)
    setAttempt(attempt + 1)
  }

  // Delivering an answer stops the session for a while: the lines read so far stay, reading goes on from them.
  // A live transcript is read when the service says its file changed; the poll only covers a missed word.
  useEffect(() => {
    if (sessionId === '') {
      setLines([])
      return
    }
    let alive = true
    const reader = new AbortController()
    let cancel = () => {}
    let reading = false
    let again = false
    const waitsForCopy = () => copying.current !== null && Date.now() < copying.current.until
    const read = async () => {
      if (reading) {
        again = true
        return
      }
      reading = true
      cancel()
      const from = count.current
      try {
        const found = await transcript(sessionId, from, reader.signal)
        if (!alive) return
        if (down.current) hush()
        down.current = false
        setError(null)
        setTurn(found?.turn ?? null)
        setCommands((now) => keepCommands(now, found?.commands))
        if (found?.workdir !== undefined) setWorkdir(found.workdir)
        const waits = waitsForCopy()
        const held = copying.current === null ? [] : (recordedNow.current ?? [])
        if (found === null) {
          if (from === 0 && !waits) {
            if (held.length === 0) setLines(null)
            else setMissing(true)
          }
        } else if (copying.current !== null) {
          const next = followCopy(held, found.lines, !waits)
          if (next !== null) {
            copying.current = null
            count.current = found.lines.length
            setLines(next)
            setMissing(false)
            setSource((now) => (now.session === sessionId ? now : sourceAfter(now, sessionId, next === found.lines ? [] : held)))
            // The queue of the stopped session is gone with it; what the copy still holds queued is taken below.
            setSent((now) => now.filter((each) => typeof each.id === 'number' || each.queueKey === undefined || each.mailId !== undefined))
          }
        } else if (from === 0 || found.lines.length > 0 || found.took !== undefined || found.ended !== undefined) {
          count.current = from + found.lines.length
          setLines((current) => (from === 0 || current == null ? found.lines : [...withPeers(withEnded(withTook(current, found.took), found.ended), found.peers), ...found.lines]))
        }
        const queued = found?.turn?.queued
        if (queued?.length) setSent(now => observeMessages(now, [], queued))
        if (!waits || copying.current === null) setReadFor(sessionId)
      } catch (reason) {
        if (!alive) return
        down.current = true
        setError(noticeOf(reason))
      }
      reading = false
      if (!alive) return
      if (again) {
        again = false
        void read()
      } else if (waitsForCopy()) cancel = later(() => void read(), COPY_POLL_MS)
      else if (live) cancel = later(() => void read(), POLL_MS)
    }
    const off = live ? onTranscript(sessionId, () => void read()) : undefined
    void read()
    return () => {
      alive = false
      reader.abort()
      cancel()
      off?.()
    }
  }, [sessionId, live, attempt])

  useLayoutEffect(follow, [lines, sent, listed])

  // A jump from the checks: the call's group opens (`CallFocus`); once its fold has grown, the feed lets go of its end
  // and brings the call to the middle, marked for a moment.
  useEffect(() => {
    if (focus === null) return
    release()
    const timer = setTimeout(() => {
      const row = listRef.current?.querySelector(`[data-call="${CSS.escape(focus.tool)}"]`)
      if (!(row instanceof HTMLElement)) return
      release()
      row.scrollIntoView({ block: 'center', behavior: stillMotion() ? 'auto' : 'smooth' })
      row.classList.remove('tools--focus')
      void row.offsetWidth
      row.classList.add('tools--focus')
    }, stillMotion() ? 0 : FOLD_MS)
    return () => clearTimeout(timer)
  }, [focus])

  // The feed also changes size without new lines — a message joins the mail list, the composer grows, images and late layout
  // stretch the content after the first scroll: keep a pinned feed at its end.
  useEffect(() => {
    const list = listRef.current
    return list === null ? undefined : watchFeed(list, pin)
  }, [listed])

  // A new send takes the refused lines out of the feed: their text is back in the field, sent again or dropped.
  const addSent = (line: FeedLine, files: File[], midTurn: boolean, decision?: Decision, first = false): Echo => {
    pinned.current = true
    for (const each of sent) if (each.failed && !each.hidden) each.release?.()
    const entry: SentLine = {
      id: sentCount.current++, line, after: recordedNow.current?.length ?? 0, midTurn, decision, first,
      seenMail: (mail?.mail ?? []).map(letter => letter.id),
      release: localPictures.add(files),
    }
    setSent(now => [...now.flatMap(each => !each.failed ? [each] : each.mailId === undefined ? [] : [{ ...each, hidden: true }]), entry])
    const change = (fields: Partial<SentLine>) => setSent(now => now.map(each => each.id === entry.id ? { ...each, ...fields } : each))
    return {
      retract: (landing) => change({ failed: true, landing }),
      taken: () => { if (decision !== undefined) change({ taken: true }) },
    }
  }

  // A send the service did not answer that found its line, queue line or letter after all: one delivered copy, and its
  // text goes from the field again.
  const landedNow = sent.filter(each => each.landing !== undefined && !each.hidden &&
    (!each.failed || each.mailId !== undefined || each.queueKey !== undefined || (feed !== null && !feed.unread.includes(each))))
  useEffect(() => {
    if (landedNow.length === 0) return
    for (const each of landedNow) each.landing!()
    const ids = new Set(landedNow.map(each => each.id))
    setSent(now => now.map(each => ids.has(each.id) ? { ...each, failed: false, landing: undefined } : each))
  }, [landedNow.map(each => each.id).join()])

  const turning = turnSession(chat?.session, ownSession, handing.shown !== null)
  const command = runningCommand(lines, turn?.tool, usual)
  // Only a chat offers a stop: a window that reads a transcript alone changes nothing in its session.
  const stops = useCommandStops(sessionId, commands, { live: live && handing.shown === null && (chat !== undefined || foot !== undefined), turning: turning !== null })
  const stopFailure = stops.failure !== null && (
    <p role="alert" className="notice notice--error">
      {say(stops.failure)} <NoticeFixButton project={chat?.project ?? null} notice={stops.failure} />
    </p>
  )
  const waited = backgroundTitle(lines, commands)
  const firstStart = launching === true && awaitingFirstPrompt
  const phase = useTurnPhase(turning === null && !firstStart ? null : {
    working: turning?.lamp === 'working',
    starting: firstStart || turning?.starting === true,
    turn,
    lastReplyAt: lines?.findLast(isReply)?.at ?? null,
    answers: [chat?.answeredAt ?? null, delivered.findLast((each) => !each.midTurn && each.decision === undefined)?.line.at ?? null].filter((at) => at !== null),
    delivering: chat?.delivering ?? false,
    background: turning?.background == null ? null : { command: turning.background.command, since: turning.lastActivityAt },
    waits: waited === null ? null : { command: waited, since: lines?.at(-1)?.at ?? null },
  })
  // A session that only waits for its background command has ended its turn (EKR-154).
  const over = useTurnOver(turning === null || (turn !== null && (phase === null || phase.kind === 'background')))
  const ends = useMemo(() => turnEnds(entries ?? [], over), [entries, over])
  const called = turnCall(lines, stops.calls, phase)
  const inTurn = called?.tool ?? null
  const placed = useMemo(() => ({ ...stops, inTurn }), [stops, inTurn])
  const turnLine = turnLineShown(phase) && (
    <CommandStopContext.Provider value={placed}>
      <TurnLine phase={phase} drawing={turnDrawing(phase, lines ?? [], feedChecks)} command={command} call={called} />
    </CommandStopContext.Provider>
  )

  return (
    <dialog
      ref={dialogRef}
      className={`session-window transcript${openedEmpty ? ' transcript--new' : ''}${chat === undefined ? '' : ' transcript--chat'}${(hasPanel || side.tabs.length > 0) && !narrow ? ' transcript--sided' : ''}${panel ? ' transcript--task' : ''}${paneled ? ' transcript--paneled' : ''}`}
      aria-label={t.session.transcriptDialog(sessionId.slice(0, 8))}
      onClose={(event) => {
        event.stopPropagation()
        // React passes `close` up its own tree: this one may be of a window opened from the chat.
        if (event.target !== event.currentTarget) return
        if (onBack === undefined || shutHere.current || escaped()) onClose()
        else onBack()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation()
        escapeFull(event, side)
        onHotkey(event)
      }}
      onCancel={(event) => escapeFull(event, side)}
      onClick={(event) => event.stopPropagation()}
      {...backdrop}
    >
      <TabHost.Provider value={tabHost}>
      <ChatFiles.Provider value={chatFiles}>
      <ChatPanelOpen.Provider value={side.open}>
      <ChatMedia.Provider value={lines === undefined && error === null ? null : media.items}>
      <ChatPlacesLink.Provider value={places}>
      <ChatFrame panel={side} narrow={narrow} news={{ said, waits: waitsIn(side.chat, waiting != null && answered.has(waiting.id) ? null : waiting, state) }} onClose={shut}>
        {panelShown && (
          <ChatTaskPanel
            project={project ?? ''}
            task={cardTask}
            tab={panelTab}
            onTab={setPanelTab}
            checks={checksList}
            failed={checkFailed}
            beat={chat?.session.lamp ?? ''}
            onCard={leaveForCard}
            slide={taskPanel.moved}
            leaving={!panel}
            yields={taskPanel.yields}
            onLeft={taskPanel.left}
          />
        )}
        {narrow && checksScreen && canCheck && (
          <ChatTaskPanel
            project={project ?? ''}
            task={null}
            tab="checks"
            onTab={setPanelTab}
            checks={checksList}
            failed={checkFailed}
            screen={{
              title: (
                <>
                  {task?.key !== undefined && <span className="panel__key">{task.key}</span>}
                  <span>{t.session.chat.checks.tab}</span>
                </>
              ),
              onBack: () => setChecksScreen(false),
            }}
            beat=""
            onCard={leaveForCard}
            slide={false}
            leaving={false}
            onLeft={() => {}}
          />
        )}
        <div className="session-window__body" data-feed-raised={raised || undefined} data-feed-under={under || undefined} {...drop.handlers}>
          {drop.over && (
            <div className="chat__drop" aria-hidden="true">
              {t.session.chat.drop}
            </div>
          )}
          <header className="panel__head">
            {(cardTask !== null || (canCheck && !narrow)) && <TaskToggle open={panel} narrow={narrow} checks={cardTask === null} onToggle={toggleTask} />}
            <h2 className="panel__task">
              {cardTask !== null ? (
                <button type="button" className="panel__key chat__task-key" aria-expanded={narrow ? undefined : panel} onClick={toggleTask}>
                  {cardTask}
                </button>
              ) : rename !== undefined ? (
                <ChatKey label={task?.key ?? ''} sessionId={sessionId} />
              ) : (
                <span className="panel__key">{task?.key ?? chat?.task ?? sessionId.slice(0, 8)}</span>
              )}
              {rename !== undefined ? (
                <ChatTitle title={(awaitingFirstPrompt ? openingTitle : task?.title) ?? null} rename={rename} />
              ) : (
                <WindowTitle sessionId={sessionId} title={(awaitingFirstPrompt ? openingTitle : task?.title) ?? (chat === undefined ? t.session.transcriptTitle : t.session.chat.title)} />
              )}
            </h2>
            {chat?.review !== undefined && <PullButton review={chat.review} compact />}
            {remoteUrl != null && (
              <a
                className="panel__remote"
                href={remoteUrl}
                target="_blank"
                rel="noreferrer"
                title={`${t.session.openRemote}${account === null ? '' : t.session.onlyIn(account)}`}
                aria-label={t.session.openRemote}
              >
                <OpenOutIcon />
              </a>
            )}
            {narrow && <ChatUsageButton facts={facts} scale={scale} {...(sheetCheck === undefined ? {} : { check: sheetCheck })} />}
            <PanelToggle panel={side} narrow={narrow} />
            {headMenu}
            {side.full ? (
              <FoldChat panel={side} />
            ) : (
              <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closeTranscript} onClick={shut}>
                <CloseIcon />
              </button>
            )}
          </header>
          {lead}
          {error !== null && <ReadFailure error={error} onRetry={retry} />}
          {handing.phase !== 'done' && handing.last !== null && (
            <div className="transcript__handover">
              {handing.last.message !== null && (
                <div className="transcript__entry transcript__entry--prompt">
                  <UserBubble text={handing.last.message} files={[]} media={media} onOpen={view} />
                </div>
              )}
              <HandoverLoader handover={handing.last} phase={handing.phase} />
            </div>
          )}
          {loader !== 'done' && handing.phase === 'done' && <Loader phase={loader} label={t.common.reading} fit="fill" />}
          {loader === 'done' && (lines === null || missing) && <p className="placeholder">{t.session.notFound}</p>}
          {listed ? (
            <div ref={listRef} className="transcript__scroll" {...pinHandlers}>
              {feedTop}
              <ChatTaskRefs>
                <UsualContext.Provider value={usual}>
                <ChecksContext.Provider value={feedChecks}>
                <CallFocus.Provider value={focus}>
                <CallSources.Provider value={calls}>
                <CommandStopContext.Provider value={placed}>
                <TranscriptLines
                  entries={entries}
                  marks={marks}
                  lastText={lastText}
                  ends={ends}
                  pending={pending}
                  asks={asks}
                  media={media}
                  onOpen={view}
                  sharedUrl={shared}
                  onAccept={accepts ? accept : undefined}
                  signIn={signIn}
                  onSession={task?.onSession === undefined ? undefined : openSession}
                />
                </CommandStopContext.Provider>
                </CallSources.Provider>
                </CallFocus.Provider>
                </ChecksContext.Provider>
                </UsualContext.Provider>
              </ChatTaskRefs>
            </div>
          ) : null}
          {listed && <FeedEnd shown={away} news={news} onPress={toEnd} />}
          {listed && <SelectionReply root={listRef} target={() => replyTarget(composerRef.current ?? {}, listRef.current)} />}
          {blank !== undefined && entries?.length === 0 && loader === 'done' && <p className="placeholder transcript__blank">{blank}</p>}
          <ChatFeed.Provider value={chatFeed}>
          {foot !== undefined ? (
            <div className="transcript__foot">
              <FootLine>{stopFailure}</FootLine>
              <FootLine>{turnLine}</FootLine>
              {foot({
                status,
                awaitingFirstPrompt,
                handle: composerRef,
                answered,
                siteHint,
                onSent: (line, files, midTurn, decision) => addSent(line, files, midTurn, decision, session === null),
              })}
            </div>
          ) : chat === undefined ? (
            <div className="transcript__foot">
              {owner === null ? (
                status
              ) : (
                <ShutComposer
                  owner={owner}
                  mail={mail}
                  sessionId={sessionId}
                  reason={
                    task?.parent === true
                      ? t.session.chat.parent
                      : task?.closed === true
                        ? t.session.chat.closed
                        : live
                          ? t.session.chat.elsewhere
                          : limited
                            ? t.session.chat.limit
                            : t.session.chat.finished
                  }
                  status={status}
                />
              )}
            </div>
          ) : (
            <div className="transcript__foot">
              <FootLine>
                {handing.error !== null && (
                  <p role="alert" className="notice notice--error">
                    {say(handing.error)} <NoticeFixButton project={chat.project} notice={handing.error} />
                  </p>
                )}
              </FootLine>
              <FootLine>{stopFailure}</FootLine>
              <FootLine>{turnLine}</FootLine>
              <ChatComposer
                project={chat.project}
                task={chat.task}
                owner={owner ?? { project: chat.project, task: chat.task }}
                closed={task?.closed === true}
                session={chat.session}
                aside={chat.aside}
                held={chat.held}
                limited={limited}
                renews={chat.renews}
                accepts={chat.accepts === true}
                mail={chat.mail}
                answered={answered}
                siteHint={siteHint}
                handle={composerRef}
                status={status}
                handing={handing.shown !== null}
                onRenew={handing.press}
                restore={handing.restore}
                onSent={addSent}
              />
            </div>
          )}
          </ChatFeed.Provider>
        </div>
      </ChatFrame>
      </ChatPlacesLink.Provider>
      </ChatMedia.Provider>
      </ChatPanelOpen.Provider>
      </ChatFiles.Provider>
      </TabHost.Provider>
      {viewed >= 0 && (
        <MediaViewer items={media.items} index={viewed} onIndex={view} onClose={() => setViewing(null)} onBeside={viewBeside} />
      )}
    </dialog>
  )
}
