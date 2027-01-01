import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { MAX_LABEL } from '../../../src/browser/live.js'
import type { Notice } from '../../../src/notice/notice.js'
import { appTabs } from '../desktop/tabs.js'
import { formatCombo } from '../hotkeys/combo.js'
import { useHotkeyLayout } from '../hotkeys/useHotkeys.js'
import { t } from '../i18n/index.js'
import { FoldPresence } from '../ui/Fold.js'
import { FileIcon, CloseIcon, ExpandIcon, PhotoIcon, PlusIcon, PrevIcon, ShrinkIcon, SidePanelIcon, StackIcon, StartIcon, SwapSidesIcon, WebPageIcon } from '../ui/icons.js'
import { Loading } from '../ui/Loader.js'
import { sidewaysWheel } from '../ui/sidewaysWheel.js'
import { Tipped } from '../ui/Tipped.js'
import { ChatBubble, NO_NEWS, useMiniFocus, useStrayEscape, type ChatNews } from './ChatMini.js'
import { isOldAppTab, tabId, type ChatTab } from './chatTabs.js'
import { ConsentPlaces, useConsentPlace } from './consentPlace.js'
import { useCornerDrag } from './cornerDrag.js'
import { dropOpening } from './fileOpening.js'
import { forgetRefusal, tabWays, takeRefusal, useTabHost } from './liveTabs.js'
import { MiniChat } from './miniChat.js'
import { forgetOpened, isOpened } from './openedFiles.js'
import { LeftBand, useOwnFiles, usePanelDrop } from './panelFiles.js'
import { focusStart, PanelStart } from './PanelStart.js'
import { chatWidthAt, keyedWidth, shareOf } from './panelSplit.js'
import { ReadFailure } from './ReadFailure.js'
import { PanelStartContext } from './startFiles.js'
import { toggleTip } from './TranscriptParts.js'
import { tabViews, type ChatPanelState } from './useChatPanel.js'
import { useTabDrag } from './useTabDrag.js'
import { DropZone, TileLiftContext, useTileDrag, type Carry } from './useTileDrag.js'

/** A tab's content has its size for this long, ms: only then the tab hears of it. */
const SIZE_MS = 150

interface PanelProps {
  panel: ChatPanelState
  /** A phone: the panel covers the chat instead of standing beside it. */
  narrow: boolean
}

interface FrameProps extends PanelProps {
  /** For the bubble of a chat folded away. */
  news?: ChatNews
  /** Closes the whole window. */
  onClose: () => void
  children: ReactNode
}

/**
 * The window's inside (BTN-2219): the chat, and with a tab open the dragged edge and the side panel. With the panel over
 * the whole window the same chat stands over it, small (BTN-2220): it is never mounted anew, so its draft and its place
 * in the feed stay.
 */
export function ChatFrame({ panel, narrow, news = NO_NEWS, onClose, children }: FrameProps) {
  const frame = useRef<HTMLDivElement>(null)
  const { shown, leaving, full, folded, place, active } = panel
  const there = (shown || leaving) && (active !== null || panel.starts)
  const covers = shown && narrow

  // On a phone the focus goes along: into the panel, and back to the button that opened it.
  const covered = useRef(covers)
  useEffect(() => {
    if (covered.current === covers) return
    covered.current = covers
    frame.current?.querySelector<HTMLElement>(covers ? '.side-panel__back' : '.chat__panel-toggle')?.focus()
  }, [covers])

  useMiniFocus(frame, panel)
  useStrayEscape(panel)
  const drag = useCornerDrag(full, place.corner, (corner) => panel.setPlace({ ...place, corner }), '.session-window__body > .panel__head')
  const { lift, carry } = useTileDrag(frame, panel, narrow)
  const consents = useConsentPlace(panel, narrow)

  return (
    <TileLiftContext.Provider value={lift}>
    <ConsentPlaces.Provider value={consents}>
    <div
      ref={frame}
      className={`transcript__frame${there ? ' transcript__frame--paneled' : ''}${full ? ' transcript__frame--full' : ''}${folded ? ' transcript__frame--folded' : ''}`}
      data-side={place.side}
      data-corner={full ? place.corner : undefined}
      data-leaving={leaving || undefined}
      style={{ '--chat-share': place.share } as CSSProperties}
    >
      <div className="transcript__chat" inert={covers || folded} {...drag}>
        <MiniChat.Provider value={full}>{children}</MiniChat.Provider>
      </div>
      {there && !narrow && !full && <PanelEdge panel={panel} />}
      {there && <SidePanel panel={panel} narrow={narrow} active={active} carry={shown ? carry : null} onClose={onClose} />}
      <ChatBubble panel={panel} news={news} />
      {carry !== null && !shown && (['left', 'right'] as const).map((side) => <DropZone key={side} at={side} over={carry.target?.side === side} label={t.session.chat.beside.drop[side]} />)}
    </div>
    </ConsentPlaces.Provider>
    </TileLiftContext.Provider>
  )
}

