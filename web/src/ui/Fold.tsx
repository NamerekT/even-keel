import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ChevronIcon } from './icons.js'
import './fold.css'

export function FoldCaret() {
  return <span className="ui-fold__caret"><ChevronIcon /></span>
}

export function FoldToggle({ children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`ui-fold__toggle ${className}`} {...props}><FoldCaret />{children}</button>
}

interface BodyProps {
  open: boolean
  id?: string
  className?: string
  /** A clipped text preview remains visible when folded. */
  preview?: boolean
  /** Mounted open, it grows in as a notice does; otherwise it stands at its full height from the first frame (BTN-2127). */
  appear?: boolean
  onClosed?: () => void
  /** `li` for an item of a `ul`. */
  as?: 'div' | 'li'
  children: ReactNode | (() => ReactNode)
}

/** Shared height transition, also used by notices and disclosures whose header lives elsewhere. */
export function FoldBody({ open, id, className = '', preview = false, appear = false, onClosed, as: Tag = 'div', children }: BodyProps) {
  const ref = useRef<HTMLDivElement & HTMLLIElement>(null)
  const closed = useRef(onClosed)
  closed.current = onClosed
  const [mounted, setMounted] = useState(open || preview)
  const [expanded, setExpanded] = useState(open && !appear)
  // A preview mounts closed: only a fold that was open brings its toggle back into view when it closes (BTN-1372).
  const opened = useRef(false)
  if (open && !mounted) setMounted(true)

  useLayoutEffect(() => {
    const node = ref.current!
    // Commit the zero-height grid before opening newly mounted content.
    void node.offsetHeight
    setExpanded(open)
    if (open) opened.current = true
  }, [open])

  // Opened by its toggle: the scroll follows the body as it grows, so what opened under the fold's edge comes into view.
  useLayoutEffect(() => {
    if (!open || !expanded || id === undefined) return
    const trigger = triggerOf(id)
    if (trigger === null || document.activeElement !== trigger) return
    const node = ref.current!
    let frame = 0
    let done = false
    const follow = () => {
      revealBelow(node, trigger)
      if (!done) frame = requestAnimationFrame(follow)
    }
    void Promise.allSettled(node.getAnimations().map((animation) => animation.finished)).then(() => {
      done = true
      cancelAnimationFrame(frame)
      revealBelow(node, trigger)
    })
    frame = requestAnimationFrame(follow)
    return () => {
      done = true
      cancelAnimationFrame(frame)
    }
  }, [open, expanded, id])

  useLayoutEffect(() => {
    if (open || expanded || !mounted) return
    const node = ref.current!
    const trigger = id === undefined ? null : triggerOf(id)
    const view = opened.current && trigger !== null ? viewOf(trigger) : null
    const from = trigger?.getBoundingClientRect().top ?? 0
    const above = view !== null && from < view.top
    if (node.contains(document.activeElement)) trigger?.focus({ preventScroll: true })
    let cancelled = false
    let frame = 0
    // A toggle stuck to the top over its long body: the end of the closing body would push it out of view.
    const hold = () => {
      if (view === null || above) return
      const out = from - trigger!.getBoundingClientRect().top
      if (out > 0.5) view.scroller.scrollTop -= out
    }
    const step = () => {
      hold()
      frame = requestAnimationFrame(step)
    }
    const finish = () => {
      if (cancelled) return
      cancelAnimationFrame(frame)
      if (!preview) setMounted(false)
      if (above) trigger?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      else hold()
      closed.current?.()
    }
    const animations = node.getAnimations()
    if (animations.length === 0) finish()
    else {
      if (view !== null && !above) frame = requestAnimationFrame(step)
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(finish)
    }
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [open, expanded, mounted, id, preview])

  return (
    <Tag ref={ref} id={id} className={`ui-fold__body${expanded ? ' ui-fold__body--open' : ''}${preview ? ' ui-fold__body--preview' : ''} ${className}`} inert={!open && !preview} aria-hidden={(!open && !preview) || undefined}>
      <div className="ui-fold__clip">{mounted && (typeof children === 'function' ? children() : children)}</div>
    </Tag>
  )
}

const triggerOf = (id: string) => document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`)

/** The box that scrolls a fold, and its visible edges: the closest scrolling parent, else the page under its header. */
export function viewOf(node: HTMLElement): { scroller: Element; top: number; bottom: number } {
  let parent = node.parentElement
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  if (parent !== null) {
    // A faded edge is the box's `scroll-padding`: what is under it does not count as shown.
    const box = parent.getBoundingClientRect()
    const style = getComputedStyle(parent)
    const pad = (value: string) => parseFloat(value) || 0
    return { scroller: parent, top: box.top + pad(style.scrollPaddingTop), bottom: box.top + parent.clientHeight - pad(style.scrollPaddingBottom) }
  }
  const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-height')) || 0
  return { scroller: document.scrollingElement ?? document.documentElement, top: header, bottom: window.innerHeight }
}

/** Scrolls down as far as the body's end shows, never so far that its toggle leaves the top. */
function revealBelow(body: HTMLElement, trigger: HTMLElement) {
  const view = viewOf(trigger)
  const below = body.getBoundingClientRect().bottom - view.bottom
  const room = trigger.getBoundingClientRect().top - view.top
  const step = Math.min(below, room)
  if (step > 0.5) view.scroller.scrollTop += step
}

/** Keep a disappearing notice mounted through the shared exit transition. `appear={false}` — one there from the start stands at once. */
export function FoldPresence({ children, className, appear = true, onClosed, as }: { children: ReactNode; className?: string; appear?: boolean; onClosed?: () => void; as?: 'div' | 'li' }) {
  const shown = children !== null && children !== undefined && children !== false
  const [last, setLast] = useState(children)
  if (shown && last !== children) setLast(children)
  return <FoldBody open={shown} appear={appear} className={className} onClosed={onClosed} as={as}>{shown ? children : last}</FoldBody>
}

/**
 * A band, a note or an error in a column with a gap (BTN-2236): one there from the start stands at once, a later one grows
 * in and folds away, and while there is none its place takes the column's gap back. `--fold-gap` is that gap, by default
 * a page's own; in a card it is set to the card's.
 */
export function FoldSlot({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <FoldPresence className={`ui-fold-slot ${className}`} appear={false}>{children}</FoldPresence>
}

export interface FoldItem { key: string; children: ReactNode }

/**
 * Removed notices retain their place and content until their individual exit finishes. `appear={false}` — those there from
 * the start stand at once, only later ones grow in; `gapless` — each takes the gap of its column, as `FoldSlot`;
 * `rows` — a `ul` of `li`, with no padding of their own.
 */
export function FoldList({ items, className = '', itemClassName = '', appear = true, gapless = false, rows = false }: { items: FoldItem[]; className?: string; itemClassName?: string; appear?: boolean; gapless?: boolean; rows?: boolean }) {
  const [started, setStarted] = useState(appear)
  useEffect(() => setStarted(true), [])
  const [previous, setPrevious] = useState(items)
  const [rendered, setRendered] = useState(items)
  if (previous !== items) {
    setPrevious(items)
    const next = [...items]
    rendered.forEach((item, index) => {
      if (!items.some(each => each.key === item.key)) next.splice(Math.min(index, next.length), 0, item)
    })
    setRendered(next)
  }
  if (rendered.length === 0) return null
  const List = rows ? 'ul' : 'div'
  return <List className={`ui-fold-list${gapless ? ' ui-fold-list--gapless' : ''} ${className}`}>{rendered.map(item => {
    const current = items.find(each => each.key === item.key)
    return <FoldPresence key={item.key} as={rows ? 'li' : 'div'} className={gapless ? `ui-fold-slot ${itemClassName}` : itemClassName} appear={started} onClosed={() => setRendered(list => list.filter(each => each.key !== item.key))}>
      {current === undefined ? null : rows ? current.children : <div className="ui-fold-list__item">{current.children}</div>}
    </FoldPresence>
  })}</List>
}

/** A framed `ul` in a column with a gap (BTN-2236): a row grows in and folds away, and the last one takes the frame with it. */
export function FoldRows({ items, className }: { items: FoldItem[]; className: string }) {
  return <FoldSlot>{items.length > 0 && <FoldList rows appear={false} items={items} className={className} />}</FoldSlot>
}

interface Props extends Omit<BodyProps, 'id' | 'open' | 'preview' | 'appear' | 'onClosed'> {
  open?: boolean
  summary: ReactNode
  summaryClassName?: string
  bodyClassName?: string
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  header?: (toggle: ReactNode) => ReactNode
}

/** An accessible disclosure; controlled state keeps saved and conditional opening policies at the caller. */
export function Fold({ summary, className = '', summaryClassName = '', bodyClassName, open: controlled, defaultOpen = false, onOpenChange, header, children }: Props) {
  const [own, setOwn] = useState(defaultOpen)
  const [previousDefault, setPreviousDefault] = useState(defaultOpen)
  if (previousDefault !== defaultOpen) {
    setPreviousDefault(defaultOpen)
    setOwn(defaultOpen)
  }
  const id = useId()
  const open = controlled ?? own
  const toggle = <FoldToggle className={summaryClassName} aria-expanded={open} aria-controls={id} onClick={() => {
    setOwn(!open)
    onOpenChange?.(!open)
  }}>{summary}</FoldToggle>
  return (
    <div className={`ui-fold ${className}`} data-open={open}>
      {header === undefined ? toggle : header(toggle)}
      <FoldBody id={id} open={open} className={bodyClassName}>{children}</FoldBody>
    </div>
  )
}
