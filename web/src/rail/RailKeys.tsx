import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { parseCombo, PROJECT_ACTIONS, type HotkeyAction } from '../../../src/hotkeys.js'
import { formatCombo, isMac, modifiersOf } from '../hotkeys/combo.js'
import { useHotkeyLayout, useHotkeyLine } from '../hotkeys/useHotkeys.js'
import { projectPath } from '../projectLookup.js'

const ACTIONS: readonly HotkeyAction[] = [...PROJECT_ACTIONS, 'noProject']
/** How long the modifiers are held before the numbers show: a press of the combination shows none. */
const HOLD_MS = 200
const MODIFIERS = ['Alt', 'AltGraph', 'Control', 'Meta', 'Shift']

/**
 * The keys that open the projects by their place in the list, apart from it since the layout is read off the live state.
 * While their modifiers are held, `onDigits` gives the key of each place; a place whose own key has others gets none.
 */
export function RailKeys({ projects, onDigits }: { projects: readonly string[]; onDigits: (digits: readonly (string | null)[] | null) => void }) {
  const navigate = useNavigate()
  const { current } = useHotkeyLayout()
  useHotkeyLine(ACTIONS, (index) => {
    const project = projects[index]
    if (ACTIONS[index] === 'noProject') navigate('/')
    else if (project !== undefined) navigate(projectPath(project))
  })

  const combos = PROJECT_ACTIONS.map((action) => current[action]).join(' ')
  const tell = useRef(onDigits)
  tell.current = onDigits
  useEffect(() => {
    const parsed = combos.split(' ').map((combo) => parseCombo(combo)!)
    const held = parsed[0]!.modifiers.join('+')
    if (held === '') return
    const mac = isMac(navigator)
    const digits = parsed.map((combo) => (combo.modifiers.join('+') === held ? formatCombo(combo.key, mac) : null))
    let timer: number | undefined
    let shown = false
    /** A key was pressed with the modifiers: a combination, not a hold, until they are let go. */
    let spent = false
    const hide = () => {
      window.clearTimeout(timer)
      timer = undefined
      if (!shown) return
      shown = false
      tell.current(null)
    }
    const lost = () => {
      spent = false
      hide()
    }
    const onKey = (event: KeyboardEvent) => {
      if (modifiersOf(event, mac).join('+') !== held || document.querySelector('dialog[open]') !== null) {
        // Windows and Linux open the browser's menu on Alt let go alone, and here it only put the numbers away.
        if (shown && event.type === 'keyup' && event.key === 'Alt') event.preventDefault()
        lost()
      } else if (event.type === 'keydown' && !shown && !MODIFIERS.includes(event.key)) {
        spent = true
        hide()
      } else if (timer === undefined && !spent && event.type === 'keydown') {
        timer = window.setTimeout(() => {
          shown = true
          tell.current(digits)
        }, HOLD_MS)
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', lost)
    return () => {
      hide()
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', lost)
    }
  }, [combos])
  return null
}