/** Whether the panel has something to show: its tabs, or its start screen where the person may open some (BTN-2382). */
const opens = (panel: ChatPanelState): boolean => panel.tabs.length > 0 || panel.starts

/** Opens or shuts the panel by a press or a key; the start screen it brings has the focus in its address. */
export function togglePanel(panel: ChatPanelState, within: Element | null): void {
  if (!opens(panel) || panel.full) return
  panel.show(!panel.shown)
  if (!panel.shown && panel.active === null) focusStart(within)
}

/** The head's button of the panel, there whenever the panel has something to show. */
export function PanelToggle({ panel, narrow }: PanelProps) {
  const { current, mac } = useHotkeyLayout()
  if (!opens(panel) || panel.full) return null
  const label = panel.shown ? t.session.chat.beside.hide : t.session.chat.beside.show
  return (
    <Tipped inline acts tip={narrow ? label : toggleTip(label, formatCombo(current.chatPanel, mac))}>
      <button type="button" className="icon-button chat__panel-toggle" aria-label={label} aria-pressed={narrow ? undefined : panel.shown} onClick={(event) => togglePanel(panel, event.currentTarget.closest('.transcript__frame'))}>
        <SidePanelIcon />
      </button>
    </Tipped>
  )
}

/**
 * The edge between the chat and the panel. While it is dragged the share is written straight to the frame, not to the
 * state: the window with its feed is not rendered on every pixel.
 */
function PanelEdge({ panel: { place, setPlace } }: { panel: ChatPanelState }) {
  const drag = useRef<{ grip: number; share: number } | null>(null)

  const start = (event: PointerEvent<HTMLDivElement>) => {
    const frame = event.currentTarget.parentElement
    const chat = event.currentTarget.previousElementSibling
    if (event.button !== 0 || frame === null || chat === null) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    const width = chat.getBoundingClientRect().width
    drag.current = { grip: chatWidthAt(event.clientX, frame.getBoundingClientRect(), place.side) - width, share: place.share }
    frame.dataset.dragging = ''
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const frame = event.currentTarget.parentElement
    if (drag.current === null || frame === null) return
    const box = frame.getBoundingClientRect()
    const share = shareOf(chatWidthAt(event.clientX, box, place.side) - drag.current.grip, box.width)
    drag.current.share = share
    frame.style.setProperty('--chat-share', String(share))
    event.currentTarget.setAttribute('aria-valuenow', percent(share))
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return
    const { share } = drag.current
    drag.current = null
    delete event.currentTarget.parentElement?.dataset.dragging
    if (share !== place.share) setPlace({ ...place, share })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const frame = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0
    const width = event.currentTarget.previousElementSibling?.getBoundingClientRect().width ?? 0
    const next = keyedWidth(event.key, width, frame, place.side)
    if (next === null || drag.current !== null) return
    event.preventDefault()
    setPlace({ ...place, share: shareOf(next, frame) })
  }

  return (
    <div
      className="side-edge"
      role="separator"
      aria-orientation="vertical"
      aria-label={t.session.chat.beside.edge}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Number(percent(place.share))}
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={onKeyDown}
      onDoubleClick={() => setPlace({ ...place, share: 0.5 })}
    />
  )
}

const percent = (share: number) => String(Math.round(share * 100))

