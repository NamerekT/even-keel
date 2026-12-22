import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import type { ReviewView } from '../../../src/chain/dispatcher.js'
import type { TaskSession } from '../../../src/chain/launches.js'
import type { LimitHold } from '../../../src/chain/relay.js'
import type { Ask } from '../../../src/sessions/ask.js'
import type { SessionMail } from '../../../src/sessions/mail.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { FeedLine, Turn } from '../../../src/sessions/transcript.js'
import { isOwnName } from '../../../src/chain/fix.js'
import type { ContextScale, SessionView } from '../../../src/state.js'
import { formatElapsed, formatLineTime } from '../format.js'
import { formatCombo } from '../hotkeys/combo.js'
import { useDialogHotkey, useHotkeyLayout } from '../hotkeys/useHotkeys.js'
import { localized, say, t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { useNow } from '../layout/useNow.js'
import { useLive } from '../live/context.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Loader } from '../ui/Loader.js'
import { useLoader, type LoaderPhase } from '../ui/loaderPhase.js'
import type { ChatHandover } from '../sessionStart.js'
import { useHandover } from './useHandover.js'
import { PullButton } from '../ui/PullChip.js'
import { CloseIcon, OpenOutIcon, SidebarIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { ChatComposer, type ComposerHandle } from './ChatComposer.js'
import { ChatKey, ChatTitle } from './ChatHead.js'
import { useChatViewport } from './useChatViewport.js'
import { useFeedPin, watchFeed } from './feedPin.js'
import { ShutComposer } from './ComposerBox.js'
import { COPY_POLL_MS, COPY_WAIT_MS, followCopy, sourceAfter, sourceOf } from './copiedFeed.js'
import type { DraftOwner } from './useChatDraft.js'
import { ChatStatus, ChatUsageButton, useStatusFacts, type StatusFacts } from './ChatStatus.js'
import { chatEdits } from './chatEdits.js'
import { ChatTaskPanel, useTaskPanelOpen } from './ChatTaskPanel.js'
import { answeredAsks } from './composerHold.js'
import { MediaViewer } from './MediaViewer.js'
import { limitStops, withLimitStops } from './limitStops.js'
import { useLocalPictures } from './localPictures.js'
import { isReply, observeMessages, sentFeed, shownLines, type FeedMark, type SentLine } from './sentLines.js'
import { feedEntries } from './toolGroups.js'
import { transcriptMedia } from './transcriptMedia.js'
import { TranscriptLines, UserBubble } from './TranscriptLines.js'
import { isAgentText, turnEnds } from './turnEnds.js'
import { turnPhase, turnSession, type TurnFacts } from './turnPhase.js'
import { useFileDrop } from './useFileDrop.js'
import { NoticeFixButton } from './FixButtons.js'
import { ReadFailure } from './ReadFailure.js'
import './transcript.css'

const POLL_MS = 5_000
const TICK_MS = 1_000

/** The current session of a chain task: the window becomes a chat that answers it. */
export interface ChatTarget {
  project: string
  task: string
  session: SessionView
  /** The task made way for the fix of a red main: the chat shows its question and takes no answer until the chain is back. */
  aside: boolean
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
  /** Shows a sent message and its chosen `files` in the feed until the transcript has it; gives what takes it back. */
  onSent: (line: FeedLine, files: File[], midTurn: boolean) => Retract
}

/**
 * Marks a shown send as failed. `landing` — the service did not answer, so the message may have reached the session
 * all the same: the copy still lands on its line, and then `landing` runs once (BTN-1847).
 */
export type Retract = (landing?: () => void) => void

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
  /**
   * A project chat's rename (BTN-1774): the head's title is edited in place and its key copies the session's id; it
   * answers with the title shown now.
   */
  rename?: (name: string) => Promise<string | null>
  /** A project chat's account in the status line is quiet, as on its card (BTN-1952); absent — the session's state tells. */
  accountQuiet?: boolean
  /**
   * A new `sessionId` is always the same talk: a project chat changes its session only when a resume copies it, while a
   * task's chat may be handed over (EKR-238). Without it `SessionView.copyOf` tells the two apart.
   */
  oneTalk?: boolean
}

/** The whole transcript of a session: prompts, texts uncut, tool calls with their shell commands; with `chat`, a reply box under it. */
export function TranscriptWindow({ sessionId: session, account, live, chat, task, onCard, onClose, foot, known, blank, lead, feedTop, headMenu, initialPrompt, mail: ownMail, session: ownSession, rename, accountQuiet, oneTalk }: Props) {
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
  const backdrop = useBackdropClose(dialogRef, () => dialogRef.current?.close())
  const listRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const composerRef = useRef<ComposerHandle>(null)
  const { pinned, pin, handlers: pinHandlers, raised, under } = useFeedPin(listRef)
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
  const [error, setError] = useState<Notice | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [sent, setSent] = useState<SentLine[]>(() => initialPrompt === undefined ? [] : [{ id: 0, line: initialPrompt, after: 0, midTurn: false, first: true }])
  const sentCount = useRef(sent.length)
  // The picture on view by its key in `media.keys`, not its place: the list is built again as the message is delivered.
  const [viewing, setViewing] = useState<string | null>(null)
  const localPictures = useLocalPictures(source.talk)
  const { lines, awaitingFirstPrompt, starting } = useMemo(() => shownLines(session, recorded, sent), [session, recorded, sent])
  const handing = useHandover(chat?.handover ?? null, sessionId, readFor === sessionId ? lines : undefined)
  // Everything the feed is built of is kept between renders: a live state event that leaves the feed alone must not
  // rebuild it, its cost grows with the chat (BTN-1919).
  const feed = useMemo(() => (lines == null ? null : sentFeed(lines, sent)), [lines, sent])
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
  const shared = useCallback((tool: string, index: number) => urls.current.sharedUrl(holderOf(tool), tool, index), [holderOf])
  const media = useMemo(
    () =>
      transcriptMedia(
        all ?? [],
        { image: (tool, index) => urls.current.imageUrl(holderOf(tool), tool, index), file: (name) => urls.current.sentFileUrl(holderOf(name), name), shared, local: localPictures.get },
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
  const pending = (chat?.session ?? ownSession)?.ask?.id
  const found = limitStops(task?.runs, sessionId, task?.hold ?? null)
  const held = found.some((stop) => stop.wait !== null)
  const stops = useMemo(() => found, [JSON.stringify(found)])
  const recordedEntries = useMemo(
    () => (all == null ? null : feedEntries(all.filter((line) => line.ask === undefined || !answered.has(line.ask.id)))),
    [all, answered],
  )
  const entries = useMemo(() => (recordedEntries === null ? null : withLimitStops(recordedEntries, stops)), [recordedEntries, stops])
  const sessionOpener = useRef(task?.onSession)
  sessionOpener.current = task?.onSession
  const openSession = useCallback((id: string) => sessionOpener.current?.(id), [])
  const lastText = useMemo(
    () => entries?.findLastIndex(isAgentText) ?? -1,
    [entries],
  )
  const accepts = chat?.accepts === true
  const accept = useCallback(() => composerRef.current?.accept?.(), [])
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
  // A phone has no status line: the ring in the head opens its facts in a sheet (BTN-1948).
  const status = narrow ? null : <ChatStatus facts={facts} scale={scale} edits={edits} session={listedSession} starting={starting} {...(accountQuiet === undefined ? {} : { quiet: accountQuiet })} />
  // The task panel at the left of the feed; a fix of main has no card, and on a phone the button opens the full card
  // over the chat, which shows again when it closes.
  useChatViewport(dialogRef, narrow)
  const taskPanel = useTaskPanelOpen()
  const cardTask = chat !== undefined && onCard !== undefined && task !== undefined && !isOwnName(task.key) ? task.key : null
  const panel = cardTask !== null && taskPanel.open && !narrow
  const panelShown = panel || (cardTask !== null && taskPanel.leaving && !narrow)
  const toggleTask = () => {
    if (cardTask === null) return
    if (narrow) onCard?.(cardTask)
    else taskPanel.choose(!taskPanel.open)
  }
  const leaveForCard = (key: string) => {
    dialogRef.current?.close()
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
    setMissing(false)
    if (sameTalk) {
      setLines((now) => now ?? undefined)
      return
    }
    pinned.current = true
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
    let timer: ReturnType<typeof setTimeout> | undefined
    let reading = false
    let again = false
    const waitsForCopy = () => copying.current !== null && Date.now() < copying.current.until
    const read = async () => {
      if (reading) {
        again = true
        return
      }
      reading = true
      clearTimeout(timer)
      const from = count.current
      try {
        const found = await transcript(sessionId, from, reader.signal)
        if (!alive) return
        setError(null)
        setTurn(found?.turn ?? null)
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
        } else if (from === 0 || found.lines.length > 0) {
          count.current = from + found.lines.length
          setLines((current) => (from === 0 || current == null ? found.lines : [...current, ...found.lines]))
        }
        const queued = found?.turn?.queued
        if (queued?.length) setSent(now => observeMessages(now, [], queued))
        if (!waits || copying.current === null) setReadFor(sessionId)
      } catch (reason) {
        if (alive) setError(noticeOf(reason))
      }
      reading = false
      if (!alive) return
      if (again) {
        again = false
        void read()
      } else if (waitsForCopy()) timer = setTimeout(() => void read(), COPY_POLL_MS)
      else if (live) timer = setTimeout(() => void read(), POLL_MS)
    }
    const off = live ? onTranscript(sessionId, () => void read()) : undefined
    void read()
    return () => {
      alive = false
      reader.abort()
      clearTimeout(timer)
      off?.()
    }
  }, [sessionId, live, attempt])

  useLayoutEffect(pin, [lines, sent, listed])

  // The feed also changes size without new lines — a message joins the mail list, the composer grows, images and late layout
  // stretch the content after the first scroll: keep a pinned feed at its end.
  useEffect(() => {
    const list = listRef.current
    return list === null ? undefined : watchFeed(list, pin)
  }, [listed])

  // A new send takes the refused lines out of the feed: their text is back in the field, sent again or dropped.
  const addSent = (line: FeedLine, files: File[], midTurn: boolean, first = false): Retract => {
    pinned.current = true
    for (const each of sent) if (each.failed && !each.hidden) each.release?.()
    const entry: SentLine = {
      id: sentCount.current++, line, after: recordedNow.current?.length ?? 0, midTurn, first,
      seenMail: (mail?.mail ?? []).map(letter => letter.id),
      release: localPictures.add(files),
    }
    setSent(now => [...now.flatMap(each => !each.failed ? [each] : each.mailId === undefined ? [] : [{ ...each, hidden: true }]), entry])
    return (landing) => setSent(now => now.map(each => each.id === entry.id ? { ...each, failed: true, landing } : each))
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
  const waitsInBackground = turning?.background != null
  const ends = useMemo(() => turnEnds(entries ?? [], turning), [entries, turning === null, waitsInBackground])
  const turnLine = turning !== null && (
    <TurnLine
      facts={{
        working: true,
        turn,
        lastReplyAt: lines?.findLast(isReply)?.at ?? null,
        answers: [chat?.answeredAt ?? null, delivered.findLast((each) => !each.midTurn)?.line.at ?? null].filter((at) => at !== null),
        delivering: chat?.delivering ?? false,
        background: turning.background == null ? null : { command: turning.background.command, since: turning.lastActivityAt },
      }}
    />
  )

  return (
    <dialog
      ref={dialogRef}
      className={`session-window transcript${openedEmpty ? ' transcript--new' : ''}${chat === undefined ? '' : ' transcript--chat'}${panel ? ' transcript--task' : ''}`}
      aria-label={t.session.transcriptDialog(sessionId.slice(0, 8))}
      onClose={(event) => {
        event.stopPropagation()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation()
        onHotkey(event)
      }}
      onClick={(event) => event.stopPropagation()}
      {...backdrop}
    >
      <div className="transcript__frame">
        {panelShown && chat !== undefined && cardTask !== null && (
          <ChatTaskPanel project={chat.project} task={cardTask} beat={chat.session.lamp} onCard={leaveForCard} slide={taskPanel.moved} leaving={!panel} onLeft={taskPanel.left} />
        )}
        <div className="session-window__body" data-feed-raised={raised || undefined} data-feed-under={under || undefined} {...drop.handlers}>
          {drop.over && (
            <div className="chat__drop" aria-hidden="true">
              {t.session.chat.drop}
            </div>
          )}
          <header className="panel__head">
            {cardTask !== null && <TaskToggle open={panel} narrow={narrow} onToggle={toggleTask} />}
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
            {narrow && <ChatUsageButton facts={facts} scale={scale} />}
            {headMenu}
            <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closeTranscript} onClick={() => dialogRef.current?.close()}>
              <CloseIcon />
            </button>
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
                onSession={task?.onSession === undefined ? undefined : openSession}
              />
            </div>
          ) : null}
          {blank !== undefined && entries?.length === 0 && loader === 'done' && <p className="placeholder transcript__blank">{blank}</p>}
          {foot !== undefined ? (
            <div className="transcript__foot">
              {turnLine}
              {foot({
                status,
                awaitingFirstPrompt,
                handle: composerRef,
                answered,
                onSent: (line, files, midTurn) => addSent(line, files, midTurn, session === null),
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
                          : held
                            ? t.session.chat.limit
                            : t.session.chat.finished
                  }
                  status={status}
                />
              )}
            </div>
          ) : (
            <div className="transcript__foot">
              {handing.error !== null && (
                <p role="alert" className="notice notice--error">
                  {say(handing.error)} <NoticeFixButton project={chat.project} notice={handing.error} />
                </p>
              )}
              {turnLine}
              <ChatComposer
                project={chat.project}
                task={chat.task}
                owner={owner ?? { project: chat.project, task: chat.task }}
                closed={task?.closed === true}
                session={chat.session}
                aside={chat.aside}
                held={held}
                renews={chat.renews}
                accepts={chat.accepts === true}
                mail={chat.mail}
                answered={answered}
                handle={composerRef}
                status={status}
                handing={handing.shown !== null}
                onRenew={handing.press}
                restore={handing.restore}
                onSent={addSent}
              />
            </div>
          )}
        </div>
      </div>
      {viewed >= 0 && (
        <MediaViewer items={media.items} index={viewed} onIndex={view} onClose={() => setViewing(null)} />
      )}
    </dialog>
  )
}

