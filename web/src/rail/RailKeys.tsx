import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { parseCombo, PROJECT_ACTIONS, type HotkeyAction, type Modifier } from '../../../src/hotkeys.js'
import { formatCombo, isMac, modifiersOf } from '../hotkeys/combo.js'
import { useHotkeyLayout, useHotkeyLine } from '../hotkeys/useHotkeys.js'

const ACTIONS: readonly HotkeyAction[] = [...PROJECT_ACTIONS, 'noProject']
/** How long the modifiers are held before the numbers show: a press of the combination shows none. */
const HOLD_MS = 200
const MODIFIERS = ['Alt', 'AltGraph', 'Control', 'Meta', 'Shift']

interface Props {
  /** While the modifiers are held — the key of each place, a place whose own key has others gets none; else `null`. */
  onDigits: (digits: readonly (string | null)[] | null) => void
  /** A place's key was pressed; `true` — it opened something that stands while the modifiers are held. */
  onPick: (index: number, digits: readonly (string | null)[]) => boolean
  /** The modifiers of such a press were let go. */
  onRelease: () => void
}

/**
 * The keys that open the rail's places, apart from the list since the layout is read off the live state.
 */
export function RailKeys({ onDigits, onPick, onRelease }: Props) {
  const navigate = useNavigate()
  const { current } = useHotkeyLayout()
  const mac = isMac(navigator)
  const combos = PROJECT_ACTIONS.map((action) => current[action]).join(' ')
  /** The modifiers of the press that opened something: it stands until one of them is let go. */
  const opened = useRef<readonly Modifier[] | null>(null)
  const latest = useRef({ onDigits, onRelease })
  latest.current = { onDigits, onRelease }

  /** The label of each place, `null` for one whose own modifiers differ from the first's. */
  const labels = () => {
    const parsed = combos.split(' ').map((combo) => parseCombo(combo)!)
    const held = parsed[0]!.modifiers.join('+')
    return parsed.map((combo) => (combo.modifiers.join('+') === held ? formatCombo(combo.key, mac) : null))
  }

  useHotkeyLine(ACTIONS, (index) => {
    if (ACTIONS[index] === 'noProject') return navigate('/')
    if (onPick(index, labels())) opened.current = parseCombo(current[PROJECT_ACTIONS[index]!])!.modifiers
  })

  useEffect(() => {
    const release = (event: KeyboardEvent) => {
      const mine = opened.current
      if (mine === null || mine.length === 0 || mine.every((each) => modifiersOf(event, mac).includes(each))) return
      opened.current = null
      latest.current.onRelease()
    }
    const lost = () => {
      if (opened.current === null) return
      opened.current = null
      latest.current.onRelease()
    }
    window.addEventListener('keyup', release)
    window.addEventListener('blur', lost)
    return () => {
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', lost)
    }
  }, [mac])

  useEffect(() => {
    const held = parseCombo(combos.split(' ')[0]!)!.modifiers.join('+')
    if (held === '') return
    let timer: number | undefined
    let shown = false
    /** A key was pressed with the modifiers: a combination, not a hold, until they are let go. */
    let spent = false
    const hide = () => {
      window.clearTimeout(timer)
      timer = undefined
      if (!shown) return
      shown = false
      latest.current.onDigits(null)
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
          latest.current.onDigits(labels())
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