function SidePanel({ panel, narrow, active, carry, onClose }: PanelProps & { active: ChatTab | null; carry: Carry | null; onClose: () => void }) {
  const text = t.session.chat.beside
  const start = useContext(PanelStartContext)
  const own = useOwnFiles(panel, start)
  const dropped = usePanelDrop(!narrow && panel.starts && start !== null, active === null, (files, side, at) => void own.take(files, side.closest<HTMLElement>('.transcript__frame'), at))
  /** A tile of the feed or a file of the computer: both show their place the same way. */
  const carried = carry ?? dropped.carry
  const View = active === null ? undefined : tabViews[active.kind]
  const id = active === null ? null : tabId(active)
  const [rename, setRename] = useState<((name: string) => void) | null>(null)
  const takeRename = useCallback((next: ((name: string) => void) | null) => setRename(() => next), [])
  const host = useTabHost()
  const close = (closed: string) => {
    const tab = panel.tabs.find((each) => tabId(each) === closed)
    panel.close(closed)
    if (tab !== undefined && isOpened(tab.ref)) forgetOpened(tab.ref)
    if (tab === undefined || host === null || host.session === '') return
    if (tab.kind === 'file' && tab.file !== undefined) dropOpening(host.session, tab.file.ref)
    if (tab.kind !== 'page' || isOldAppTab(tab.ref)) return
    // It never opened, and the browser may have the agent's own tab of that name.
    if (takeRefusal(host.session, tab.ref) !== null) forgetRefusal(host.session, tab.ref)
    else void tabWays.close(host.session, tab.ref).catch(() => {})
  }
  const strip = { has: (each: string) => panel.tabs.some((tab) => tabId(tab) === each), add: panel.add }
  const { side } = panel.place
  const size = panel.full ? text.shrink : text.expand
  return (
    <aside className="side-panel" aria-label={text.panel} inert={panel.leaving} {...dropped.handlers}>
      <header className="side-panel__head">
        {narrow && (
          <button type="button" className="icon-button side-panel__back" aria-label={text.back} onClick={() => panel.show(false)}>
            <PrevIcon />
          </button>
        )}
        <div className="side-panel__strip">
          {panel.tabs.length === 0 ? (
            <h2 className="side-panel__title">{text.start.title}</h2>
          ) : (
            <>
              <TabStrip panel={panel} active={id} rename={rename} carry={carried} onClose={close} />
              {panel.starts && <NewTabButton panel={panel} />}
            </>
          )}
        </div>
        {!narrow && (
          <div className="side-panel__buttons">
            {/* It stays under the pointer: at the edge a second press would close the window. */}
            <Tipped inline acts tip={size}>
              <button type="button" className="icon-button side-panel__full" aria-label={size} onClick={() => panel.expand(!panel.full)}>
                {panel.full ? <ShrinkIcon /> : <ExpandIcon />}
              </button>
            </Tipped>
            {!panel.full && (
              <Tipped inline acts tip={text.swap} className="side-panel__swap">
                <button type="button" className="icon-button" aria-label={text.swap} onClick={() => panel.setPlace({ ...panel.place, side: side === 'right' ? 'left' : 'right' })}>
                  <SwapSidesIcon />
                </button>
              </Tipped>
            )}
            {/* The small chat's head has no room for the window's own button. */}
            {panel.full && (
              <button type="button" className="icon-button side-panel__close" aria-label={t.session.closeTranscript} onClick={onClose}>
                <CloseIcon />
              </button>
            )}
          </div>
        )}
      </header>
      {active !== null && <FoldPresence>{own.left !== null && <LeftBand left={own.left} onClose={own.dismiss} />}</FoldPresence>}
      {active === null || id === null ? (
        <PanelStart key={panel.chat} panel={panel} own={own} />
      ) : (
        <div className="side-panel__tab" role="tabpanel" aria-label={active.title}>
          {View !== undefined && <View key={id} tab={active} onClose={() => close(id)} onSwap={(next) => panel.swap(id, next)} onTell={(what) => panel.tell(id, what)} onRename={takeRename} strip={strip} />}
        </div>
      )}
      {carried !== null && <DropZone at="panel" over={carried.target !== null} label={carried.there === null ? text.drop.panel : text.drop.there} />}
    </aside>
  )
}