/**
 * The current action and its ticking clock. During delivery the mark under the message takes their place (BTN-1362).
 */
function TurnLine({ facts }: { facts: TurnFacts }) {
  const now = useNow(TICK_MS)
  const phase = turnPhase(facts, now.getTime())
  if (phase === null || phase.kind === 'delivering') return null
  const elapsed = phase.since === null ? null : formatElapsed(now.getTime() - Date.parse(phase.since))
  const doing =
    phase.kind === 'background'
      ? t.session.chat.background(phase.command)
      : phase.kind === 'thinking'
        ? t.session.chat.thinking
        : t.session.chat.running(phase.tool)
  return <TurnRow doing={doing} elapsed={elapsed} since={phase.since} />
}

/**
 * The lamp, the turn's clock as a grey pill of a fixed width, then what the session does: the action's text always starts
 * at one place, and a long one is cut, never the pill (BTN-1427). The pill's tip tells when the turn began.
 */
export function TurnRow({ doing, elapsed, since }: { doing: string; elapsed: string | null; since: string | null }) {
  const pill = elapsed === null ? null : <span className="count-badge transcript__turn-time">{elapsed}</span>
  return (
    <span className="transcript__turn">
      <span className="lamp lamp--working" aria-hidden="true" />
      {pill !== null && since !== null ? (
        <Tipped inline focusable align="start" className="transcript__turn-tip" tip={t.session.chat.turnSince(formatLineTime(since))}>
          {pill}
        </Tipped>
      ) : (
        pill
      )}
      <span className="transcript__turn-text">{doing}</span>
    </span>
  )
}

