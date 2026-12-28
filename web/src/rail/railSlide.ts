import { useEffect, useLayoutEffect, useReducer, useRef, useState, type FocusEvent, type RefObject } from 'react'

/** How long the pointer stays at the edge before the list comes out: a quick pass brings nothing. */
export const EDGE_MS = 120
/** How long after the last thing that held it the list goes. */
export const LEAVE_MS = 800

/** What keeps an unlocked list out: the pointer on it, the keyboard's focus in it, a drag of a project, the held keys, an open folder. */
export type Hold = 'pointer' | 'focus' | 'drag' | 'keys' | 'card'

/** Whether the list is out past the window's left edge. A locked one always is; `tell` — `out` has changed. */
export class RailSlide {
  private readonly holds = new Set<Hold>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private locked: boolean
  private shown: boolean

  constructor(
    locked: boolean,
    private readonly tell: () => void,
  ) {
    this.locked = locked
    this.shown = locked
  }

  get out(): boolean {
    return this.shown
  }

  /** The list stays where it stood: an unlocked one that nothing holds goes after the usual while. */
  lock(locked: boolean): void {
    if (locked === this.locked) return
    this.locked = locked
    this.stop()
    if (locked) this.show(true)
    else this.settle()
  }

  hold(what: Hold, on: boolean): void {
    if (this.holds.has(what) === on) return
    if (on) this.holds.add(what)
    else this.holds.delete(what)
    if (!this.locked) this.settle(what)
  }

  stop(): void {
    clearTimeout(this.timer)
  }

  private settle(changed?: Hold): void {
    this.stop()
    if (this.holds.size === 0) {
      if (!this.shown) return
      // The keys are let go on purpose: nothing to wait for.
      if (changed === 'keys') this.show(false)
      else this.timer = setTimeout(() => this.show(false), LEAVE_MS)
    } else if (!this.shown) {
      if (this.holds.size === 1 && this.holds.has('pointer')) this.timer = setTimeout(() => this.show(true), EDGE_MS)
      else this.show(true)
    }
  }

  private show(shown: boolean): void {
    if (shown === this.shown) return
    this.shown = shown
    this.tell()
  }
}

/** `RailSlide` for the list and the strip inside `zone`: the pointer and the keyboard's focus there hold it out. */
export function useRailSlide(locked: boolean, zone: RefObject<HTMLElement | null>) {
  const [, redraw] = useReducer((count: number) => count + 1, 0)
  const [slide] = useState(() => new RailSlide(locked, redraw))
  useLayoutEffect(() => slide.lock(locked), [slide, locked])

  useEffect(() => {
    // By what the pointer comes over rather than by the zone's own leave, which a window closed inside it never fires.
    const over = (event: PointerEvent) => {
      const inside = event.target instanceof Node && zone.current !== null && zone.current.contains(event.target)
      // A button already down drags something else to the edge, such as a selection of text.
      if (inside && !slide.out && event.buttons !== 0) return
      slide.hold('pointer', inside)
    }
    const gone = () => slide.hold('pointer', false)
    document.addEventListener('pointerover', over)
    document.documentElement.addEventListener('pointerleave', gone)
    return () => {
      slide.stop()
      document.removeEventListener('pointerover', over)
      document.documentElement.removeEventListener('pointerleave', gone)
    }
  }, [slide, zone])

  const hold = useRef((what: Hold, on: boolean) => slide.hold(what, on)).current
  const focus = useRef({
    onFocus: (event: FocusEvent) => slide.hold('focus', event.target.matches(':focus-visible')),
    onBlur: (event: FocusEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget)) slide.hold('focus', false)
    },
  }).current
  return { out: locked || slide.out, hold, focus }
}
