import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ChevronIcon } from './icons.js'
import { setFoldTime } from './foldTime.js'
import { LateContents, pressedInside, takePress, triggerOf, unfoldingOf, viewOf, type LateContent, type Unfolding } from './unfold.js'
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
  /** A notice, which comes and goes by itself: the taller, the longer it folds (BTN-2359). What a press opens keeps the shared time. */
  paced?: boolean
  onClosed?: () => void
  /** `li` for an item of a `ul`. */
  as?: 'div' | 'li'
  children: ReactNode | (() => ReactNode)
}

/** Shared height transition, also used by notices and disclosures whose header lives elsewhere. */
export function FoldBody({ open, id, className = '', preview = false, appear = false, paced = false, onClosed, as: Tag = 'div', children }: BodyProps) {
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
    if (paced) setFoldTime(node)
    // Commit the zero-height grid before opening newly mounted content.
    void node.offsetHeight
    setExpanded(open)
    if (open) opened.current = true
  }, [open, paced])

  // Opened by a press on its line: the scroll goes along with the body as it grows (`unfold.ts`).
  const unfolding = useRef<Unfolding | null>(null)
  useLayoutEffect(() => {
    if (!open || !expanded || id === undefined) return
    const trigger = triggerOf(id)
    if (trigger !== null && takePress(trigger, ref.current!)) {
      unfolding.current = unfoldingOf(ref.current!, trigger)
      unfolding.current.follow()
    }
    return () => {
      unfolding.current?.stop()
      unfolding.current = null
    }
  }, [open, expanded, id])

  const outer = useContext(LateContents)
  const late = useMemo<LateContent>(() => ({
    wait: () => {
      const trigger = id === undefined ? null : triggerOf(id)
      if (trigger === null || !pressedInside(ref.current!)) return
      unfolding.current?.stop()
      unfolding.current = unfoldingOf(ref.current!, trigger)
    },
    // A fold that was open inside the one the reader opened grows that one.
    arrive: () => (unfolding.current === null ? outer?.arrive() : unfolding.current.follow()),
  }), [id, outer])

  useLayoutEffect(() => {
    if (open || expanded || !mounted) return
    const node = ref.current!
    const trigger = id === undefined ? null : triggerOf(id)
    if (trigger !== null) takePress(trigger, node)
    // A toggle stuck to the view's bottom stays there while its text closes, not at the text's far end.
    if (opened.current) node.dataset.closing = ''
    const view = opened.current && trigger !== null ? viewOf(trigger) : null
    const box = trigger?.getBoundingClientRect()
    const from = box?.top ?? 0
    const above = view !== null && box!.bottom <= view.edge
    if (node.contains(document.activeElement)) trigger?.focus({ preventScroll: true })
    let cancelled = false
    let frame = 0
    // The pressed toggle stays under the pointer: over a long body it stands stuck, and the closing body would take it away.
    const hold = () => {
      if (view === null || above) return
      const out = from - trigger!.getBoundingClientRect().top
      if (Math.abs(out) > 0.5) view.scroller.scrollTop -= out
    }
    const step = () => {
      hold()
      frame = requestAnimationFrame(step)
    }
    const finish = () => {
      if (cancelled) return
      cancelAnimationFrame(frame)
      delete node.dataset.closing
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
      delete node.dataset.closing
    }
  }, [open, expanded, mounted, id, preview])

  return (
    <Tag ref={ref} id={id} className={`ui-fold__body${expanded ? ' ui-fold__body--open' : ''}${preview ? ' ui-fold__body--preview' : ''} ${className}`} inert={!open && !preview} aria-hidden={(!open && !preview) || undefined}>
      <div className="ui-fold__clip">
        <LateContents value={late}>{mounted && (typeof children === 'function' ? children() : children)}</LateContents>
      </div>
    </Tag>
  )
}

/** Keep a disappearing notice mounted through the shared exit transition. `appear={false}` — one there from the start stands at once. */
export function FoldPresence({ children, className, appear = true, onClosed, as }: { children: ReactNode; className?: string; appear?: boolean; onClosed?: () => void; as?: 'div' | 'li' }) {
  const shown = children !== null && children !== undefined && children !== false
  const [last, setLast] = useState(children)
  if (shown && last !== children) setLast(children)
  return <FoldBody open={shown} appear={appear} paced className={className} onClosed={onClosed} as={as}>{shown ? children : last}</FoldBody>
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

interface Props extends Omit<BodyProps, 'id' | 'open' | 'preview' | 'appear' | 'paced' | 'onClosed'> {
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
