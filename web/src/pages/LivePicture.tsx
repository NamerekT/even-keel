import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent, type Ref } from 'react'
import { glideMs, pagePoint, type DropAt, type FrameInfo, type PageState, type TabCursor, type TabFrame, type TabInput, type TabVideo, type TouchPoint } from '../../../src/browser/live.js'
import type { Box } from '../../../src/browser/place.js'
import { isMac } from '../hotkeys/combo.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import type { TabMirror } from '../live/tab.js'
import { VideoScreen } from '../live/videoScreen.js'
import { AgentPointerIcon } from '../ui/icons.js'
import { carriesOwnFiles, draggedTypes, takenFiles } from './chatFiles.js'
import { PageList } from './LivePicker.js'
import { buttonOf, clickCounter, heldMods, keyMeaning, keyUp, typedInputs, wheelPixels } from './liveInput.js'
import { LiveMirror, type FrameSays, type MirrorHandle } from './LiveMirror.js'
import { LiveMarks, usePointing, type ShownMark } from './LiveMarks.js'
import { PageSuggestions, type SuggestionsHandle } from './LiveSuggestions.js'
import type { PointMode } from './useLivePlaces.js'
import type { PickKeys } from './usePickKeys.js'

/** What the hidden field holds while nothing is typed: something for a phone's Backspace to erase. */
const NOTHING_TYPED = '  '
/** A phone's keyboard keeps its words in the field: a longer field starts anew between them. */
const MAX_FIELD = 200
/** The label of the agent's cursor stands above it this close to the page's bottom, page pixels. */
const LABEL_ROOM = 60

export interface PictureHandle {
  /** Draws a frame; resolves once it is on the page. */
  draw(frame: TabFrame): Promise<void>
  /** Draws the next piece of the video, as `VideoScreen.take`; a native tab has none. */
  film?(piece: TabVideo): Promise<void>
  /** Draws the next part of the mirror, as `draw`; a native tab has none. */
  mirror?(next: TabMirror): Promise<void>
  /** Gives the page the keyboard; on a phone its keyboard comes up. */
  focus(): void
  /** Where a part of the page is on the screen. */
  rectOf(box: Box): DOMRect
  /** The part of the screen the picture has. */
  view(): DOMRect
  element(): Element | null
}

interface Props {
  /** The page is drawn here from its markup; `null` — a picture of it. */
  mirror: { onFailed: () => void; onEmptied: () => void } | null
  page: PageState | null
  /** The input goes somewhere: over a broken line nothing is typed. */
  live: boolean
  onInput: (input: TabInput) => void
  /** The keyboard goes to the page, or no longer. */
  onKeys: (on: boolean) => void
  /** Files of the person's computer were dropped on the page (BTN-2814); absent — the page takes them by itself. */
  onDrop?: (files: File[], at: DropAt) => void
  handle: Ref<PictureHandle>
  /** Pointing at a place: the presses pick it and do not reach the page. */
  mode: PointMode | null
  marks: readonly ShownMark[]
  under: Box | null
  onPick: (at: { x: number; y: number }, area?: { width: number; height: number }) => void
  onMark: (id: string) => void
  onPoint: (id: string | null) => void
  /** The picture has another size or place on the screen. */
  onMoved: () => void
  /** The keys of the two modes: the window hears them itself, the mirror's frame tells of them. */
  pickKeys: PickKeys
  onPickKey: (mode: PointMode) => void
}

type KeyDown = Extract<TabInput, { kind: 'key' }>
type Shown = Pick<FrameInfo, 'width' | 'height'>

/**
 * The page's picture, and a person's mouse, fingers and keyboard on it (BTN-2221). The keys go to a field out of sight,
 * so that a paste, a copy, a composition and a phone's keyboard work as in any field. A mirror (BTN-2369) takes them itself.
 */