/** Brings the start screen, where the person opens one more tab. */
function NewTabButton({ panel }: { panel: ChatPanelState }) {
  const label = t.session.chat.live.add
  const add = (within: Element | null) => {
    panel.start()
    focusStart(within)
  }
  return (
    <Tipped inline acts tip={label} className="side-panel__add">
      <button type="button" className="icon-button" aria-label={label} aria-pressed={panel.active === null} onClick={(event) => add(event.currentTarget.closest('.side-panel'))}>
        <PlusIcon />
      </button>
    </Tipped>
  )
}

/** The tab's name edited in its place: Enter and leaving the field keep it, Escape does not; an empty one gives the name back to the page. */
function TabNameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const field = useRef<HTMLInputElement>(null)
  const over = useRef(false)
  const done = (next: string | null) => {
    if (over.current) return
    over.current = true
    onDone(next === null || next.trim() === name ? null : next.trim())
  }
  useEffect(() => field.current?.select(), [])
  return (
    <input
      ref={field}
      autoFocus
      className="panel-tab__field"
      aria-label={t.session.chat.live.rename}
      defaultValue={name}
      maxLength={MAX_LABEL}
      onBlur={(event) => done(event.currentTarget.value)}
      onKeyDown={(event) => {
        // The strip's own keys go along the tabs and close them.
        event.stopPropagation()
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
        event.preventDefault()
        done(event.key === 'Enter' ? event.currentTarget.value : null)
      }}
    />
  )
}

function iconOf({ kind, media }: ChatTab) {
  if (kind !== 'media') return kind === 'page' ? WebPageIcon : FileIcon
  if (media !== undefined && media.length > 1) return StackIcon
  return media?.[0]?.kind === 'video' ? StartIcon : PhotoIcon
}

const ACTIVE_TAB = '.panel-tab--on'

/** The strip's scroll nearest to the present one that shows the whole tab. */
function scrollFor(box: HTMLElement, item: HTMLElement): number {
  const left = item.offsetLeft
  if (left < box.scrollLeft) return left
  return Math.max(box.scrollLeft, left + item.offsetWidth - box.clientWidth)
}

/** Scrolls the strip as little as shows the whole tab. */
function bringTab(box: HTMLElement | null, selector: string): HTMLElement | null {
  const item = box?.querySelector<HTMLElement>(selector) ?? null
  if (box === null || item === null) return null
  const to = scrollFor(box, item)
  if (to !== box.scrollLeft) box.scrollLeft = to
  return item
}

/** More than the browser's rounding of a scroll, px. */
const CUT_PX = 1

function isCut(box: HTMLElement, selector: string): boolean {
  const item = box.querySelector<HTMLElement>(selector)
  return item !== null && Math.abs(scrollFor(box, item) - box.scrollLeft) > CUT_PX
}

interface StripProps {
  panel: ChatPanelState
  /** `null` — the start screen is on view: the first tab has the strip's place in the keyboard's order. */
  active: string | null
  /** Gives the active tab a person's name; `null` — it takes none now. */
  rename: ((name: string) => void) | null
  /** A tile carried over the page: the strip shows its place, or the tab that has it already. */
  carry: Carry | null
  onClose: (id: string) => void
}

/**
 * The width the tabs keep once a mouse has closed one, until it leaves the strip: the next cross comes under it. A tab
 * that comes ends it too. `null` — none.
 */
function useHeldWidth(strip: RefObject<HTMLElement | null>, count: number) {
  const [width, setWidth] = useState<number | null>(null)
  const had = useRef(count)

  useLayoutEffect(() => {
    if (count > had.current) setWidth(null)
    had.current = count
  }, [count])

  useEffect(() => {
    // "+" is part of the strip too.
    const area = strip.current?.parentElement
    if (width === null || !area) return
    const release = () => setWidth(null)
    area.addEventListener('pointerleave', release)
    return () => area.removeEventListener('pointerleave', release)
  }, [width])

  return { width, hold: (tab: Element) => setWidth(tab.getBoundingClientRect().width) }
}

