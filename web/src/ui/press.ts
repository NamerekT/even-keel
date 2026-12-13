import type { MouseEvent as ReactMouseEvent } from 'react'
import { OWN_PRESS } from './ownPress.js'
import './press.css'

/**
 * The press rule of `docs/design.md` ("A pressable block"): a block that opens something is pressable at every point.
 * The block takes `pressBlock`, its one link or button `pressKey`, stretched over the block by `press.css`. Whatever
 * paints over the key (a bar, a chart, a chip with a tip) hands its press to the key; only a control of its own keeps it.
 */
export const pressKey = { 'data-press-key': '', draggable: false } as const

/** On an element that acts on a press without being a button, such as a counter that opens a list. */
export const pressOwn = { 'data-press-own': '' } as const

const MIDDLE = 1

/** How far in px the mouse may slip during a press: over letters that selects a few, and it is still a press. */
const SLIP = 12

/** Where the press under way began. */
let began: { x: number; y: number; target: EventTarget | null } | null = null

export const pressBlock = {
  'data-press': '',
  onClick: passPress,
  onAuxClick: passPress,
  onMouseDown: startPress,
} as const

/**
 * Gives a press on a passive part of the block to its key. A new tab (Ctrl/Cmd+click, the middle button) is opened here:
 * on a click a script dispatched, Chromium opens none for the middle button and Safari follows the link in place.
 */
export function passPress(event: ReactMouseEvent<HTMLElement>): void {
  const block = event.currentTarget
  const key = keyOf(block)
  const from = began
  began = null
  if (key === null || event.defaultPrevented || !passes(block, key, event.nativeEvent)) return
  // A press on a button taken back by sliding off it ends on the block, and a press is not the end of a text selection.
  if (ownControl(block, from?.target ?? null) || (event.button !== MIDDLE && endsSelection(block, event.nativeEvent, from))) return
  const { button, ctrlKey, metaKey, shiftKey, altKey, clientX, clientY } = event
  if (key instanceof HTMLAnchorElement && (button === MIDDLE || ctrlKey || metaKey)) window.open(key.href, '_blank', 'noopener')
  else key.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ctrlKey, metaKey, shiftKey, altKey, clientX, clientY }))
}

/** Remembers where a press begins. The middle button over a block-link opens a tab, so it must not start the browser's autoscroll. */
export function startPress(event: ReactMouseEvent<HTMLElement>): void {
  began = { x: event.clientX, y: event.clientY, target: event.target }
  const key = keyOf(event.currentTarget)
  if (event.button === MIDDLE && key !== null && passes(event.currentTarget, key, event.nativeEvent)) event.preventDefault()
}

/** Whether a press on the target belongs to one of the block's own controls, not to the block. */
export function ownControl(block: Element, target: EventTarget | null): boolean {
  const own = target instanceof Element ? target.closest(OWN_PRESS) : null
  return own !== null && own !== block && own !== keyOf(block) && block.contains(own)
}

/** Whether a press on the target opens the pressable block around it: a tip there shows on pointing and focus, not on the press. */
export function opensBlock(target: EventTarget | null): boolean {
  const block = target instanceof Element ? target.closest('[data-press]') : null
  return block !== null && !ownControl(block, target)
}

function keyOf(block: Element): HTMLElement | null {
  return block.querySelector<HTMLElement>('[data-press-key]')
}

function passes(block: HTMLElement, key: HTMLElement, event: MouseEvent): boolean {
  const target = event.target
  // A dialog portalled out of the block bubbles to it through React only.
  if (!(target instanceof Element) || !block.contains(target) || target.closest('[data-press]') !== block) return false
  if (key.contains(target) || ownControl(block, target) || key.matches(':disabled')) return false
  if (event.button === MIDDLE) return key instanceof HTMLAnchorElement
  return event.button === 0 && !onDisabled(block, event)
}

/** Browsers differ in where they deliver a press on a disabled button, so its place is checked too. */
function onDisabled(block: HTMLElement, { clientX, clientY }: MouseEvent): boolean {
  return [...block.querySelectorAll('button:disabled')].some((button) => {
    const box = button.getBoundingClientRect()
    return box.width > 0 && clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
  })
}

/** A slip of the mouse may select a few letters, or only a line break next to a dot or a bar: that is a press, not a selection. */
function endsSelection(block: HTMLElement, { clientX, clientY, detail }: MouseEvent, from: typeof began): boolean {
  if (from !== null && detail <= 1 && Math.hypot(clientX - from.x, clientY - from.y) <= SLIP) return false
  const selection = window.getSelection()
  return selection !== null && selection.toString().trim() !== '' && (block.contains(selection.anchorNode) || block.contains(selection.focusNode))
}
