import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { FilesState, PageState, TabFrame as Frame, TabInput, TabVideo } from '../../../src/browser/live.js'
import { bareAddress } from '../../../src/browser/mirror-look.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { agentTabs, useAgentTab } from '../desktop/agentTabs.js'
import { appSites, appTabs, watchAppTab } from '../desktop/tabs.js'
import { appSignIns, machineSignIns, type SignInsSource } from '../live/signIns.js'
import { SignIns } from './SignIns.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { useLive } from '../live/context.js'
import { chooseView, siteOf, useChosenView } from '../live/tabViews.js'
import { playsSound, SoundPlayer } from '../live/soundPlayer.js'
import type { TabMirror, TabWatch, TabWatchOptions, TabWatchState } from '../live/tab.js'
import { useTheme } from '../theme.js'
import { Band } from '../ui/blocks.js'
import { FoldPresence } from '../ui/Fold.js'
import { CheckIcon, CloseIcon, CopyIcon, KeyboardIcon, MoveInIcon, NextIcon, OpenOutIcon, PrevIcon, RefreshIcon, SignOutIcon, SlidersIcon, SoundIcon, VideoIcon } from '../ui/icons.js'
import { useNavigate } from 'react-router'
import { SETTING_PARAM } from '../search/settings.js'
import { MoreMenu, type MoreItem } from '../ui/MoreMenu.js'
import { Tipped } from '../ui/Tipped.js'
import { canCopy, useCopied } from '../ui/useCopied.js'
import { useConsentShown, useTabAsks } from './consentPlace.js'
import { ConsentSpot } from './ConsentSpot.js'
import { engineDetail } from './browserOffer.js'
import { TabFrame, type TabStatus } from './ChatSidePanel.js'
import { ChatDownloads } from './ChatDownloads.js'
import { DropBands, useLiveDrop } from './LiveDrop.js'
import { FileAskCard } from './LiveFiles.js'
import { CopyText, CutLine, DownloadButton, fileStatus, LookSwitch, SourceView, useTabFile } from './FileTab.js'
import type { FileLook } from './feedFiles.js'
import { takesLoader } from './fileOpening.js'
import { FieldCard } from './LivePicker.js'
import { LivePicture, type PictureHandle } from './LivePicture.js'
import { NativePicture } from './NativePicture.js'
import { PickButton } from './PickButton.js'
import { usePickKeys } from './usePickKeys.js'
import { againOf, answerAsk, forgetRefusal, useAsked, isFileAt, namedAfter, openTab as openForPerson, opensHere, shownAddress, tabTitle, tabWays, takeRefusal, useTabHost, type TabHostState } from './liveTabs.js'
import { isOldAppTab } from './chatTabs.js'
import { useOpenTab, type TabViewProps } from './useChatPanel.js'
import { useFilePlaces } from './useFilePlaces.js'
import { useLivePlaces, type PointMode } from './useLivePlaces.js'
import { useOpenedTabs } from './useOpenedTabs.js'
import { WallBand, wallShown } from './WallBand.js'
import './permission.css'
import './liveTab.css'

/** How often a tab asks whether the browser being installed has come. */
const ENGINE_MS = 5_000
const COPIED_MS = 2_000
/** The app tells of a tab it has got sooner than this. */
const MOVED_MS = 5_000
/** The pages whose line about an inexact mirror the person has closed: it does not come back to them. */
const toldOff = new Set<string>()
/** The tab is there no more: **Open again** brings it anew. */
const isClosed = (why: Notice) => why.code === 'browser.noTab' || why.code === 'browser.tabClosed' || why.code === 'browser.tabCrashed'

