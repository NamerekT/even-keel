/** A person's keys, clicks and typed text as the input of a live tab (BTN-2221, `docs/browser/live.md`). */
import { GOES, type MouseButton, type TabInput } from '../../../src/browser/live.js'

/** Two presses this close in time and place are a double click, ms and pixels. */
const DOUBLE_MS = 500
const DOUBLE_PX = 5
/** A line of a wheel that turns by lines, as Chromium counts it. */
const LINE_PX = 40
/** Longer than this, typed text goes whole and not key by key. */
const KEYED_CHARS = 40

const [ALT, CTRL, META, SHIFT] = [1, 2, 4, 8]
const BUTTONS: readonly MouseButton[] = ['left', 'middle', 'right', 'back', 'forward']

interface Mods {
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

type KeyEvent = Mods & Pick<KeyboardEvent, 'key' | 'code' | 'keyCode' | 'location' | 'repeat' | 'isComposing' | 'getModifierState'>

export const buttonOf = (button: number): MouseButton => BUTTONS[button] ?? 'left'

const modsOf = ({ altKey, ctrlKey, metaKey, shiftKey }: Mods): number => (altKey ? ALT : 0) | (ctrlKey ? CTRL : 0) | (metaKey ? META : 0) | (shiftKey ? SHIFT : 0)

/** The modifiers of a click or a wheel as they are held: Cmd+click of a Mac reaches a page on Linux as Meta. */
export const heldMods = (event: Mods): { mods?: number } => {
  const mods = modsOf(event)
  return mods === 0 ? {} : { mods }
}

/** Counts the presses in a row: a pointer's own event tells nothing of a double click. */
export function clickCounter(): (at: { x: number; y: number; button: number; time: number }) => number {
  let last = { x: 0, y: 0, button: -1, time: -Infinity }
  let count = 0
  return (at) => {
    const again = at.button === last.button && at.time - last.time <= DOUBLE_MS && Math.hypot(at.x - last.x, at.y - last.y) <= DOUBLE_PX
    count = again ? (count % 3) + 1 : 1
    last = at
    return count
  }
}

export function wheelPixels({ deltaX, deltaY, deltaMode }: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>, height: number): { dx: number; dy: number } {
  const unit = deltaMode === 1 ? LINE_PX : deltaMode === 2 ? height : 1
  return { dx: deltaX * unit, dy: deltaY * unit }
}

/**
 * What a key pressed over the page is for: `send` — the page's; `go` — the person's reload or a step in the history;
 * `field` — left to the hidden field, which gets it as a paste, a copy, a composition or a phone's typing; `leave` — out
 * of the page; `none` — nobody's.
 */
export type KeyMeaning = { is: 'send'; input: Extract<TabInput, { kind: 'key' }>; also?: 'copy' } | { is: 'go'; to: (typeof GOES)[number] } | { is: 'field' } | { is: 'leave' } | { is: 'none' }

export function keyMeaning(event: KeyEvent, mac: boolean): KeyMeaning {
  const { key, code, keyCode, location, repeat, altKey, shiftKey } = event
  if (event.isComposing || keyCode === 229 || key === 'Dead' || key === 'Process' || key === 'Unidentified') return { is: 'field' }
  if (key === 'Escape' && shiftKey) return { is: 'leave' }
  // The other machine's main modifier may be another key: the pressed key itself says that it was held.
  if (key === (mac ? 'Meta' : 'Control') || key === 'Meta' || key === 'OS' || key === 'F11' || key === 'F12') return { is: 'none' }
  const graph = event.getModifierState('AltGraph')
  const primary = !graph && (mac ? event.metaKey : event.ctrlKey)
  // By the key's place: under a Cyrillic layout its letter is another.
  if (key === 'F5' || (primary && code === 'KeyR')) return { is: 'go', to: 'reload' }
  if ((primary && code === 'KeyV') || (shiftKey && key === 'Insert')) return { is: 'field' }
  if (!mac && altKey && !primary && (key === 'ArrowLeft' || key === 'ArrowRight')) return { is: 'go', to: key === 'ArrowLeft' ? 'back' : 'forward' }
  const letter = [...key].length === 1
  // Option on a Mac and AltGr elsewhere type a character of their own.
  const typed = letter && !primary && (graph || mac || !altKey) && (!mac || !event.ctrlKey)
  const text = typed ? key : key === 'Enter' && !primary ? '\r' : undefined
  const own = mac ? META : CTRL
  const mods = typed && (graph || altKey) ? modsOf(event) & SHIFT : primary ? modsOf(event) & ~own : modsOf(event)
  const input: Extract<TabInput, { kind: 'key' }> = {
    kind: 'key', type: 'down', key, code, keyCode,
    ...(text !== undefined && { text }),
    ...(location !== 0 && { location }),
    ...(repeat && { repeat }),
    ...(primary && { primary }),
    ...(mods !== 0 && { mods }),
  }
  return { is: 'send', input, ...(primary && !shiftKey && (code === 'KeyC' || code === 'KeyX') && { also: 'copy' as const }) }
}

/** The key let go of, for one sent before. */
export const keyUp = ({ key, code, keyCode, location }: Extract<TabInput, { kind: 'key' }>): TabInput => ({ kind: 'key', type: 'up', key, code, keyCode, ...(location !== undefined && { location }) })

const tap = (key: string, keyCode: number, text?: string): TabInput[] => {
  const down = { kind: 'key', type: 'down', key, code: key.length > 1 ? key : '', keyCode, ...(text !== undefined && { text }) } as const
  return [down, keyUp(down)]
}

/**
 * What the hidden field's change means for the page: a phone's keyboard tells no keys, only what the field holds now.
 * What the two values begin with stays, the rest of the old one is erased and the rest of the new one typed.
 */
export function typedInputs(before: string, now: string): TabInput[] {
  const [old, next] = [[...before], [...now]]
  let same = 0
  while (same < old.length && same < next.length && old[same] === next[same]) same++
  const erased = Array.from({ length: old.length - same }, () => tap('Backspace', 8)).flat()
  const lines = next.slice(same).join('').split('\n')
  const typed = lines.flatMap((line, index) => [
    ...(index === 0 ? [] : tap('Enter', 13, '\r')),
    ...([...line].length > KEYED_CHARS ? [{ kind: 'text', text: line } as const] : [...line].flatMap((char) => tap(char, 0, char))),
  ])
  return [...erased, ...typed]
}
