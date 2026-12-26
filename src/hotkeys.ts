/**
 * The page's hotkeys (BTN-880), shared by the server, which keeps a browser's layout, and the page, which reads keys.
 * A combination is neutral text: modifiers in the order of `MODIFIERS`, then one key, joined by `+` (`Mod+Enter`).
 * `Mod` is Cmd on a Mac and Ctrl elsewhere; `Ctrl` is a Mac's Control, `Meta` the Windows key elsewhere.
 */

/** Open the projects of the rail's list by their place in it (BTN-2528). */
export const PROJECT_ACTIONS = ['project1', 'project2', 'project3', 'project4', 'project5', 'project6', 'project7', 'project8', 'project9'] as const

export const HOTKEY_ACTIONS = ['chainRun', 'chatTask', 'chatPanel', 'dictate', 'search', ...PROJECT_ACTIONS, 'noProject'] as const
export type HotkeyAction = (typeof HOTKEY_ACTIONS)[number]

/** A browser's own combinations: only the actions it changed, the rest keep `defaultHotkeys`. */
export type HotkeyBindings = Partial<Record<HotkeyAction, string>>

/**
 * `chatTask` toggles the chat window's task panel (BTN-891), `chatPanel` the panel with tabs beside the chat (BTN-2382),
 * `dictate` the microphone of its field (BTN-2370); `search` opens and closes the search bar (BTN-2084); `noProject`
 * opens the page without a project.
 */
const DEFAULTS: Readonly<Record<HotkeyAction, string>> = { chainRun: 'Mod+Enter', chatTask: 'Mod+B', chatPanel: 'Mod+Alt+B', dictate: 'Mod+M', search: 'Mod+Period', project1: 'Alt+1', project2: 'Alt+2', project3: 'Alt+3', project4: 'Alt+4', project5: 'Alt+5', project6: 'Alt+6', project7: 'Alt+7', project8: 'Alt+8', project9: 'Alt+9', noProject: 'Alt+0' }
/** Cmd+M folds the window on a Mac. */
const MAC_DEFAULTS: Readonly<Record<HotkeyAction, string>> = { ...DEFAULTS, dictate: 'Ctrl+M' }

export const defaultHotkeys = (mac: boolean): Readonly<Record<HotkeyAction, string>> => (mac ? MAC_DEFAULTS : DEFAULTS)

/** Actions that run while a person types in a field: Enter there sends or breaks the line, so they never take it. */
export const TYPING_ACTIONS: readonly HotkeyAction[] = ['chatTask', 'chatPanel', 'dictate', 'search', ...PROJECT_ACTIONS, 'noProject']

/** Actions that run everywhere: in a field and over an open dialog, which hold the other actions back. */
export const ANYWHERE_ACTIONS: readonly HotkeyAction[] = ['search']

export const MODIFIERS = ['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift'] as const
export type Modifier = (typeof MODIFIERS)[number]

const KEY = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Enter|Space|Tab|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/

/** The id a browser made for itself and keeps in its `localStorage`. */
export const BROWSER_ID = /^[A-Za-z0-9-]{8,64}$/

export interface Combo {
  modifiers: Modifier[]
  key: string
}

/** `null` — not a combination: an unknown key, a modifier out of order or twice, no key. */
export function parseCombo(text: string): Combo | null {
  const parts = text.split('+')
  const key = parts.pop()!
  if (!KEY.test(key)) return null
  let last = -1
  for (const part of parts) {
    const at = MODIFIERS.indexOf(part as Modifier)
    if (at <= last) return null
    last = at
  }
  return { modifiers: parts as Modifier[], key }
}

export function comboText(combo: Combo): string {
  return [...combo.modifiers, combo.key].join('+')
}

export function isHotkeyAction(value: string): value is HotkeyAction {
  return (HOTKEY_ACTIONS as readonly string[]).includes(value)
}

/** A layout as the page sent it; `null` — not one: an unknown action or a broken combination. */
export function hotkeyBindingsOf(raw: unknown): HotkeyBindings | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const bindings: HotkeyBindings = {}
  for (const [action, combo] of Object.entries(raw)) {
    if (!isHotkeyAction(action) || typeof combo !== 'string' || parseCombo(combo) === null) return null
    bindings[action] = combo
  }
  return bindings
}

/** Every action's combination: the browser's own over the defaults. */
export function resolvedHotkeys(own: HotkeyBindings | undefined, mac: boolean): Record<HotkeyAction, string> {
  return { ...defaultHotkeys(mac), ...own }
}