/** A page of the session's browser, live: a person sees it and drives it (BTN-2221, `docs/browser/live.md`). */
export function LiveTab(props: TabViewProps) {
  const host = useTabHost()
  const inApp = useAgentTab(host, props.tab.ref)
  /** It has stood in the app since it was shown, or was opened there again: one that goes after that was closed. */
  const [here, setHere] = useState(false)
  const session = host?.session ?? ''
  const asked = useAsked(session, props.tab.ref)
  useEffect(() => {
    if (inApp === null) return
    setHere(true)
    answerAsk(session, props.tab.ref)
  }, [inApp, asked])
  if (host === null || session === '') return <TabFrame status={{ is: 'gone', text: t.session.chat.live.closed }} onClose={props.onClose} />
  const old = isOldAppTab(props.tab.ref)
  const comes = asked && inApp === null && host.project !== undefined && agentTabs() !== null
  const back = props.tab.app === true && inApp === null && !here && agentTabs() !== null
  // With nothing to open, or a file of the chat, the tab is only watched: it says itself what became of it.
  const what = old ? { ...(props.tab.url !== undefined && props.tab.url !== '' && { url: props.tab.url }) } : againOf(props.tab, props.tab.url ?? '')
  if ((old || comes || back) && what !== null && !('show' in what))
    return (
      <Again
        {...props}
        host={host}
        what={what}
        asked={comes}
        onOpened={() => {
          setHere(true)
          answerAsk(session, props.tab.ref)
        }}
      />
    )
  return <Live key={`${session} ${inApp ?? ''}`} {...props} host={host} inApp={inApp} />
}

/**
 * The person's tab of an earlier run of the app opens there again at its last address (`docs/desktop/tabs.md`); one that
 * did not open at all says why first. `old` — one from before BTN-2473: it gets a name of the session.
 */
function Again({ tab, onClose, host, what, asked, onOpened }: TabViewProps & { host: TabHostState; what: Parameters<typeof openForPerson>[1]; asked: boolean; onOpened: () => void }) {
  const openTab = useOpenTab()
  const [why, setWhy] = useState<Notice | null>(() => takeRefusal(host.session, tab.ref))
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (attempt === 0 && why !== null) return
    let left = false
    setWhy(null)
    forgetRefusal(host.session, tab.ref)
    openForPerson(host, what).then(
      ({ ref, app }) => {
        if (left) return
        if (ref === tab.ref) return onOpened()
        const { app: _, ...kept } = tab
        openTab({ ...kept, ref, ...(app === true && { app }) })
        onClose()
      },
      (error: unknown) => {
        if (left) return
        const why = noticeOf(error)
        // It stands in the app on another computer: it is watched from there.
        if (asked && why.code === 'browser.inApp') return answerAsk(host.session, tab.ref)
        setWhy(why)
      },
    )
    return () => void (left = true)
  }, [attempt])
  return <TabFrame status={why === null ? { is: 'loading' } : { is: 'error', error: why, onRetry: () => setAttempt((now) => now + 1) }} onClose={onClose} />
}

