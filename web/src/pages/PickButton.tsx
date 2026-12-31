import { formatCombo } from '../hotkeys/combo.js'
import { useHotkeyLayout } from '../hotkeys/useHotkeys.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { FrameIcon, PointerIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { toggleTip } from './TranscriptParts.js'
import type { PointMode } from './useLivePlaces.js'

const LOOKS = { element: { Icon: PointerIcon, action: 'pickElement' }, area: { Icon: FrameIcon, action: 'pickArea' } } as const

interface Props {
  mode: PointMode
  on: boolean
  /** Greyed: there is nothing to point at, or nowhere for the remark. */
  off: boolean
  /** Whether the chat has a field for the remark. */
  takes: boolean
  /** What the mode does, from its name on. */
  tip: string
  onPress: () => void
}

/** The button of a mode of pointing at a place, of a page or a picture: a bare icon, its name, meaning and key in the tip. */
export function PickButton({ mode, on, off, takes, tip, onPress }: Props) {
  const words = t.session.chat.live.point
  const coarse = useCoarsePointer()
  const { current, mac } = useHotkeyLayout()
  const { Icon, action } = LOOKS[mode]
  const why = `${words[mode]}. ${words.noField}`
  return (
    <Tipped inline acts={!off} tip={!takes ? why : coarse ? tip : toggleTip(tip, formatCombo(current[action], mac))}>
      <button type="button" className="icon-button live-tools__button live-tools__mode" aria-label={words[mode]} aria-pressed={on} aria-disabled={off || undefined} onClick={off ? undefined : onPress}>
        <Icon />
      </button>
    </Tipped>
  )
}
