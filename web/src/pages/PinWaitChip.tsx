import { t } from '../i18n/index.js'
import type { ChainBlock } from '../state.js'
import { Tipped } from '../ui/Tipped.js'
import type { TagWait } from '../ui/MachineTag.js'

type Wait = NonNullable<ChainBlock['pinWait']>

/** What the pinned machines' tag says of the wait (BTN-1807): its machines busy, away or turned off; absent — the chip says it. */
export function tagWait(wait: Wait | undefined): TagWait | undefined {
  return wait === undefined || wait.why === 'gone' || wait.why === 'none' || wait.why === 'elsewhere' ? undefined : wait.why
}

/**
 * A pin no machine can serve (BTN-1623, `ChainBlock.pinWait`) — its machines gone, none of the system it asks for
 * (BTN-2512), or another machine holding the task — is a press that opens the card, where the run's machines change.
 * Machines busy, away or turned off in the project (BTN-2424) are no chip: the tag says it.
 */
export function PinWaitChip({ wait, onOpen }: { wait: Wait; onOpen: () => void }) {
  if (tagWait(wait) !== undefined) return null
  const words = t.chain.pinWait
  const names = wait.machines.join(wait.why === 'none' ? t.machines.choice.or : ', ')
  const [label, tip] =
    wait.why === 'gone' ? [words.gone(names), words.goneTip(names)] : wait.why === 'none' ? [words.none(names), words.noneTip(names)] : [words.elsewhere, words.elsewhereTip(names)]
  return (
    <Tipped tip={tip} inline>
      <button
        type="button"
        className="chip chip--paused block__pin"
        aria-label={`${label}: ${words.open}`}
        onClick={(event) => {
          event.stopPropagation()
          onOpen()
        }}
      >
        {label}
      </button>
    </Tipped>
  )
}