/** `inApp` — the id of a session's tab that stands in this very app (`docs/browser/app.md`). */
function Live({ tab, onClose, onTell, onRename, strip, host, inApp }: TabViewProps & { host: TabHostState; inApp: string | null }) {
  const { state } = useLive()
  const words = t.session.chat.live
  const { session, project } = host
  /** The app the tab stands in. */
  const app = inApp !== null ? appTabs() : null
  /** It leaves the strip with its page, as in any browser: one the person opened, and a window of a site. */
  const leaves = app !== null && (tab.app === true || /^popup-\d+$/.test(tab.ref))
  const [at, setAt] = useState<TabWatchState>({ at: 'opening' })
  const [page, setPage] = useState<PageState | null>(null)
  const [files, setFiles] = useState<FilesState | null>(null)
  const [seen, setSeen] = useState(app !== null)
  const [goesOn] = useState(() => takesLoader(session, tab.ref))
  const [keys, setKeys] = useState(false)
  /** The window of sign-ins is open over the browser it was opened for. */
  const [signIns, setSignIns] = useState<SignInsSource | null>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  /** Why the tab did not open: nothing is watched until it does. */
  const [refused, setRefused] = useState<Notice | null>(() => (inApp === null ? takeRefusal(session, tab.ref) : null))
  const [opening, setOpening] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [moving, setMoving] = useState(false)
  const [notMoved, setNotMoved] = useState<Notice | null>(null)
  const [attempt, setAttempt] = useState(0)
  const watch = useRef<TabWatch | null>(null)
  const drop = useLiveDrop(watch)
  /** Plays the tab's sound (BTN-2481), only while the person has it on. */
  const player = useRef<SoundPlayer | null>(null)
  const [sound, setSound] = useState(false)
  useEffect(() => () => player.current?.close(), [])
  const picture = useRef<PictureHandle | null>(null)
  /** The first frame comes before there is a picture to draw it on. */
  const first = useRef<Frame | null>(null)
  /** As `first`; the next part of the mirror comes once this one is drawn. */
  const firstPieces = useRef<{ piece: TabVideo; done: () => void; lost: (error: unknown) => void }[]>([])
  const firstMirror = useRef<{ mirror: TabMirror; done: () => void } | null>(null)
  const canMirror = app === null && tabWays.mirrors
  const site = siteOf(page?.url ?? tab.url ?? '')
  /** The site whose page could not be drawn here: it is a video until the person asks for the page again. */
  const [failed, setFailed] = useState<string | null>(null)
  const fails = useRef(() => {})
  fails.current = () => setFailed(site)
  const chosen = useChosenView(site)
  /** The page is drawn here from its markup (BTN-2369), not shown as video. */
  const mirrored = canMirror && failed !== site && (chosen ?? (state?.config?.shared.browserVideo === true ? 'video' : 'mirror')) === 'mirror'
  /** The site is shown in the theme of this page (BTN-2441). */
  const dark = useTheme() === 'dark'
  /** The room the panel gives the page: two windows on one tab may give it two, and `size` is what it has. */
  const sized = useRef<{ width: number; height: number } | null>(null)
  const told = useRef(onTell)
  told.current = onTell
  const shut = useRef(onClose)
  shut.current = onClose
  const placed = useRef<TabWatchOptions['onPlace']>(() => {})

  const watching = refused === null
  useEffect(() => {
    if (!watching) return
    const has = ({ width, height }: { width: number; height: number }) => {
      setSize((now) => (now?.width === width && now.height === height ? now : { width, height }))
      setSeen(true)
    }
    const options: TabWatchOptions = {
      session,
      tab: tab.ref,
      dark,
      ...(mirrored && {
        onMirror: (mirror) => {
          if (mirror === null) return fails.current()
          has(mirror.head)
          if (picture.current !== null) return picture.current.mirror?.(mirror)
          return new Promise((done) => (firstMirror.current = { mirror, done }))
        },
      }),
      onVideo: (piece) => {
        has(piece.info)
        if (picture.current !== null) return picture.current.film?.(piece)
        return new Promise((done, lost) => firstPieces.current.push({ piece, done, lost }))
      },
      onFrame: (frame) => {
        has(frame.info)
        if (picture.current !== null) return picture.current.draw(frame)
        first.current = frame
      },
      onSound: (piece) => player.current?.play(piece),
      onFiles: setFiles,
      onPage: setPage,
      onPlace: (picked, jpeg) => placed.current(picked, jpeg),
      onState: (next) => {
        // The picture it had is of a browser that is gone: the next one is waited for anew.
        if (next.at === 'restarting') setSeen(false)
        setAt(next)
      },
    }
    // A site that closes its window closes the tab, as in any browser.
    const onState = (state: TabWatchState) => (leaves && state.at === 'over' && state.notice.code === 'browser.tabClosed' ? shut.current() : setAt(state))
    const opened = app === null ? tabWays.watch(options) : watchAppTab(app, { ...options, tab: inApp!, onState, project: project ?? '' })
    watch.current = opened
    if (player.current !== null) opened.sound?.(true)
    if (sized.current !== null) opened.input({ kind: 'size', ...sized.current })
    return () => {
      watch.current = null
      first.current = firstMirror.current = null
      firstPieces.current = []
      opened.close()
    }
  }, [session, tab.ref, watching, attempt, mirrored])
  useEffect(() => watch.current?.theme?.(dark), [dark])

  const onSize = (next: { width: number; height: number }) => {
    sized.current = next
    watch.current?.input({ kind: 'size', ...next })
  }
  const input = useCallback((next: TabInput) => watch.current?.input(next), [])
  const pictureRef = useCallback((next: PictureHandle | null) => {
    picture.current = next
    if (next === null) return
    if (first.current !== null) void next.draw(first.current).catch(() => {})
    if (firstMirror.current !== null) void next.mirror?.(firstMirror.current.mirror).then(firstMirror.current.done)
    for (const { piece, done, lost } of firstPieces.current.splice(0)) void next.film?.(piece).then(done, lost)
    first.current = firstMirror.current = null
  }, [])

  const onSound = (on: boolean) => {
    player.current?.close()
    player.current = on ? new SoundPlayer() : null
    watch.current?.sound?.(on)
    setSound(on)
  }
  const onAsVideo = (on: boolean) => {
    setFailed(null)
    chooseView(site, on ? 'video' : 'mirror')
  }
  const mirroring = useMemo(() => ({ onFailed: () => fails.current(), onEmptied: () => setAttempt((now) => now + 1) }), [])

  const live = watching && at.at === 'live'
  /** Where the page is, before the browser has told: the file, when the tab was opened with one. */
  const onFile = tab.file !== undefined && (page === null || isFileAt(page.url, tab.file.path))
  const [look, setLook] = useState<FileLook>('preview')
  const source = onFile && look === 'source'
  const file = useTabFile(tab.file?.ref, source)
  const fileText = useFilePlaces({ tab, file: onFile && file.source !== null ? { ref: tab.file!.ref, name: file.source.name, kind: file.kind } : null, read: file.read, look, onLook: setLook })
  const openTab = useOpenTab()
  const showAll = useOpenedTabs(page, strip)
  // The tab is named after the file, without its extension: off the file that name says nothing. The person's own still wins.
  const name = !onFile && tab.file !== undefined && namedAfter(tab.ref, tab.file.path) ? null : tab.ref
  const title = onFile && file.source !== null && !page?.label ? file.source.name : tabTitle(name, page)
  const address = page === null ? tab.url ?? '' : shownAddress(page.url)
  useEffect(() => {
    if (page !== null) told.current?.({ title: title ?? words.untitled, ...(address !== '' && { url: address }) })
  }, [page === null, title, address])
  useEffect(() => {
    onRename?.(live ? (name) => input({ kind: 'name', name }) : null)
    return () => onRename?.(null)
  }, [live])

  const over = refused ?? (at.at === 'over' ? at.notice : null)
  const places = useLivePlaces({ tab: { ref: tab.ref, title: title ?? words.untitled }, page, live, over: over !== null, watch: `${watching} ${attempt}`, input, picture })
  placed.current = places.onPlace
  const view = useRef<HTMLDivElement>(null)
  /** A tab of the app with no page yet. */
  const blank = app !== null && (page === null || (page.url === '' && !page.loading))
  /** The row's buttons are not greyed. */
  const pointable = live && !source && !blank
  const onPickKey = (next: PointMode) => {
    if (places.mode === next) places.setMode(null)
    else if (pointable && places.takes) places.setMode(next)
  }
  const pickKeys = usePickKeys(view, onPickKey)
  const openAgain = async (url = address) => {
    const what = againOf(tab, url)
    if (what === null) return
    setOpening(true)
    try {
      if ('show' in what) {
        const opened = await tabWays.open(session, { file: what.show })
        if (opened !== tab.ref) {
          openTab({ ...tab, ref: opened })
          onClose()
          return
        }
      } else await openForPerson(host, what)
      forgetRefusal(session, tab.ref)
      setInstalling(false)
      setSeen(false)
      setPage(null)
      setAt({ at: 'opening' })
      setRefused(null)
      setAttempt((now) => now + 1)
    } catch (error) {
      setRefused(noticeOf(error))
    } finally {
      setOpening(false)
    }
  }
  const again = useRef(openAgain)
  again.current = openAgain
  const waitsForEngine = installing && over?.code === 'browser.noEngine'
  useEffect(() => {
    if (!waitsForEngine) return
    const timer = setInterval(() => void again.current(), ENGINE_MS)
    return () => clearInterval(timer)
  }, [waitsForEngine])
  const getEngine = async () => {
    setInstalling(true)
    try {
      await tabWays.install(session)
    } catch (error) {
      setInstalling(false)
      setRefused(noticeOf(error))
    }
  }

  /** It is watched from the person's app on another computer. */
  const away = at.at === 'live' && at.app === true
  const home = inApp !== null || away || tab.file !== undefined ? null : agentTabs()
  const openHere = async () => {
    setMoving(true)
    setNotMoved(null)
    try {
      await tabWays.move(session, tab.ref, home!.id)
    } catch (error) {
      setNotMoved(noticeOf(error))
      setMoving(false)
    }
  }
  useEffect(() => {
    if (!moving) return
    const timer = setTimeout(() => setMoving(false), MOVED_MS)
    return () => clearTimeout(timer)
  }, [moving])

  const go = (url: string) => {
    if (live) input({ kind: 'url', url })
    else void openAgain(url)
  }

  let status: TabStatus = seen ? { is: 'ready' } : { is: 'loading', goesOn }
  if ((opening && !waitsForEngine) || moving) status = { is: 'loading' }
  else if (over !== null) status = statusOf(over)
  else if (at.at === 'restarting') status = { is: 'loading', label: words.restarting }

  function statusOf(why: Notice): TabStatus {
    if (why.code === 'browser.noEngine') {
      const detail = engineDetail(why.cause)
      return {
        is: 'gone',
        text: words.noEngine,
        ...(detail !== undefined && { detail }),
        action: (
          <button type="button" className="button button--primary" disabled={waitsForEngine} aria-busy={waitsForEngine || undefined} onClick={() => void getEngine()}>
            {waitsForEngine ? words.installing : words.install}
          </button>
        ),
      }
    }
    if (isClosed(why)) {
      const text = why.code === 'browser.tabCrashed' ? words.crashed : words.closed
      if (againOf(tab, address) === null) return { is: 'gone', text, detail: words.askSession }
      return {
        is: 'gone',
        text,
        action: (
          <button type="button" className="button button--primary" onClick={() => void openAgain()}>
            {words.openAgain}
          </button>
        ),
      }
    }
    if (why.code === 'browser.inApp') {
      return {
        is: 'gone',
        text: words.inApp,
        detail: words.inAppHint,
        action: (
          <button type="button" className="button" onClick={() => watch.current?.retry()}>
            {words.checkAgain}
          </button>
        ),
      }
    }
    return { is: 'error', error: why, onRetry: refused === null ? () => watch.current?.retry() : () => void openAgain() }
  }

  const shows = status.is === 'ready'
  const { mode, marks, under, onPick, onMark, onPoint, onMoved } = places
  const picturing = { onInput: input, onKeys: setKeys, handle: pictureRef, mode, marks, under, onPick, onMark, onPoint, onMoved, pickKeys, onPickKey }
  const [, closedLine] = useState(0)
  const tabInApp = app !== null || away
  const onHere = home !== null && live && !blank ? () => void openHere() : undefined
  /** The app's sites on its tab, and on a closed one that **Open again** would bring into it; else the machine's. */
  const onSignIns = () => {
    const again = againOf(tab, address)
    // A file of the chat opens on the machine, even when pressed in the app.
    const comesHere = over !== null && isClosed(over) && (again === null || !('show' in again)) && project !== undefined && agentTabs() !== null
    setSignIns(app !== null || comesHere ? appSignIns(session, project ?? '', appSites()) : machineSignIns(session))
  }
  /** A captcha or a refusal of the browser (BTN-2705). */
  const wall = live && !source ? wallShown(page, mirrored, tabInApp) : null
  /** The mirror of this page differs from it even drawn anew (BTN-2483); behind a wall that is no news. */
  const inexact = mirrored && live && page?.wall === undefined && page?.inexact !== undefined && page.inexact === bareAddress(page.url) && !toldOff.has(page.inexact) ? page.inexact : null
  const consent = useConsentShown(host.chat, tab.ref)
  const asks = useTabAsks(host.chat, tab.ref)
  const frame = (
    <TabFrame
      // The source has a frame of its own over the picture, which must stay as it is: a new one is blank until the page changes.
      status={source ? { is: 'ready' } : status}
      onClose={onClose}
      onSize={onSize}
      tools={
        <Tools
          session={session}
          chat={host.chat}
          page={page}
          address={address}
          live={pointable}
          file={onFile && file.source !== null && file.url !== null && (
            <>
              <LookSwitch look={look} onLook={setLook} />
              <span className="file-tools__room" />
              {source && file.read.is === 'read' && file.read.start.text !== '' && <CopyText text={file.read.start.text} whole={file.read.start.whole} />}
            </>
          )}
          download={onFile && file.source !== null && file.url !== null && <DownloadButton name={file.source.name} url={file.url} />}
          onHub={host.onHub}
          {...(onHere !== undefined && { onHere })}
          inApp={app !== null}
          onSignIns={onSignIns}
          onInput={input}
          onGo={go}
          onKeyboard={() => {
            places.setMode(null)
            picture.current?.focus()
          }}
          {...(canMirror && { asVideo: !mirrored, onAsVideo })}
          // A button only for a page that sounds, and for turning off what was turned on.
          {...(app === null && playsSound() && (sound || page?.audible === true) && { sound, onSound })}
          takes={places.takes}
          mode={places.mode}
          onMode={places.setMode}
        />
      }
      // Under the source it is there too, only empty: without it the box, and the page with it, would change the size.
      foot={<Foot page={shows && !source ? page : null} lost={shows && !source && at.at === 'lost'} asks={asks} away={away} keys={keys && !source} size={shows && !source && !blank ? size : null} />}
    >
      <div ref={view} className={`live-tab${at.at === 'lost' ? ' live-tab--lost' : ''}${app === null ? '' : ' live-tab--app'}`}>
        {app === null ? <LivePicture mirror={mirrored ? mirroring : null} page={page} live={live} onDrop={drop.onDrop} {...picturing} /> : <NativePicture tabs={app} id={inApp!} shows={!blank} {...picturing} />}
        <div className="live-tab__over">
          <FoldPresence>
            {notMoved !== null && (
              <Band tone="error" className="live-tab__failed">
                <span role="alert">{say(notMoved)}</span>
              </Band>
            )}
          </FoldPresence>
          <FoldPresence>
            {places.failed && (
              <Band
                tone="error"
                className="live-tab__failed"
                action={
                  <button type="button" className="icon-button" aria-label={t.common.close} onClick={places.dismiss}>
                    <CloseIcon />
                  </button>
                }
              >
                <span role="alert">{words.point.failed}</span>
              </Band>
            )}
          </FoldPresence>
          <DropBands drop={drop} />
          <ConsentSpot owner={host.chat} shown={shows ? consent : null} onTab />
          <FoldPresence>
            {wall !== null && (
              <WallBand
                wall={wall}
                url={page!.url}
                address={opensHere(address, { page: location.hostname, onHub: host.onHub }) === 'yes' ? address : null}
                tabInApp={tabInApp}
                {...(onHere !== undefined && { onHere })}
                {...(mirrored && { onVideo: () => onAsVideo(true) })}
                onClosed={() => closedLine((now) => now + 1)}
              />
            )}
          </FoldPresence>
          <FoldPresence>
            {inexact !== null && !source && (
              <Band
                tone="warn"
                className="live-tab__failed"
                action={
                  <>
                    <button type="button" className="button button--small" onClick={() => onAsVideo(true)}>
                      {words.inexactVideo}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t.common.close}
                      onClick={() => {
                        toldOff.add(inexact)
                        closedLine((now) => now + 1)
                      }}
                    >
                      <CloseIcon />
                    </button>
                  </>
                }
              >
                <span role="status">{words.inexact}</span>
              </Band>
            )}
          </FoldPresence>
          <FoldPresence>
            {files?.ask != null && <FileAskCard key={files.ask.id} ask={files.ask} onGive={(chosen) => watch.current?.give(files.ask!.id, chosen) ?? Promise.resolve()} />}
          </FoldPresence>
          <FoldPresence>
            {live && page?.picker != null && page.picker.type !== 'select' && page.picker.type !== 'datalist' && (
              <FieldCard key={page.picker.id} picker={page.picker} onPick={(value) => input({ kind: 'pick', id: page.picker!.id, value })} />
            )}
          </FoldPresence>
          <FoldPresence>
            {page?.failed != null && (
              <Band
                tone="error"
                className="live-tab__failed"
                // The tabs the agent opened by itself are not in the strip: without them there may be nothing to close.
                {...(page.failed.code === 'browser.popupFull' &&
                  showAll !== null && {
                    action: (
                      <button type="button" className="button button--small" onClick={showAll}>
                        {words.showTabs}
                      </button>
                    ),
                  })}
              >
                <span role="alert">{say(page.failed)}</span>
              </Band>
            )}
          </FoldPresence>
        </div>
        {source && (
          <div className="file-view__over">
            <TabFrame status={fileStatus(file.read, file.again)} onClose={onClose} foot={file.read.is === 'read' && <CutLine start={file.read.start} raw />}>
              {file.read.is === 'read' && <SourceView text={file.read.start.text} kind={file.kind} box={fileText.box} />}
              {fileText.menu}
            </TabFrame>
          </div>
        )}
      </div>
    </TabFrame>
  )
  return (
    <>
      {frame}
      {/* Beside the frame, not inside: a closed or failed tab draws no content of its own (BTN-2864). */}
      {signIns !== null && createPortal(<SignIns source={signIns} project={project ?? null} onClose={() => setSignIns(null)} />, document.body)}
    </>
  )
}

