import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { ANYWHERE_ACTIONS, BROWSER_ID, resolvedHotkeys, TYPING_ACTIONS, type HotkeyAction, type HotkeyBindings } from '../../../src/hotkeys.js'
import { useLive } from '../live/context.js'
import { comboOf, isMac, keysBlocked } from './combo.js'

const BROWSER_KEY = 'even-keel.browser'
let fallbackId: string | null = null

/**
 * The id this browser keeps its hotkeys under (BTN-880), made once and kept in `localStorage`; each page address has
 * its own storage, so each is a browser of its own. Without storage the id lives as long as the tab.
 */
export function browserId(): string {
  try {
    const kept = localStorage.getItem(BROWSER_KEY)
    if (kept !== null && BROWSER_ID.test(kept)) return kept
    const made = newId()
    localStorage.setItem(BROWSER_KEY, made)
    return made
  } catch {
    fallbackId ??= newId()
    return fallbackId
  }
}

// `crypto.randomUUID` needs a secure context; a page opened by a LAN address over http has none.
function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export interface HotkeyLayout {
  browser: string
  /** What this browser changed, sent whole on each change. */
  own: HotkeyBindings
  current: Record<HotkeyAction, string>
  mac: boolean
}

export function useHotkeyLayout(): HotkeyLayout {
  const { state } = useLive()
  const browser = browserId()
  const own = state?.hotkeys?.[browser] ?? {}
  const mac = isMac(navigator as Navigator & { userAgentData?: { platform?: string } })
  return { browser, own, current: resolvedHotkeys(own, mac), mac }
}

/**
 * A dialog's own action (`chatTask`): the handler goes on the dialog's `onKeyDown` and runs `run` on the action's
 * combination pressed anywhere inside it, typing in its fields included; only an IME composing holds it.
 */
export function useDialogHotkey(action: HotkeyAction, run: () => void): (event: ReactKeyboardEvent) => void {
  const { current, mac } = useHotkeyLayout()
  return (event) => {
    if (event.repeat || event.nativeEvent.isComposing || comboOf(event, mac) !== current[action]) return
    event.preventDefault()
    run()
  }
}

/**
 * An action of the window `element` stands in (`dictate`): runs `run` on its combination wherever the focus is, a field
 * included, while that window is the top one and not folded away. `null` leaves the key to the browser. `first` — the
 * key is taken before anything on the page hears it, such as the field that sends the keys to a site.
 */
export function useWindowHotkey(action: HotkeyAction, element: RefObject<Element | null>, run: (() => void) | null, first = false): void {
  const { current, mac } = useHotkeyLayout()
  const combo = current[action]
  const latest = useRef(run)
  latest.current = run
  const on = run !== null
  useEffect(() => {
    if (!on) return
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || comboOf(event, mac) !== combo) return
      const at = element.current
      const top = [...document.querySelectorAll('dialog[open]')].at(-1)
      if (at === null || at.closest('[inert]') !== null || (top !== undefined && !top.contains(at))) return
      // A held key is taken too: its repeats are not the browser's either.
      event.preventDefault()
      if (first) event.stopPropagation()
      if (!event.repeat) latest.current?.()
    }
    window.addEventListener('keydown', onKey, first)
    return () => window.removeEventListener('keydown', onKey, first)
  }, [combo, mac, on, element, first])
}

/**
 * Runs `run` on the action's combination while the calling component is on the page, unless a field or a dialog holds
 * the keys. An action of `TYPING_ACTIONS` runs in a field too, one of `ANYWHERE_ACTIONS` in a field and over a dialog;
 * an IME composing and a press a layer already took (the hotkeys window recording one) hold every action.
 */
export function useHotkey(action: HotkeyAction, run: () => void): void {
  useHotkeyLine([action], run)
}

/** `useHotkey` for a row of actions under one listener; `run` gets the place of the pressed one. */
export function useHotkeyLine(actions: readonly HotkeyAction[], run: (index: number) => void): void {
  const { current, mac } = useHotkeyLayout()
  const combos = actions.map((action) => current[action]).join(' ')
  const names = actions.join(' ')
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const pressed = event.repeat ? null : comboOf(event, mac)
      const index = pressed === null ? -1 : combos.split(' ').indexOf(pressed)
      if (index < 0) return
      const action = names.split(' ')[index] as HotkeyAction
      if (ANYWHERE_ACTIONS.includes(action) ? event.isComposing || event.defaultPrevented : keysBlocked(event, document, TYPING_ACTIONS.includes(action))) return
      event.preventDefault()
      latest.current(index)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [combos, mac, names])
}