function TabStrip({ panel, active, rename, carry, onClose }: StripProps) {
  const [naming, setNaming] = useState<string | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  /** The focus stood in the strip as a tab was closed: it goes to the tab that took its place. */
  const refocus = useRef(false)
  /** The strip was scrolled off the active tab: a title that changes does not bring it back. */
  const away = useRef(false)
  /** A finger pressed the cross: it has no pointer to keep a cross under. */
  const byFinger = useRef(false)
  const { tabs } = panel
  const held = useHeldWidth(strip, tabs.length)
  const sorting = useTabDrag({ stripRef: strip, ids: tabs.map(tabId), onMove: panel.move, reveal: (id) => bringTab(strip.current, `[data-tab="${CSS.escape(id)}"]`) })

  useEffect(() => (strip.current === null ? undefined : sidewaysWheel(strip.current)), [])

  useLayoutEffect(() => {
    away.current = false
    const item = bringTab(strip.current, ACTIVE_TAB)
    if (item === null) return
    if (refocus.current) item.querySelector<HTMLElement>('[role=tab]')?.focus({ preventScroll: true })
    refocus.current = false
  }, [active, tabs.length])

  // Whatever their order: a tab the person moved leaves the strip where it is.
  const titles = tabs.map((tab) => tab.title).sort().join('\n')
  useLayoutEffect(() => {
    if (!away.current) bringTab(strip.current, ACTIVE_TAB)
  }, [titles])

  const found = carry?.there ?? null
  useLayoutEffect(() => {
    if (found !== null) bringTab(strip.current, '.panel-tab--found')
  }, [found])
  const drop = carry?.target?.side === undefined ? carry?.target?.at : undefined
  const mark = (id: string, index: number) =>
    id === found ? ' panel-tab--found' : drop === index ? ' panel-tab--before' : drop === tabs.length && index === tabs.length - 1 ? ' panel-tab--after' : ''

  const close = (id: string) => {
    refocus.current = strip.current?.contains(document.activeElement) ?? false
    onClose(id)
  }
  const closeByMouse = (id: string, tab: Element | null) => {
    if (tab !== null) held.hold(tab)
    close(id)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const id = (event.target as Element).closest<HTMLElement>('[data-tab]')?.dataset.tab
      if (id !== undefined) sorting.nudge(id, event.key === 'ArrowLeft' ? -1 : 1)
      event.preventDefault()
      return
    }
    const on = active ?? tabId(tabs[0]!)
    const now = tabs.findIndex((each) => tabId(each) === on)
    const to = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: tabs.length - 1 }[event.key]
    if (event.key === 'Delete') close(on)
    else if (event.key === 'F2' && rename !== null) setNaming(active)
    else if (to === undefined) return
    else {
      refocus.current = true
      panel.pick(tabId(tabs[(to + tabs.length) % tabs.length]!))
    }
    event.preventDefault()
  }

  return (
    <div
      ref={strip}
      className="side-panel__tabs"
      role="tablist"
      aria-label={t.session.chat.beside.panel}
      data-sorting={sorting.drag !== null || undefined}
      data-held={held.width !== null || undefined}
      style={held.width === null ? undefined : ({ '--tab-held': `${held.width}px` } as CSSProperties)}
      onKeyDown={onKeyDown}
      onScroll={(event) => {
        away.current = isCut(event.currentTarget, ACTIVE_TAB)
      }}
    >
      {tabs.map((tab, index) => {
        const id = tabId(tab)
        const on = id === active
        const Icon = iconOf(tab)
        const shift = sorting.drag?.by.get(id)
        return (
          <div
            key={id}
            role="presentation"
            data-tab={id}
            className={`panel-tab${on ? ' panel-tab--on' : ''}${sorting.drag?.id === id ? ' panel-tab--dragged' : ''}${mark(id, index)}`}
            style={shift === undefined ? undefined : { translate: `${shift}px` }}
            onMouseDown={(event) => {
              // The middle button's scroll of the browser.
              if (event.button === 1) event.preventDefault()
            }}
            onAuxClick={(event) => {
              if (event.button === 1) closeByMouse(id, event.currentTarget)
            }}
          >
            {on && naming === id && rename !== null ? (
              <TabNameField
                name={tab.title}
                onDone={(name) => {
                  setNaming(null)
                  if (name !== null) rename(name)
                }}
              />
            ) : (
              <Tipped
                inline
                acts
                align="start"
                off={sorting.drag !== null}
                className="panel-tab__tip"
                tip={on && rename !== null ? [tab.title, t.session.chat.live.renameTip].map((line) => <span key={line} className="transcript__tip-line">{line}</span>) : tab.title}
              >
                <button
                  type="button"
                  role="tab"
                  className="panel-tab__name"
                  aria-selected={on}
                  tabIndex={on || (active === null && index === 0) ? 0 : -1}
                  onClick={() => panel.pick(id)}
                  onDoubleClick={() => on && rename !== null && setNaming(id)}
                >
                  <Icon />
                  <span className="panel-tab__title">{tab.title}</span>
                </button>
              </Tipped>
            )}
            <button
              type="button"
              className="icon-button icon-button--dense panel-tab__close"
              tabIndex={-1}
              aria-label={t.session.chat.beside.close(tab.title)}
              onPointerDown={(event) => (byFinger.current = event.pointerType === 'touch')}
              onClick={(event) => (byFinger.current ? close(id) : closeByMouse(id, event.currentTarget.parentElement))}
            >
              <CloseIcon />
            </button>
          </div>
        )
      })}
    </div>
  )
}