interface ToolsProps {
  session: string
  chat: string
  page: PageState | null
  address: string
  live: boolean
  /** A page of a file of the chat: the switch of its look in place of an address nobody reads, and its download. */
  file: ReactNode
  download: ReactNode
  /** The tab is on the machine of the hub, or on this very one. */
  onHub: boolean
  /** Moves the session's tab into this app. */
  onHere?: () => void
  /** The tab stands in this app, which has its keyboard itself. */
  inApp: boolean
  /** Opens the window of the browser's sign-ins (BTN-2704). */
  onSignIns: () => void
  onInput: (input: TabInput) => void
  onGo: (url: string) => void
  onKeyboard: () => void
  /** Absent — the page has one way to be shown. */
  asVideo?: boolean
  onAsVideo?: (on: boolean) => void
  /** Whether the person hears the tab; absent — there is nothing to hear. */
  sound?: boolean
  onSound?: (on: boolean) => void
  /** The chat has a field for a remark to a place of the page. */
  takes: boolean
  mode: PointMode | null
  onMode: (mode: PointMode | null) => void
}

const MODES = ['element', 'area'] as const

function Tools({ session, chat, page, address, live, file, download, onHub, onHere, inApp, onSignIns, onInput, onGo, onKeyboard, asVideo, onAsVideo, sound, onSound, takes, mode, onMode }: ToolsProps) {
  const words = t.session.chat.live
  const coarse = useCoarsePointer()
  const navigate = useNavigate()
  const { copied, press } = useCopied(COPIED_MS)
  const loading = page?.loading === true
  const here = opensHere(address, { page: location.hostname, onHub })
  const open: MoreItem = {
    label: words.open,
    icon: <OpenOutIcon />,
    ...(here === 'yes' ? { href: address } : { problem: here === 'elsewhere' ? words.openElsewhere : words.openNothing }),
    pick: () => {},
  }
  // A tab of a file has its download in the row and no address of its own to open.
  const rare: MoreItem[] = [
    ...(download ? [] : [open]),
    { label: words.signIns.item, icon: <SignOutIcon />, pick: onSignIns },
    { label: words.browserSettings, icon: <SlidersIcon />, pick: () => void navigate(`/settings?${SETTING_PARAM}=browser`) },
  ]
  return (
    <>
      <div className="live-tools__ways turn-strip">
        <ToolButton tip={words.back} off={!live || page?.back !== true} onPress={() => onInput({ kind: 'go', to: 'back' })}>
          <PrevIcon />
        </ToolButton>
        <ToolButton tip={words.forward} className="live-tools__forward" off={!live || page?.forward !== true} onPress={() => onInput({ kind: 'go', to: 'forward' })}>
          <NextIcon />
        </ToolButton>
        <ToolButton tip={loading ? words.stop : words.reload} off={!live} onPress={() => onInput({ kind: 'go', to: loading ? 'stop' : 'reload' })}>
          {loading ? <CloseIcon /> : <RefreshIcon />}
        </ToolButton>
      </div>
      {file || <AddressField address={address} onGo={onGo} />}
      <div className="live-tools__ways live-tools__pick">
        {MODES.map((each) => {
          const on = mode === each
          return <PickButton key={each} mode={each} on={on} off={!on && (!live || !takes)} takes={takes} tip={words.point[`${each}Tip`]} onPress={() => onMode(on ? null : each)} />
        })}
      </div>
      <div className="live-tools__ways">
        <ChatDownloads session={session} chat={chat} />
        {sound !== undefined && (
          <Tipped inline acts={live} tip={sound ? words.soundOnTip : words.soundTip}>
            <button type="button" className="icon-button live-tools__button live-tools__mode live-tools__sound" aria-label={words.sound} aria-pressed={sound} aria-disabled={!live || undefined} onClick={live ? () => onSound?.(!sound) : undefined}>
              <SoundIcon off={!sound} />
            </button>
          </Tipped>
        )}
        {asVideo !== false && page !== null && page.selection !== '' && canCopy() && (
          <ToolButton tip={copied ? words.copied : words.copy} onPress={() => press(page.selection)}>
            {copied ? <CheckIcon /> : <CopyIcon />}
          </ToolButton>
        )}
        {onHere !== undefined && (
          <ToolButton tip={words.hereTip} label={words.here} onPress={onHere}>
            <MoveInIcon />
          </ToolButton>
        )}
        {asVideo !== undefined && (
          <Tipped inline acts={live} tip={asVideo ? words.asVideoOnTip : words.asVideoTip}>
            <button type="button" className="icon-button live-tools__button live-tools__mode" aria-label={words.asVideo} aria-pressed={asVideo} aria-disabled={!live || undefined} onClick={live ? () => onAsVideo?.(!asVideo) : undefined}>
              <VideoIcon />
            </button>
          </Tipped>
        )}
        {coarse && !inApp && asVideo !== false && (
          <ToolButton tip={words.keyboard} off={!live} onPress={onKeyboard}>
            <KeyboardIcon />
          </ToolButton>
        )}
        {download}
        <MoreMenu items={rare} label={words.more} quiet className="live-tools__more" />
      </div>
    </>
  )
}