export function LivePicture({ mirror, page, live, onInput, onKeys, onDrop, handle, mode, marks, under, onPick, onMark, onPoint, onMoved, pickKeys, onPickKey }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const mirrored = useRef<MirrorHandle>(null)
  const info = useRef<FrameInfo>({ width: 0, height: 0, scale: 1 })
  const [shown, setShown] = useState<Shown>({ width: 0, height: 0 })
  const [room, setRoom] = useState<Shown>({ width: 0, height: 0 })
  const coarse = useCoarsePointer()
  const mac = isMac(navigator as Navigator & { userAgentData?: { platform?: string } })
  const send = useRef(onInput)
  send.current = (input) => {
    if (live) onInput(input)
  }

  const showAs = (next: FrameInfo) => {
    info.current = next
    setShown((now) => (now.width === next.width && now.height === next.height ? now : { width: next.width, height: next.height }))
  }
  const focusPage = () => (mirrored.current !== null && !coarse ? mirrored.current : field.current)?.focus({ preventScroll: true })
  const focusing = useRef(focusPage)
  focusing.current = focusPage

  const paint = (picture: ImageBitmap | VideoFrame, width: number, height: number, next: FrameInfo) => {
    const to = canvas.current
    if (to !== null) {
      if (to.width !== width || to.height !== height) {
        to.width = width
        to.height = height
      }
      to.getContext('2d')?.drawImage(picture, 0, 0, width, height)
    }
    showAs(next)
  }
  const screen = useRef<VideoScreen>(null)
  useEffect(() => () => {
    screen.current?.close()
    screen.current = null
  }, [])

  useImperativeHandle(handle, () => ({
    film: (piece) => (screen.current ??= new VideoScreen((frame, next) => paint(frame, frame.displayWidth, frame.displayHeight, next))).take(piece),
    mirror: async (next) => {
      const { width, height } = next.head
      showAs({ width, height, scale: 1 })
      await mirrored.current?.draw(next)
    },
    draw: async (frame) => {
      if (mirrored.current !== null) return mirrored.current.parts(frame)
      const { info: next, jpeg } = frame
      const picture = await createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))
      paint(picture, picture.width, picture.height, next)
      picture.close()
    },
    focus: () => focusing.current(),
    rectOf: ({ x, y, width, height }) => {
      const drawn = sheet.current?.getBoundingClientRect() ?? new DOMRect()
      const [across, down] = [drawn.width / (info.current.width || 1), drawn.height / (info.current.height || 1)]
      return new DOMRect(drawn.left + x * across, drawn.top + y * down, width * across, height * down)
    },
    view: () => box.current?.getBoundingClientRect() ?? new DOMRect(),
    element: () => box.current,
  }), [])

  useLayoutEffect(() => {
    const around = box.current!
    const measure = () => setRoom({ width: around.clientWidth, height: around.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(around)
    return () => observer.disconnect()
  }, [])

  const pointOf = (event: { clientX: number; clientY: number }) => pagePoint(info.current, sheet.current!.getBoundingClientRect(), event.clientX, event.clientY)

  // React listens to the wheel passively, and the chat behind must not take it.
  useEffect(() => {
    // With the marks on it, which the wheel turns the page under too.
    const over = sheet.current!
    const onWheel = (event: WheelEvent) => {
      // The person's own zoom of the whole page.
      if (event.ctrlKey) return
      // A list of the page drawn over it scrolls by itself.
      if (event.target instanceof Element && event.target.closest('[popover]') !== null) return
      event.preventDefault()
      send.current({ kind: 'wheel', ...pointOf(event), ...wheelPixels(event, info.current.height), ...heldMods(event) })
    }
    over.addEventListener('wheel', onWheel, { passive: false })
    return () => over.removeEventListener('wheel', onWheel)
  }, [])

  const count = useRef(clickCounter())
  const clicks = useRef(1)
  const fingers = useRef(new Map<number, TouchPoint>())
  const touch = (type: 'start' | 'move' | 'end' | 'cancel') => send.current({ kind: 'touch', type, points: [...fingers.current.values()] })

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.pointerType === 'touch') {
      fingers.current.set(event.pointerId, { id: event.pointerId, ...pointOf(event) })
      return touch('start')
    }
    field.current?.focus({ preventScroll: true })
    clicks.current = count.current({ x: event.clientX, y: event.clientY, button: event.button, time: event.timeStamp })
    send.current({ kind: 'mouse', type: 'down', ...pointOf(event), button: buttonOf(event.button), clicks: clicks.current, ...heldMods(event) })
  }
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch') return send.current({ kind: 'mouse', type: 'move', ...pointOf(event), ...heldMods(event) })
    if (!fingers.current.has(event.pointerId)) return
    fingers.current.set(event.pointerId, { id: event.pointerId, ...pointOf(event) })
    touch('move')
  }
  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch') return send.current({ kind: 'mouse', type: 'up', ...pointOf(event), button: buttonOf(event.button), clicks: clicks.current, ...heldMods(event) })
    if (fingers.current.delete(event.pointerId)) touch('end')
  }
  const onPointerCancel = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch') return onPointerUp(event)
    fingers.current.clear()
    touch('cancel')
  }

  /** Whether the drag brings files the page may be given; while pointing at a place nothing reaches it. */
  const bringsFiles = (event: DragEvent) => onDrop !== undefined && mode === null && carriesOwnFiles([...event.dataTransfer.types])
  const dragOver = (event: DragEvent) => {
    if (!bringsFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = live ? 'copy' : 'none'
    send.current({ kind: 'drag', type: 'over', ...pointOf(event), types: draggedTypes(event.dataTransfer.items), ...heldMods(event) })
  }
  const dragLeave = (event: DragEvent) => {
    if (!bringsFiles(event) || event.currentTarget.contains(event.relatedTarget as Node | null)) return
    send.current({ kind: 'drag', type: 'leave' })
  }
  const dropFiles = (event: DragEvent) => {
    if (!bringsFiles(event)) return
    event.preventDefault()
    const files = takenFiles(event.dataTransfer.items, null)
    if (files.length === 0 || !live) return send.current({ kind: 'drag', type: 'leave' })
    onDrop!(files, { ...pointOf(event), ...heldMods(event) })
  }

  const typed = useRef(NOTHING_TYPED)
  const reset = () => {
    typed.current = NOTHING_TYPED
    if (field.current === null || field.current.value === NOTHING_TYPED) return
    field.current.value = NOTHING_TYPED
    field.current.setSelectionRange(NOTHING_TYPED.length, NOTHING_TYPED.length)
  }
  const take = () => {
    const now = field.current!.value
    for (const input of typedInputs(typed.current, now)) send.current(input)
    typed.current = now
  }

  const suggestions = useRef<SuggestionsHandle>(null)
  const [suggested, setSuggested] = useState<string>()
  const pressed = useRef(new Map<string, KeyDown>())
  const letGo = () => {
    for (const down of pressed.current.values()) send.current(keyUp(down))
    pressed.current.clear()
  }
  const leave = () => box.current?.closest('.side-panel')?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus()
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Even Keel's own keys work only while the keyboard is not the page's.
    event.stopPropagation()
    if (suggestions.current?.takes(event.nativeEvent) === true) return event.preventDefault()
    const meaning = keyMeaning(event.nativeEvent, mac)
    if (meaning.is === 'field' || meaning.is === 'none') return
    if (meaning.is === 'leave') {
      event.preventDefault()
      return leave()
    }
    if (meaning.is === 'go') {
      event.preventDefault()
      send.current({ kind: 'go', to: meaning.to })
      return
    }
    // A copy is the browser's own, with the text the page has selected (`copy`); Safari copies only from a selection.
    if (meaning.also === 'copy') event.currentTarget.select()
    else event.preventDefault()
    pressed.current.set(meaning.input.code, meaning.input)
    send.current(meaning.input)
  }
  const onKeyUp = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation()
    // A Mac tells of no key let go of while Cmd is held.
    if (event.key === 'Meta' || event.key === 'Control') letGo()
    const down = pressed.current.get(event.code)
    if (down === undefined) return
    pressed.current.delete(event.code)
    send.current(keyUp(down))
  }
  /** The keys the suggestions took: the page does not hear of their end either. */
  const taken = useRef(new Set<string>())
  const [mirrorKeys, setMirrorKeys] = useState(false)
  const onSay = (said: FrameSays) => {
    if (said.t === 'leave') return leave()
    if (said.t === 'keys') {
      if (!said.on) suggestions.current?.close()
      setMirrorKeys(said.on)
      return onKeys(said.on)
    }
    if (said.t === 'drop') return void (live && onDrop?.(said.files, said.at))
    if (said.t === 'own') return onPickKey(said.combo === pickKeys.element ? 'element' : 'area')
    if (said.t === 'key' && suggestions.current?.takes(said.pressed) === true) return void taken.current.add(said.input.code)
    if (said.t === 'input' && said.input.kind === 'key' && said.input.type === 'up' && taken.current.delete(said.input.code)) return
    send.current(said.input)
  }
  const copy = (event: { clipboardData: DataTransfer; preventDefault: () => void }) => {
    event.preventDefault()
    if (page !== null && page.selection !== '') event.clipboardData.setData('text/plain', page.selection)
    field.current?.setSelectionRange(field.current.value.length, field.current.value.length)
  }

  const fit = Math.min(1, room.width / (shown.width || 1), room.height / (shown.height || 1))
  const size = { width: Math.round(shown.width * fit), height: Math.round(shown.height * fit) }
  const cursor = page?.driver === 'agent' ? page.cursor : null
  const picker = live && shown.width > 0 ? (page?.picker ?? null) : null
  const pick = (value: string | null) => picker !== null && onInput({ kind: 'pick', id: picker.id, value })

  const pointing = usePointing({ mode, pointOf, fit, onLook: (at) => send.current({ kind: 'look', at }), onPick: (at, area) => live && onPick(at, area) })
  useEffect(() => {
    if (mode === null) return
    field.current?.blur()
    mirrored.current?.blur()
  }, [mode])
  const moved = useRef(onMoved)
  moved.current = onMoved
  useLayoutEffect(() => moved.current(), [size.width, size.height, room.width, room.height])
  const handlers = mode === null ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel } : pointing.handlers
  return (
    <div ref={box} className="live-picture" data-keys={(mirror !== null && mirrorKeys) || undefined}>
      <div ref={sheet} className="live-picture__page" style={size} onDragEnter={dragOver} onDragOver={dragOver} onDragLeave={dragLeave} onDrop={dropFiles}>
        {mirror === null ? (
          <canvas
            ref={canvas}
            className="live-picture__canvas"
            data-pointing={mode ?? undefined}
            {...handlers}
            // The press would take the focus off the field.
            onMouseDown={(event) => event.preventDefault()}
            onContextMenu={(event) => event.preventDefault()}
          />
        ) : (
          <>
            <LiveMirror width={shown.width} height={shown.height} fit={fit} phone={coarse} mac={mac} own={[pickKeys.element, pickKeys.area]} onSay={onSay} {...mirror} handle={mirrored} />
            {/* The frame would keep the pointer to itself. */}
            {mode !== null && <div className="live-picture__pointing" {...pointing.handlers} onContextMenu={(event) => event.preventDefault()} />}
          </>
        )}
        <LiveMarks marks={marks} under={pointing.area ?? under} fit={fit} size={size} onMark={onMark} onPoint={onPoint} />
        {cursor !== null && shown.width > 0 && <AgentCursor cursor={cursor} fit={fit} page={shown} />}
        {picker?.type === 'select' && <PageList key={picker.id} picker={picker} fit={fit} onPick={pick} onClosed={() => !coarse && focusPage()} />}
        {picker?.type === 'datalist' && <PageSuggestions key={picker.id} picker={picker} fit={fit} onPick={pick} onActive={setSuggested} handle={suggestions} />}
      </div>
      <textarea
        ref={field}
        className="live-picture__keys"
        aria-label={t.session.chat.live.keys}
        aria-activedescendant={suggested}
        defaultValue={NOTHING_TYPED}
        rows={1}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        tabIndex={live && mode === null ? 0 : -1}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onFocus={(event) => {
          event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)
          onKeys(true)
        }}
        onBlur={() => {
          suggestions.current?.close()
          letGo()
          reset()
          onKeys(false)
        }}
        onInput={(event) => {
          const composing = (event.nativeEvent as InputEvent).isComposing
          // A phone composes every word for as long as it is typed, and the page would show it only at its end; a
          // desktop's composition is one character or phrase chosen from a list.
          if (composing && !coarse) return
          take()
          if (!composing || typed.current.length > MAX_FIELD) reset()
        }}
        onCompositionEnd={() => {
          take()
          reset()
        }}
        onPaste={(event) => {
          event.preventDefault()
          const text = event.clipboardData.getData('text/plain')
          if (text !== '') send.current({ kind: 'text', text })
        }}
        onCopy={copy}
        onCut={copy}
      />
    </div>
  )
}

/** The agent's pointer over the picture alone: the agent's own pictures of the page do not have it. */
function AgentCursor({ cursor, fit, page }: { cursor: TabCursor; fit: number; page: Shown }) {
  const last = useRef(cursor)
  const [before] = useState(cursor.n)
  const way = useRef(0)
  if (last.current.x !== cursor.x || last.current.y !== cursor.y) {
    way.current = glideMs(last.current, cursor)
    last.current = cursor
  }
  const words = t.session.chat.live.acts
  const say = Object.hasOwn(words, cursor.act) ? words[cursor.act as keyof typeof words] : words.other
  const style = { transform: `translate(${cursor.x * fit}px, ${cursor.y * fit}px)`, '--glide': `${way.current}ms` } as CSSProperties
  return (
    <div className="agent-cursor" style={style} data-left={cursor.x > page.width / 2 || undefined} data-up={cursor.y > page.height - LABEL_ROOM || undefined}>
      {cursor.n > before && <span key={cursor.n} className="agent-cursor__wave" />}
      <AgentPointerIcon />
      <span className="agent-cursor__label">{say(cursor.name)}</span>
    </div>
  )
}
