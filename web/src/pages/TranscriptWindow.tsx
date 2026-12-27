import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { Ask } from '../../../src/sessions/ask.js'
import type { RunningCommand } from '../../../src/sessions/feed.js'
import type { FeedLine, Turn } from '../../../src/sessions/transcript.js'
import { isOwnName } from '../../../src/chain/fix.js'
import { folderAccount } from '../accountName.js'
import { useDialogHotkey } from '../hotkeys/useHotkeys.js'
import { localized, say, t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { later } from '../live/background.js'
import { useLive } from '../live/context.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Band } from '../ui/blocks.js'
import { useLastEscape } from '../ui/lastEscape.js'
import { Loader } from '../ui/Loader.js'
import { useLoader } from '../ui/loaderPhase.js'
import { useHandover } from './useHandover.js'
import { PullButton } from '../ui/PullChip.js'
import { CloseIcon, OpenOutIcon } from '../ui/icons.js'
import { ChatComposer, type ComposerHandle } from './ChatComposer.js'
import { ChatKey, ChatTitle } from './ChatHead.js'
import { useChatViewport } from './useChatViewport.js'
import { FeedEnd, useFeedNews } from './FeedEnd.js'
import { ChatFeed } from './chatFeed.js'
import { useFeedJump } from './feedJump.js'
import { useFeedPin, watchFeed } from './feedPin.js'
import { ShutComposer } from './ComposerBox.js'
import { COPY_POLL_MS, COPY_WAIT_MS, followCopy, keyOf, sourceAfter, sourceOf } from './copiedFeed.js'
import { OlderRow } from './OlderRow.js'
import { NO_PAST, useOlderFeed } from './useOlderFeed.js'
import type { DraftOwner } from './useChatDraft.js'
import { useSiteHint } from './siteHint.js'
import { ChatStatus, ChatUsageButton, useStatusFacts } from './ChatStatus.js'
import { chatEdits } from './chatEdits.js'
import { escapeFull, FoldChat, waitsIn } from './ChatMini.js'
import { ChatFrame, PanelToggle, togglePanel } from './ChatSidePanel.js'
import { PanelStartContext, type PanelStartState } from './startFiles.js'
import { useSentTabs } from './useSentTabs.js'
import { appChat, useOpenChat } from '../desktop/agentTabs.js'
import { TabHost, useHostedTabs } from './liveTabs.js'
import './panelKinds.js'
import { ChatPanelOpen, useChatPanel } from './useChatPanel.js'
import { fileName } from './feedLine.js'
import { ChatMedia, focusMedia, mediaTab } from './chatMedia.js'
import { ChatFiles, sentFile, sharedFile, type ChatFilesState } from './feedFiles.js'
import { useOpenFile } from './useOpenFile.js'
import { ChatPlaces, ChatPlacesLink } from './chatPlaces.js'
import { ChatTaskPanel, usePanelTab, useTaskPanelOpen } from './ChatTaskPanel.js'
import type { Decision } from './askPick.js'
import { answeredAsks, type Echo } from './composerHold.js'
import { MediaViewer } from './MediaViewer.js'
import { withEdits } from './lateEdits.js'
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
import { ReadFailure } from './ReadFailure.js'
import type { TranscriptWindowProps } from './transcriptProps.js'
import './transcript.css'
// After the two it corrects: the chat's own layout and the task panel's (chatTask.css).
import './chatPanel.css'
import './chatMini.css'

const POLL_MS = 5_000

/** The whole transcript of a session: prompts, texts uncut, tool calls with their shell commands; with `chat`, a reply box under it. */
export function TranscriptWindow({ sessionId: session, account, live, chat, task, onCard, onClose, onBack, foot, known, blank, lead, feedTop, headMenu, initialPrompt, mail: ownMail, session: ownSession, launching, rename, accountQuiet, onOtherAccount, oneTalk, panelKey, packagesOf, packages, readOnly = false, machine, openAt }: TranscriptWindowProps) {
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
  const { pinned, pin, follow, refill, hush, keepPlace, handlers: pinHandlers, raised, under, away, toEnd, release, reveal } = useFeedPin(listRef, '.transcript__lines')
  /** How many lines of the session's transcript are read. */
  const count = useRef(0)
  const [recorded, setLines] = useState<FeedLine[] | null | undefined>(undefined)
  const recordedNow = useRef(recorded)
  recordedNow.current = recorded
  // While the session is a resume's copy whose transcript is not read yet: the feed of the one it copied stays (EKR-238).
  const copying = useRef<{ until: number } | null>(null)
  // A long chat opens at its last compaction; `recorded` is what is loaded of it (BTN-1920).
  const older = useOlderFeed({
    list: listRef,
    off: () => copying.current !== null,
    read: (cut, signal) => transcript(sessionId, 0, signal, cut),
    setLines,
    keepPlace,
  })
  const { past } = older
  const chatFeed = useMemo(() => ({ list: listRef, reveal, reach: (at: string) => older.load({ at }) }), [])
  /** The window shows a feed that opens filled: a short part waits for the one above it. */
  const [filled, setFilled] = useState(false)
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
  const { lines: loaded, awaitingFirstPrompt, starting } = useMemo(() => shownLines(session, recorded, sent, past.from > 0), [session, recorded, sent, past.from > 0])
  // The chat as it is read from: what is kept of the part not loaded, then the loaded lines.
  const lines = useMemo(() => (loaded == null || past.older.length === 0 ? loaded : [...past.older, ...loaded]), [loaded, past.older])
  const opened = useMemo(() => loaded?.slice(Math.max(0, older.openedAt - past.from)), [loaded, older.openedAt, past.from])
  const news = useFeedNews(opened, away)
  const handing = useHandover(chat?.handover ?? null, sessionId, readFor === sessionId ? lines : undefined)
  // Everything the feed is built of is kept between renders: a live state event that leaves the feed alone must not
  // rebuild it, its cost grows with the chat (BTN-1919).
  const feed = useMemo(() => (lines == null ? null : sentFeed(lines, sent, past.older.length - past.from)), [lines, sent])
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
  // What is drawn: from the first loaded line on.
  const onPage = useMemo(() => (all === null || past.from === 0 || loaded?.[0] === undefined ? all : all.slice(Math.max(0, all.indexOf(loaded[0])))), [all])
  const recordedEntries = useMemo(
    () => (onPage == null ? null : feedEntries(onPage.filter((line) => line.ask === undefined || !answered.has(line.ask.id)))),
    [onPage, answered],
  )
  const entries = useMemo(() => {
    if (recordedEntries === null) return null
    // A stop before the loaded part comes with its segment.
    const since = past.from === 0 ? '' : (loaded?.[0]?.at ?? '')
    return withLimitStops(recordedEntries, since === '' ? marksOfLimit : marksOfLimit.filter((stop) => stop.at >= since))
  }, [recordedEntries, marksOfLimit])
  const anchor = loaded?.[older.openedAt - past.from]
  const prepended = useMemo(() => Math.max(0, entries?.findIndex((entry) => entry.kind === 'line' && entry.line === anchor) ?? 0), [entries, anchor])
  const sessionOpener = useRef(task?.onSession)
  sessionOpener.current = task?.onSession
  const openSession = useCallback((id: string) => sessionOpener.current?.(id), [])
  const lastText = useMemo(
    () => entries?.findLastIndex(isAgentText) ?? -1,
    [entries],
  )
  const said = useMemo(() => (lines === undefined ? undefined : (entries?.slice(prepended).filter(isAgentText).length ?? 0)), [lines, entries, prepended])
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
  const told = useStatusFacts(sessionId, account, listedSession, machine)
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
  /** The person writes here, so they open tabs of their own too (BTN-2382). */
  const starts = canCheck && !readOnly && task?.closed !== true
  const feedChecks = useFeedChecks(canCheck ? (task?.project ?? chat?.project) : undefined, lines)
  const working = (chat?.session ?? ownSession) === undefined ? turn?.tool != null : turnSession(chat?.session, ownSession, false) !== null
  const runs = useMemo(
    () => (lines == null ? [] : checkRuns(lines, feedChecks, { live, turning: working, call: turn?.tool ?? null, commands })),
    [lines, feedChecks, live, working, turn?.tool, commands],
  )
  const blocks = useMemo(() => checkBlocks(runs), [runs])
  const checkFailed = blocks.some((block) => block.last.outcome === 'failed')
  const [panelTab, choosePanelTab] = usePanelTab()
  const [checksScreen, setChecksScreen] = useState(false)
  const holdEnd = () => {
    pinned.current = true
    pin()
  }
  const { focus, jump, hidden, missed } = useFeedJump(listRef, { listed, lines: onPage, release, hush, reveal, holdEnd, openAt, load: older.load })
  const jumpFromChecks = useCallback((tool: string) => {
    setChecksScreen(false)
    jump(tool)
  }, [])
  // The task panel at the left of the feed; a fix of main has no card, so its panel holds only the checks. On a phone
  // the button opens the full card over the chat, which shows again when it closes, and the chip opens the checks.
  useChatViewport(dialogRef, narrow)
  const project = chat?.project ?? task?.project
  const side = useChatPanel(panelKey ?? (project === undefined ? `session:${sessionId}` : `${project}/${chat?.task ?? task?.key}`), narrow, starts)
  useSentTabs(side, { session: sessionId, lines: all, media, files })
  const panelStart = useMemo<PanelStartState>(
    () => ({ lines: all ?? [], media, files, attach: async (more) => (await composerRef.current?.attach(more)) ?? { added: [], unread: [] }, ...(packages !== undefined && { packages }) }),
    [all, media, files, packages],
  )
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
  const openFile = useOpenFile(side)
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
    if (narrow) return setChecksScreen(true)
    // A chat with no card has only the checks: opening them there is no choice of a tab.
    if (cardTask !== null) choosePanelTab('checks')
    if (!taskPanel.open) taskPanel.choose(true)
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
  const checksList = <ChecksList blocks={blocks} usual={usual} onCall={jumpFromChecks} />
  const leaveForCard = (key: string) => {
    shut()
    onCard?.(key)
  }
  const onHotkey = useDialogHotkey('chatTask', toggleTask)
  const onPanelHotkey = useDialogHotkey('chatPanel', () => togglePanel(side, dialogRef.current))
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
    older.reset()
    setFilled(false)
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
        // The first read asks for the chat from its last compaction on; a copy's is followed by the whole one.
        const found = await transcript(sessionId, from, reader.signal, from === 0 && copying.current === null ? { tail: true } : undefined)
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
            // The part above stays loadable only while the copy counts the lines as the feed it follows did.
            const at = older.pastNow.current.from
            if (at > 0 && (next === found.lines || found.lines[at] === undefined || keyOf(found.lines[at]) !== keyOf(held[0]!))) older.open(NO_PAST)
            setLines(next)
            setMissing(false)
            setSource((now) => (now.session === sessionId ? now : sourceAfter(now, sessionId, next === found.lines ? [] : held)))
            // The queue of the stopped session is gone with it; what the copy still holds queued is taken below.
            setSent((now) => now.filter((each) => typeof each.id === 'number' || each.queueKey === undefined || each.mailId !== undefined))
          }
        } else if (from === 0 || found.lines.length > 0 || found.took !== undefined || found.ended !== undefined) {
          const late = (held: FeedLine[]) => withEdits(withPeers(withEnded(withTook(held, found.took), found.ended), found.peers), found.edits)
          count.current = (from === 0 ? (found.from ?? 0) : from) + found.lines.length
          if (from === 0) older.open({ from: found.from ?? 0, older: found.older ?? [] })
          else {
            const { pastNow } = older
            const kept = late(pastNow.current.older)
            if (kept !== pastNow.current.older) older.setPast({ from: pastNow.current.from, older: kept })
          }
          setLines((current) => (from === 0 || current == null ? found.lines : [...late(current), ...found.lines]))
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

  // After `follow`: the part above is read while too little of the feed stands above the view, and the feed is shown
  // once it fills the window, or cannot.
  useLayoutEffect(() => {
    if (!listed) return
    older.fill()
    const list = listRef.current
    if (!filled && list !== null && (past.from === 0 || older.error !== null || list.scrollHeight > list.clientHeight)) setFilled(true)
  }, [lines, past, listed, older.error])

  // The feed also changes size without new lines — a message joins the mail list, the composer grows, images and late layout
  // stretch the content after the first scroll: keep a pinned feed at its end.
  useEffect(() => {
    const list = listRef.current
    // A taller view or a fold closed may leave too little above it.
    const resized = () => {
      pin()
      older.fill()
    }
    return list === null ? undefined : watchFeed(list, resized)
  }, [listed, past.from > 0])

  // A new send takes the refused lines out of the feed: their text is back in the field, sent again or dropped.
  const addSent = (line: FeedLine, files: File[], midTurn: boolean, decision?: Decision, first = false): Echo => {
    pinned.current = true
    for (const each of sent) if (each.failed && !each.hidden) each.release?.()
    const entry: SentLine = {
      id: sentCount.current++, line, after: older.pastNow.current.from + (recordedNow.current?.length ?? 0), midTurn, decision, first,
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
    wake: turning?.wake === undefined ? null : { at: turning.wake.at, since: turning.lastActivityAt },
  })
  // A session that only waits for its background command (EKR-154) or its own alarm has ended its turn.
  const over = useTurnOver(turning === null || (turn !== null && (phase === null || phase.kind === 'background' || phase.kind === 'asleep')))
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
      className={`session-window transcript${openedEmpty ? ' transcript--new' : ''}${chat === undefined ? '' : ' transcript--chat'}${(hasPanel || starts || side.tabs.length > 0) && !narrow ? ' transcript--sided' : ''}${panel ? ' transcript--task' : ''}${paneled ? ' transcript--paneled' : ''}`}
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
        onPanelHotkey(event)
      }}
      onCancel={(event) => escapeFull(event, side)}
      onClick={(event) => event.stopPropagation()}
      {...backdrop}
    >
      <TabHost.Provider value={tabHost}>
      <ChatFiles.Provider value={chatFiles}>
      <ChatPanelOpen.Provider value={side.open}>
      <PanelStartContext.Provider value={panelStart}>
      <ChatMedia.Provider value={lines === undefined && error === null ? null : media.items}>
      <ChatPlacesLink.Provider value={places}>
      <ChatFrame panel={side} narrow={narrow} news={{ said, waits: waitsIn(side.chat, waiting != null && answered.has(waiting.id) ? null : waiting, state) }} onClose={shut}>
        {panelShown && (
          <ChatTaskPanel
            project={project ?? ''}
            task={cardTask}
            tab={panelTab}
            onTab={choosePanelTab}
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
            onTab={choosePanelTab}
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
                title={`${t.session.openRemote}${account === null ? '' : t.session.onlyIn(facts.folder === undefined ? account : folderAccount(state, facts.folder).name)}`}
                aria-label={t.session.openRemote}
              >
                <OpenOutIcon />
              </a>
            )}
            {narrow && <ChatUsageButton facts={facts} scale={scale} {...(sheetCheck === undefined ? {} : { check: sheetCheck })} />}
            {headMenu}
            <PanelToggle panel={side} narrow={narrow} />
            {side.full ? (
              <FoldChat panel={side} />
            ) : (
              <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closeTranscript} onClick={shut}>
                <CloseIcon />
              </button>
            )}
          </header>
          {lead}
          {missed && <Band tone="note">{t.session.callMissing}</Band>}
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
            <div
              ref={listRef}
              className={`transcript__scroll${hidden || !filled ? ' transcript__scroll--placing' : ''}`}
              {...pinHandlers}
              onScroll={() => {
                pinHandlers.onScroll()
                older.fill()
              }}
            >
              {!filled && (
                <div className="feed-filling">
                  <Loader phase="stay" label={t.common.reading} fit="fill" />
                </div>
              )}
              {past.from > 0 ? <OlderRow loading={older.loading} error={older.error} onRetry={older.retry} /> : feedTop}
              <ChatTaskRefs>
                <UsualContext.Provider value={usual}>
                <ChecksContext.Provider value={feedChecks}>
                <CallFocus.Provider value={focus}>
                <CallSources.Provider value={calls}>
                <CommandStopContext.Provider value={placed}>
                <TranscriptLines
                  entries={entries}
                  prepended={prepended}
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
          {listed && <FeedEnd shown={away && !hidden} news={news} onPress={toEnd} />}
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
      </PanelStartContext.Provider>
      </ChatPanelOpen.Provider>
      </ChatFiles.Provider>
      </TabHost.Provider>
      {viewed >= 0 && (
        <MediaViewer items={media.items} index={viewed} onIndex={view} onClose={() => setViewing(null)} onBeside={viewBeside} />
      )}
    </dialog>
  )
}