/** Greyed, it still says what it is for: `aria-disabled` keeps its tip, a real `disabled` would not. */
function ToolButton({ tip, label = tip, off = false, className, onPress, children }: { tip: string; label?: string; off?: boolean; className?: string; onPress: () => void; children: ReactNode }) {
  return (
    <Tipped inline acts={!off} tip={tip} {...(className !== undefined && { className })}>
      <button type="button" className="icon-button live-tools__button" aria-label={label} aria-disabled={off || undefined} onClick={off ? undefined : onPress}>
        {children}
      </button>
    </Tipped>
  )
}

/** The page's address; what is typed here stays the person's until it is sent or left. */
function AddressField({ address, onGo }: { address: string; onGo: (url: string) => void }) {
  const words = t.session.chat.live
  const [draft, setDraft] = useState<string | null>(null)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const url = (draft ?? address).trim()
    if (url === '') return
    onGo(url)
    event.currentTarget.querySelector('input')?.blur()
  }
  return (
    <form className="live-tools__address" onSubmit={submit}>
      <input
        type="text"
        inputMode="url"
        enterKeyHint="go"
        aria-label={words.address}
        placeholder={words.addressEmpty}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={4_000}
        value={draft ?? address}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => setDraft(null)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          // It leaves the field alone, not the chat.
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.blur()
        }}
      />
    </form>
  )
}

