import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { noticeOf } from '../../../src/notice/notice.js'
import { useDialogHotkey } from '../hotkeys/useHotkeys.js'
import { t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { useLive } from '../live/context.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Band } from '../ui/blocks.js'
import { useLastEscape } from '../ui/lastEscape.js'
import { Loader } from '../ui/Loader.js'
import { useLoader } from '../ui/loaderPhase.js'
import type { ComposerHandle } from './ChatComposer.js'
import { useChatViewport } from './useChatViewport.js'
import { FeedEnd } from './FeedEnd.js'
import { ChatFeed } from './chatFeed.js'
import { useFeedJump } from './feedJump.js'
import { useFeedPin } from './feedPin.js'
import { OlderRow } from './OlderRow.js'
import { ChatStatus, useStatusFacts } from './ChatStatus.js'
import { chatEdits } from './chatEdits.js'
import { escapeFull, waitsIn } from './ChatMini.js'
import { ChatFrame, togglePanel } from './ChatSidePanel.js'
import { PanelStartContext } from './startFiles.js'
import { TabHost } from './liveTabs.js'
// This, and the two bare imports below, keep the order of the stylesheets: the modules that use them come later.
import './panelKinds.js'
import { ChatPanelOpen } from './useChatPanel.js'
import { ChatMedia } from './chatMedia.js'
import { ChatFiles } from './feedFiles.js'
import { ChatPlacesLink } from './chatPlaces.js'
import './ChatTaskPanel.js'
import { MediaViewer } from './MediaViewer.js'
import { TranscriptLines, UserBubble } from './TranscriptLines.js'
import { HandoverLoader } from './TranscriptParts.js'
import { useSignInEntry } from './SignInCard.js'
import { turnSession } from './turnPhase.js'
import './TurnLine.js'
import { useFileDrop } from './useFileDrop.js'
import { SelectionReply, replyTarget } from './SelectionReply.js'
import { ChatTaskRefs } from './ChatTaskRefs.js'
import { UsualContext } from './usualTimes.js'
import { ChecksContext } from './checkRuns.js'
import { ChecksList } from './ChatChecks.js'
import { CommandStopContext } from './CommandStop.js'
import { CallFocus } from './ToolCalls.js'
import { CallSources } from './CallBody.js'
import { ReadFailure } from './ReadFailure.js'
import type { TranscriptWindowProps } from './transcriptProps.js'
import { useTranscriptFeed } from './useTranscriptFeed.js'
import { useTranscriptRead } from './useTranscriptRead.js'
import { useSending } from './useSending.js'
import { useFeedEntries } from './useFeedEntries.js'
import { useFeedMedia, useViewerGone } from './useFeedMedia.js'
import { lastCheck, useSessionChecks } from './useSessionChecks.js'
import { useChatSide } from './useChatSide.js'
import { useTurnLine } from './useTurnLine.js'
import { TranscriptHead } from './TranscriptHead.js'
import { TranscriptPanels } from './TranscriptPanels.js'
import { TranscriptFoot } from './TranscriptFoot.js'
import './transcript.css'
// After the two it corrects: the chat's own layout and the task panel's (chatTask.css).
import './chatPanel.css'
import './chatMini.css'

/** The whole transcript of a session: prompts, texts uncut, tool calls with their shell commands; with `chat`, a reply box under it. */
export function TranscriptWindow({ sessionId: session, account, live, chat, task, onCard, onClose, onBack, foot, known, blank, lead, feedTop, headMenu, initialPrompt, mail: ownMail, session: ownSession, launching, rename, accountQuiet, onOtherAccount, oneTalk, panelKey, packagesOf, packages, readOnly = false, machine, openAt }: TranscriptWindowProps) {
  const actions = useLive()
  const { transcript, onTranscript, state } = actions
  const mail = chat?.mail ?? ownMail ?? (task?.project && session ? state?.mailbox[session] : undefined)
  const sessionId = session ?? ''
  const [openedEmpty] = useState(session === null)
  const [openingTitle] = useState(task?.title)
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
  const pinning = useFeedPin(listRef, '.transcript__lines')
  const { pinned, pin, hush, keepPlace, handlers: pinHandlers, raised, under, away, toEnd, release, reveal } = pinning

  const feed = useTranscriptFeed({ session, sessionId, initialPrompt, mail, handover: chat?.handover ?? null, project: task?.project ?? chat?.project, transcript, list: listRef, away, keepPlace })
  const { older, past, filled, missing, turn, commands, error, starting, awaitingFirstPrompt, lines, news, handing, usual, all, marks } = feed
  const chatFeed = useMemo(() => ({ list: listRef, reveal, reach: (at: string) => older.load({ at }) }), [])
  const { answered, asks, limited, onPage, entries, prepended, lastText, said } = useFeedEntries(feed, sessionId, task)
  const viewer = useFeedMedia(actions, feed, live)
  const { calls, shared, files, media, viewed, view, closeViewer } = viewer

  // An answered question shows as the card of its answer; the one the session waits on is a folded line, its form under the chat.
  // A project chat passes its session as `session`, not `chat` (EKR-179).
  const waiting = (chat?.session ?? ownSession)?.ask
  const pending = waiting?.id
  const sessionOpener = useRef(task?.onSession)
  sessionOpener.current = task?.onSession
  const openSession = useCallback((id: string) => sessionOpener.current?.(id), [])
  const accepts = chat?.accepts === true
  const accept = useCallback(() => composerRef.current?.accept?.(), [])
  const signIn = useSignInEntry(sessionId, entries, onOtherAccount, shut)
  const edits = chatEdits(state?.diffs, task)
  // Files dropped anywhere on the chat window join the composer's list, not only on its small field.
  const drop = useFileDrop(chat !== undefined || foot !== undefined, (files) => composerRef.current?.attach(files), (read) => {
    // The field of the chat it was dropped on, however long the file takes to come.
    const field = composerRef.current
    void read().then((file) => field?.attach([file]), (error: unknown) => field?.refuse(noticeOf(error)))
  })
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
  // The checks the session ran, in the side panel's tab and as a chip of the last one under the field.
  const canCheck = chat !== undefined || foot !== undefined
  /** The person writes here, so they open tabs of their own too (BTN-2382). */
  const starts = canCheck && !readOnly && task?.closed !== true
  const working = (chat?.session ?? ownSession) === undefined ? turn?.tool != null : turnSession(chat?.session, ownSession, false) !== null
  const checks = useSessionChecks({ canCheck, project: task?.project ?? chat?.project, lines, live, working, call: turn?.tool ?? null, commands })
  const holdEnd = () => {
    pinned.current = true
    pin()
  }
  const { focus, jump, hidden, missed } = useFeedJump(listRef, { listed, lines: onPage, release, hush, reveal, holdEnd, openAt, load: older.load })
  const jumpFromChecks = useCallback((tool: string) => {
    checks.setScreen(false)
    jump(tool)
  }, [])
  useChatViewport(dialogRef, narrow)
  const beside = useChatSide({ sessionId, narrow, canCheck, starts, state, lines, all, commands, media, files, closeViewer, checks, composer: composerRef, dialog: dialogRef, chat, task, onCard, panelKey, packagesOf, packages, machine })
  const { side, panelStart, places, tabHost, siteHint, chatFiles, paneled, hasPanel, panel } = beside
  const { chip, sheet } = lastCheck(checks.last, beside.openChecks)
  // A phone has no status line: the ring in the head opens its facts in a sheet (BTN-1948).
  const status = narrow ? null : <ChatStatus facts={facts} scale={scale} edits={edits} session={listedSession} starting={starting} check={chip} {...(accountQuiet === undefined ? {} : { quiet: accountQuiet })} />
  const checksList = <ChecksList blocks={checks.blocks} usual={usual} onCall={jumpFromChecks} />
  const leaveForCard = (key: string) => {
    shut()
    onCard?.(key)
  }
  const onHotkey = useDialogHotkey('chatTask', beside.toggleTask)
  const onPanelHotkey = useDialogHotkey('chatPanel', () => togglePanel(side, dialogRef.current))

  useLayoutEffect(() => {
    // Otherwise the dialog focuses its first focusable element, the head's title, and its tip opens at once.
    // React's `autoFocus` sets no attribute, and the dialog looks only at the attribute.
    closeRef.current?.setAttribute('autofocus', '')
    dialogRef.current?.showModal()
  }, [])

  // The order of these matters: their effects run as they stand here.
  useViewerGone(viewer, all)
  const { retry } = useTranscriptRead({ feed, sessionId, live, session: listedSession, oneTalk, mail, listed, list: listRef, pin: pinning, transcript, onTranscript, closeViewer })
  const addSent = useSending(feed, mail, pinned)

  const { stopFailure, turnLine, placed, ends } = useTurnLine({ sessionId, chat, ownSession, feed, usual, entries, feedChecks: checks.feedChecks, launching, live, foot })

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
        <TranscriptPanels beside={beside} checks={checks} list={checksList} narrow={narrow} canCheck={canCheck} task={task} beat={chat?.session.lamp ?? ''} onCard={leaveForCard} />
        <div className="session-window__body" data-feed-raised={raised || undefined} data-feed-under={under || undefined} {...drop.handlers}>
          {drop.over && (
            <div className="chat__drop" aria-hidden="true">
              {t.session.chat.drop}
            </div>
          )}
          <TranscriptHead
            sessionId={sessionId}
            narrow={narrow}
            canCheck={canCheck}
            beside={beside}
            openingTitle={openingTitle}
            awaitingFirstPrompt={awaitingFirstPrompt}
            account={account}
            chat={chat}
            task={task}
            rename={rename}
            headMenu={headMenu}
            facts={facts}
            state={state}
            scale={scale}
            check={sheet}
            closeRef={closeRef}
            onShut={shut}
          />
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
                <ChecksContext.Provider value={checks.feedChecks}>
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
            <TranscriptFoot
              foot={foot}
              chat={chat}
              task={task}
              live={live}
              sessionId={sessionId}
              unstarted={session === null}
              mail={mail}
              status={status}
              awaitingFirstPrompt={awaitingFirstPrompt}
              handle={composerRef}
              answered={answered}
              siteHint={siteHint}
              stopFailure={stopFailure}
              turnLine={turnLine}
              limited={limited}
              handing={handing}
              onSent={addSent}
            />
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
        <MediaViewer items={media.items} index={viewed} onIndex={view} onClose={closeViewer} onBeside={beside.viewBeside} />
      )}
    </dialog>
  )
}
