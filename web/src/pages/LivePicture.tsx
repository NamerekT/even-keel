import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type Ref } from 'react'
import { glideMs, pagePoint, type FrameInfo, type PageState, type TabCursor, type TabFrame, type TabInput, type TouchPoint } from '../../../src/browser/live.js'
import type { Box } from '../../../src/browser/place.js'
import { isMac } from '../hotkeys/combo.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { AgentPointerIcon } from '../ui/icons.js'
import { PageList } from './LivePicker.js'
import { buttonOf, clickCounter, heldMods, keyMeaning, keyUp, typedInputs, wheelPixels } from './liveInput.js'
import { LiveMarks, usePointing, type ShownMark } from './LiveMarks.js'
import { PageSuggestions, type SuggestionsHandle } from './LiveSuggestions.js'
import type { PointMode } from './useLivePlaces.js'

/** What the hidden field holds while nothing is typed: something for a phone's Backspace to erase. */
const NOTHING_TYPED = '  '
/** A phone's keyboard keeps its words in the field: a longer field starts anew between them. */
const MAX_FIELD = 200
/** The label of the agent's cursor stands above it this close to the page's bottom, page pixels. */
const LABEL_ROOM = 60

export interface PictureHandle {
  /** Draws a frame; resolves once it is on the page. */
  draw(frame: TabFrame): Promise<void>
  /** Gives the page the keyboard; on a phone its keyboard comes up. */
  focus(): void
  /** Where a part of the page is on the screen. */
  rectOf(box: Box): DOMRect
  /** The part of the screen the picture has. */
  view(): DOMRect
  element(): Element | null
}

interface Props {
  page: PageState | null
  /** The input goes somewhere: over a broken line nothing is typed. */
  live: boolean
  onInput: (input: TabInput) => void
  /** The keyboard goes to the page, or no longer. */
  onKeys: (on: boolean) => void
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
}

type KeyDown = Extract<TabInput, { kind: 'key' }>
type Shown = Pick<FrameInfo, 'width' | 'height'>

/**
 * The page's picture, and a person's mouse, fingers and keyboard on it (BTN-2221). The keys go to a field out of sight,
 * so that a paste, a copy, a composition and a phone's keyboard work as in any field.
 */
export function LivePicture({ page, live, onInput, onKeys, handle, mode, marks, under, onPick, onMark, onPoint, onMoved }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const info = useRef<FrameInfo>({ width: 0, height: 0, scale: 1 })
  const [shown, setShown] = useState<Shown>({ width: 0, height: 0 })
  const [room, setRoom] = useState<Shown>({ width: 0, height: 0 })
  const coarse = useCoarsePointer()
  const mac = isMac(navigator as Navigator & { userAgentData?: { platform?: string } })
  const send = useRef(onInput)
  send.current = (input) => {
    if (live) onInput(input)
  }

  useImperativeHandle(handle, () => ({
    draw: async ({ info: next, jpeg }) => {
      const picture = await createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))
      const to = canvas.current
      if (to !== null) {
        if (to.width !== picture.width || to.height !== picture.height) {
          to.width = picture.width
          to.height = picture.height
        }
        to.getContext('2d')?.drawImage(picture, 0, 0)
      }
      picture.close()
      info.current = next
      setShown((now) => (now.width === next.width && now.height === next.height ? now : { width: next.width, height: next.height }))
    },
    focus: () => field.current?.focus({ preventScroll: true }),
    rectOf: ({ x, y, width, height }) => {
      const drawn = canvas.current?.getBoundingClientRect() ?? new DOMRect()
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

  const pointOf = (event: { clientX: number; clientY: number }) => pagePoint(info.current, canvas.current!.getBoundingClientRect(), event.clientX, event.clientY)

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

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.pointerType === 'touch') {
      fingers.current.set(event.pointerId, { id: event.pointerId, ...pointOf(event) })
      return touch('start')
    }
    field.current?.focus({ preventScroll: true })
    clicks.current = count.current({ x: event.clientX, y: event.clientY, button: event.button, time: event.timeStamp })
    send.current({ kind: 'mouse', type: 'down', ...pointOf(event), button: buttonOf(event.button), clicks: clicks.current, ...heldMods(event) })
  }
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== 'touch') return send.current({ kind: 'mouse', type: 'move', ...pointOf(event), ...heldMods(event) })
    if (!fingers.current.has(event.pointerId)) return
    fingers.current.set(event.pointerId, { id: event.pointerId, ...pointOf(event) })
    touch('move')
  }
  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== 'touch') return send.current({ kind: 'mouse', type: 'up', ...pointOf(event), button: buttonOf(event.button), clicks: clicks.current, ...heldMods(event) })
    if (fingers.current.delete(event.pointerId)) touch('end')
  }
  const onPointerCancel = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== 'touch') return onPointerUp(event)
    fingers.current.clear()
    touch('cancel')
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
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Even Keel's own keys work only while the keyboard is not the page's.
    event.stopPropagation()
    if (suggestions.current?.takes(event.nativeEvent) === true) return event.preventDefault()
    const meaning = keyMeaning(event.nativeEvent, mac)
    if (meaning.is === 'field' || meaning.is === 'none') return
    if (meaning.is === 'leave') {
      event.preventDefault()
      event.currentTarget.closest('.side-panel')?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus()
      return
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
    if (mode !== null) field.current?.blur()
  }, [mode])
  const moved = useRef(onMoved)
  moved.current = onMoved
  useLayoutEffect(() => moved.current(), [size.width, size.height, room.width, room.height])
  const handlers = mode === null ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel } : pointing.handlers
  return (
    <div ref={box} className="live-picture">
      <div ref={sheet} className="live-picture__page" style={size}>
        <canvas
          ref={canvas}
          className="live-picture__canvas"
          data-pointing={mode ?? undefined}
          {...handlers}
          // The press would take the focus off the field.
          onMouseDown={(event) => event.preventDefault()}
          onContextMenu={(event) => event.preventDefault()}
        />
        <LiveMarks marks={marks} under={pointing.area ?? under} fit={fit} size={size} onMark={onMark} onPoint={onPoint} />
        {cursor !== null && shown.width > 0 && <AgentCursor cursor={cursor} fit={fit} page={shown} />}
        {picker?.type === 'select' && <PageList key={picker.id} picker={picker} fit={fit} onPick={pick} onClosed={() => !coarse && field.current?.focus({ preventScroll: true })} />}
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