interface FootProps {
  page: PageState | null
  lost: boolean
  /** The agent waits for a person's yes in it, wherever the card is. */
  asks: boolean
  /** It stands in the person's app on another computer. */
  away: boolean
  keys: boolean
  size: { width: number; height: number } | null
}

/** Who drives the tab now and the size the page has. Without a page it keeps its place: the picture's box must not change with it. */
function Foot({ page, lost, asks, away, keys, size }: FootProps) {
  const words = t.session.chat.live
  const driver = page?.driver ?? null
  const now = lost ? 'lost' : asks ? 'asks' : driver === 'person' ? (page!.waits ? 'waits' : 'person') : driver === 'agent' ? 'agent' : 'none'
  return (
    <div className="live-foot" data-now={now}>
      {(page !== null || lost) && (
        <Tipped
          focusable
          align="start"
          className="live-foot__driver"
          tip={[words.driverTip, ...(away ? [words.fromAppTip] : []), ...(keys ? [words.leaveTip] : [])].map((line) => <span key={line} className="transcript__tip-line">{line}</span>)}
        >
          <span className="live-foot__dot" />
          <span role="status">{words.driver[now]}</span>
        </Tipped>
      )}
      {size !== null && <span className="live-foot__size">{`${Math.round(size.width)}×${Math.round(size.height)}`}</span>}
    </div>
  )
}