/** What a tab has to show now. */
export type TabStatus =
  | { is: 'ready' }
  /** `label` — what is awaited, when "Opening…" says too little; `goesOn` — the loader stood here before this tab: it does not come in anew. */
  | { is: 'loading'; label?: string; goesOn?: boolean }
  /** Its page was closed, its file was removed: `text` says it in the kind's own words, `action` is the button that brings it back. */
  | { is: 'gone'; text?: string; detail?: string; action?: ReactNode }
  | { is: 'error'; error: Notice; onRetry: () => void }

interface TabFrameProps {
  status: TabStatus
  /** The kind's own controls, a row over the content: an address, "Preview / Source". */
  tools?: ReactNode
  /** Under the content and no part of its box: a line of state. */
  foot?: ReactNode
  onClose: () => void
  /** The content's box in CSS pixels once it stands still: after the edge is let go, never while it is dragged. */
  onSize?: (size: { width: number; height: number }) => void
  children?: ReactNode
}

/** One tab of the side panel: its controls, its content, and what stands in for the content while there is none. */
export function TabFrame({ status, tools, foot, onClose, onSize, children }: TabFrameProps) {
  const text = t.session.chat.beside
  const body = useRef<HTMLDivElement>(null)
  const told = useRef(onSize)
  told.current = onSize
  const sized = onSize !== undefined

  useEffect(() => (body.current === null || !sized ? undefined : watchSize(body.current, (size) => told.current?.(size))), [sized])

  return (
    <div className="tab-frame">
      {tools !== undefined && <div className="tab-frame__tools">{tools}</div>}
      <div ref={body} className="tab-frame__body">
        {status.is === 'error' ? (
          <div className="tab-frame__band">
            <ReadFailure error={status.error} onRetry={status.onRetry} />
          </div>
        ) : status.is === 'gone' ? (
          <div className="tab-frame__gone">
            <p>{status.text ?? text.gone}</p>
            {status.detail !== undefined && <p>{status.detail}</p>}
            <div className="tab-frame__actions">
              <button type="button" className="button" onClick={onClose}>
                {text.closeTab}
              </button>
              {status.action}
            </div>
          </div>
        ) : (
          <Loading busy={status.is === 'loading'} label={(status.is === 'loading' ? status.label : undefined) ?? text.loading} goesOn={status.is === 'loading' && status.goesOn === true} fit="fill">
            {children}
          </Loading>
        )}
      </div>
      {foot}
    </div>
  )
}

/** Tells the size of `box` each time it has stood still for `SIZE_MS` with nobody holding the edge. */
export function watchSize(box: HTMLElement, tell: (size: { width: number; height: number }) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = ''
  const wait = () => {
    clearTimeout(timer)
    timer = setTimeout(settle, SIZE_MS)
  }
  const settle = () => {
    if (box.closest('[data-dragging]') !== null) {
      wait()
      return
    }
    const size = { width: box.clientWidth, height: box.clientHeight }
    const now = `${size.width}×${size.height}`
    // Shut and going out it has no size of its own.
    if (now === last || box.closest('[data-leaving]') !== null || size.width === 0) return
    last = now
    tell(size)
  }
  const observer = new ResizeObserver(wait)
  observer.observe(box)
  return () => {
    clearTimeout(timer)
    observer.disconnect()
  }
}
