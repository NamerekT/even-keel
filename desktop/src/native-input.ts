/** The person's own mouse and keyboard in a session's tab, as the browser code knows them (`docs/browser/app.md`); needs no Electron. */
import type { MouseButton, TabInput } from '../../src/browser/tab-input.js'

interface MouseEvent {
  type: string
  x: number
  y: number
  button?: string | undefined
}

export interface NativeKey {
  type: string
  key: string
  code: string
  isAutoRepeat: boolean
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

/** What the protocol calls each event of the view. */
const SENT: Record<string, string> = { mousePressed: 'mouseDown', mouseReleased: 'mouseUp', mouseMoved: 'mouseMove' }
const BUTTONS = new Set(['left', 'middle', 'right'])

/** Tells the agent's own mouse, which comes to the view as any other, by what was just sent. */
export class OwnMouse {
  private readonly on: { params: unknown; type: string; x: number; y: number }[] = []

  sent(params: Record<string, unknown>): void {
    const type = SENT[String(params.type)]
    if (type !== undefined) this.on.push({ params, type, x: Number(params.x), y: Number(params.y) })
  }

  /** The page has it: what comes after is not it. */
  done(params: Record<string, unknown>): void {
    const at = this.on.findIndex((each) => each.params === params)
    if (at >= 0) this.on.splice(at, 1)
  }

  takes({ type, x, y }: MouseEvent): boolean {
    // The view tells whole pixels.
    const at = this.on.findIndex((each) => each.type === type && Math.abs(each.x - x) <= 1 && Math.abs(each.y - y) <= 1)
    if (at < 0) return false
    this.on.splice(at, 1)
    return true
  }
}

/** A press or its end; `null` — a move, which tells nothing of what the person did. */
export function inputOfMouse({ type, x, y, button }: MouseEvent): TabInput | null {
  if (type !== 'mouseDown' && type !== 'mouseUp') return null
  return { kind: 'mouse', type: type === 'mouseDown' ? 'down' : 'up', x, y, button: BUTTONS.has(button ?? '') ? (button as MouseButton) : 'left' }
}

export function inputOfKey({ type, key, code, isAutoRepeat, control, meta, alt, shift }: NativeKey, mac: boolean): TabInput {
  const mods = (alt ? 1 : 0) | (control && mac ? 2 : 0) | (meta && !mac ? 4 : 0) | (shift ? 8 : 0)
  const primary = mac ? meta : control
  const types = key.length === 1 && !control && !meta
  return { kind: 'key', type: type === 'keyUp' ? 'up' : 'down', key, code, keyCode: 0, ...(types && { text: key }), ...(isAutoRepeat && { repeat: true }), ...(mods !== 0 && { mods }), ...(primary && { primary }) }
}

/** `keyCode` as old sites read it, which Electron does not tell; letters and digits go by their `code`. */
const KEY_CODES: Record<string, number> = { Alt: 18, AltGraph: 18, Control: 17, Shift: 16, Meta: 91, Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 }

/** The debugger's command that ends a key or a button held in the site; `null` — a person here holds nothing else. */
export function releaseOf(input: TabInput): [method: string, params: Record<string, unknown>] | null {
  if (input.kind === 'mouse') return ['Input.dispatchMouseEvent', { type: 'mouseReleased', x: input.x, y: input.y, button: input.button, buttons: 0, clickCount: 1 }]
  if (input.kind !== 'key') return null
  const { key, code } = input
  const keyCode = KEY_CODES[key] ?? /^(?:Key|Digit)(.)$/.exec(code)?.[1]?.charCodeAt(0) ?? 0
  return ['Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode }]
}

/** The endings a file field takes, for the system's dialog; none — it takes kinds the dialog has no word for, and any file is shown. */
export function extensionsOf(accept: string): string[] {
  const parts = accept.split(',').map((each) => each.trim()).filter((each) => each !== '')
  return parts.every((each) => /^\.[\w-]+$/.test(each)) ? parts.map((each) => each.slice(1).toLowerCase()) : []
}
