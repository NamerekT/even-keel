import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import '../ui/fieldStrip.css'
import { firstFit } from '../ui/fieldStripFit.js'
import { Morph } from '../ui/Morph.js'
import '../ui/tip.css'
import { useTip } from '../ui/useTip.js'
import './runWindow.css'

export interface RunLine {
  kind: string
  /** The same said ever shorter: the strip shows the first that fits. */
  texts: string[]
  count: number | null
  tip: ReactNode
  /** What the person can act on: a window with buttons in place of the tip (`RunWindow`, BTN-2252). */
  held?: ReactNode
  /** The last command was refused: the strip turns red, the reason in `held`. */
  failed?: boolean
}

/**
 * The chain's state under its buttons (BTN-1162), in the longest of its forms the strip has room for (BTN-2251). Its
 * tip, or its window with buttons, opens over the page as a tip does, so nothing moves the chain. `openOn` — a value
 * whose change opens the window by itself: the refusal of a press must not wait to be looked for.
 */
export function RunStrip({ line, openOn = null }: { line: RunLine; openOn?: unknown }) {
  const { kind, texts, count, tip, held = null, failed = false } = line
  const says = held !== null || tip !== null
  const { shown: open, anchor, tip: box, show, point, hide, close } = useTip<HTMLDivElement, HTMLDivElement>(says)
  const id = useId()
  // A finger that taps the strip of an open window shuts it; a mouse has already opened it by pointing.
  const tapped = useRef(false)
  const { key: place } = useLocation()
  // A button of the window that leads elsewhere leaves nothing over the place it opened.
  useEffect(close, [place])
  useEffect(() => {
    if (openOn !== null) show()
  }, [openOn])

  const forms = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState<number | null>(null)
  const key = texts.join('\n')
  useLayoutEffect(() => {
    const room = anchor.current
    if (forms.current === null || room === null) return
    const spans = [...forms.current.children]
    const measure = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(room)
      const width = room.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0)
      setFit(firstFit(width, spans.map((each) => each.getBoundingClientRect().width)))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(room)
    for (const each of spans) watch.observe(each)
    return () => watch.disconnect()
  }, [key])
  const shown = texts[Math.min(fit ?? 0, texts.length - 1)]!

  // React brings here the events of a dialog a button of the window opened too; closing under it would take it away.
  const covered = () => [...document.querySelectorAll('dialog[open]')].some((dialog) => !dialog.contains(anchor.current))
  const onStrip = (target: EventTarget) => target instanceof Node && anchor.current?.contains(target) === true && box.current?.contains(target) !== true
  const inside = (target: EventTarget | null) => target instanceof Node && anchor.current?.contains(target) === true

  return (
    <div
      ref={anchor}
      className={`tipped chip chip--${kind} field-strip__line project__state${held === null ? '' : ' project__state--held'}${failed ? ' project__state--failed' : ''}`}
      tabIndex={says ? 0 : undefined}
      data-off={!says || undefined}
      aria-describedby={held === null && says ? id : undefined}
      aria-haspopup={held === null ? undefined : 'dialog'}
      aria-expanded={held === null ? undefined : open}
      onMouseEnter={point}
      onMouseLeave={() => !covered() && hide()}
      onFocus={(event: FocusEvent) => onStrip(event.target) && event.target.matches(':focus-visible') && show()}
      onBlur={(event: FocusEvent) => !inside(event.relatedTarget) && !covered() && hide()}
      onPointerDown={(event: PointerEvent) => {
        tapped.current = event.pointerType === 'touch' && open
      }}
      onClick={(event: MouseEvent) => {
        if (onStrip(event.target)) (tapped.current ? close : show)()
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (!inside(event.target)) return
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          // The focus on a button of the window would be lost with it.
          if (!onStrip(event.target)) anchor.current?.focus({ preventScroll: true })
          close()
        } else if ((event.key === 'Enter' || event.key === ' ') && onStrip(event.target)) {
          event.preventDefault()
          show()
        }
      }}
    >
      {/* Keyed anew once measured: the first form picked is no change to slide from. */}
      <Morph key={fit === null ? 'unmeasured' : 'measured'} id={`${shown}:${count ?? ''}`}>
        {shown}
        {count !== null && <span className="count-badge">{count}</span>}
      </Morph>
      <span ref={forms} className="field-strip__measure" aria-hidden="true">
        {texts.map((text) => (
          <span key={text} className="field-strip__measure">
            {text}
          </span>
        ))}
      </span>
      {held === null && says && (
        <div id={id} hidden>
          {tip}
        </div>
      )}
      {open && (
        <div ref={box} popover="manual" className={held === null ? 'tip' : 'tip run-window'} role={held === null ? 'tooltip' : 'dialog'} aria-label={held === null ? undefined : shown}>
          {held ?? tip}
        </div>
      )}
    </div>
  )
}