/** The boat under the user's message while a new session takes it over, with the phase and the time since the press. */
function HandoverLoader({ handover, phase }: { handover: ChatHandover; phase: Exclude<LoaderPhase, 'done'> }) {
  const now = useNow(TICK_MS)
  const elapsed = formatElapsed(Math.max(0, now.getTime() - Date.parse(handover.since)))
  return <Loader phase={phase} label={t.session.chat.handing[handover.phase]} time={elapsed} fit="fill" />
}

export function toggleTip(label: string, keys: string) {
  return <><span>{label}</span><kbd className="tip__keys">{keys}</kbd></>
}

/** The head's switch of the task panel, at the side the panel opens on; on a phone it opens the full card. */
function TaskToggle({ open, narrow, onToggle }: { open: boolean; narrow: boolean; onToggle: () => void }) {
  const { current, mac } = useHotkeyLayout()
  const label = narrow ? t.session.chat.task.card : open ? t.session.chat.task.hide : t.session.chat.task.show
  return (
    <Tipped inline align="start" tip={narrow ? label : toggleTip(label, formatCombo(current.chatTask, mac))}>
      <button
        type="button"
        className={`chat__task-toggle${open ? ' chat__task-toggle--on' : ''}`}
        aria-label={label}
        aria-pressed={narrow ? undefined : open}
        onClick={onToggle}
      >
        <SidebarIcon />
      </button>
    </Tipped>
  )
}

/** The window's title cut to one line: the full one and the session's id in the tip, a press copies the id. */
function WindowTitle({ sessionId, title }: { sessionId: string; title: string }) {
  const [copied, setCopied] = useState(false)
  const tip = sessionId === '' ? [title] : [title, t.session.chat.head.session(sessionId), copied ? t.session.chat.head.copied : t.session.chat.head.copy]
  return (
    <Tipped inline align="start" className="transcript__title-tip" tip={tip.map((line) => <span key={line} className="transcript__tip-line">{line}</span>)}>
      <button
        type="button"
        className="panel__title transcript__title"
        onClick={() => {
          if (sessionId !== '') void navigator.clipboard?.writeText(sessionId).then(() => setCopied(true), () => {})
        }}
        onBlur={() => setCopied(false)}
      >
        {title}
      </button>
    </Tipped>
  )
}
