import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { stripFit, type StripFit, type StripLine } from './fieldStripFit.js'
import { Tipped } from './Tipped.js'
import './fieldStrip.css'

interface FieldStripProps {
  /** What the strip says; `null` keeps its room empty, so a line that comes later moves nothing. */
  line: StripLine | null
  /** No room while there is no line: the strip grows out when one comes. For a field that has a line only on an error. */
  fold?: boolean
  /** As wide as the box around, for a field that fills its line; otherwise as wide as the field. */
  wide?: boolean
  /** The field: an input or a pick, as wide as the strip is to be. */
  children: ReactNode
}

/**
 * A field with a line glued under it: as wide as the field, tucked under its rounded bottom, sliding out from under it.
 * The text that does not fit drops to its short form, then is cut with the whole of it in a tip; an error or a warning
 * wraps instead.
 */
export function FieldStrip({ line, fold = false, wide = false, children }: FieldStripProps) {
  const className = ['field-strip', fold && 'field-strip--fold', wide && 'field-strip--wide', line?.tone === 'error' && 'field-strip--error'].filter(Boolean).join(' ')
  return (
    <div className={className}>
      {children}
      <StripRoom line={line} />
    </div>
  )
}

/** The strip alone, for a box that cannot hold its field: one that sticks while the strip scrolls away (the card's main facts). */
export function StripRoom({ line }: { line: StripLine | null }) {
  return (
    <div className="field-strip__room" role={line?.tone === 'error' ? 'alert' : undefined}>
      {line !== null && (line.tone === 'error' || line.tone === 'warn' ? <WholeText line={line} /> : <StripText key={line.tone} line={line} />)}
    </div>
  )
}

/** An error or a warning is read whole: it takes as many lines as it needs. */
function WholeText({ line }: { line: StripLine }) {
  return (
    <span className={`field-strip__line field-strip__line--${line.tone}`}>
      {line.tone === 'warn' && (
        <span className="field-strip__mark field-strip__mark--warn" aria-hidden="true">
          !
        </span>
      )}
      <span className="field-strip__text">{line.text}</span>
    </span>
  )
}

function StripText({ line }: { line: StripLine }) {
  const room = useRef<HTMLSpanElement>(null)
  const full = useRef<HTMLSpanElement>(null)
  const short = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState<StripFit>('full')
  useLayoutEffect(() => {
    const box = room.current
    if (box === null) return
    const measure = () => setFit(stripFit(box.clientWidth, width(full.current), short.current === null ? null : width(short.current)))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    return () => watch.disconnect()
  }, [line.text, line.short])
  const shown = fit === 'full' || line.short === undefined ? line.text : line.short
  return (
    <Tipped tip={line.text} off={fit !== 'cut'} focusable={fit === 'cut'} align="start" className={`field-strip__line field-strip__line--${line.tone}`}>
      {line.tone === 'ok' && <span className="field-strip__mark" aria-hidden="true">✓</span>}
      <span ref={room} className="field-strip__text">
        {shown}
      </span>
      <span ref={full} className="field-strip__measure" aria-hidden="true">
        {line.text}
      </span>
      {line.short !== undefined && (
        <span ref={short} className="field-strip__measure" aria-hidden="true">
          {line.short}
        </span>
      )}
    </Tipped>
  )
}

function width(element: HTMLElement | null): number {
  return element === null ? 0 : element.getBoundingClientRect().width
}
