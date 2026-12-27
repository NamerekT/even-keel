import { resetKind } from '../../../src/limits/resets.js'
import type { EvenKeelState, MachineCard } from '../../../src/state.js'
import { shortAccountName } from '../accountName.js'
import { formatMoment } from '../format.js'
import { resetTexts } from '../i18n/reset-texts.js'
import { ResetSiteLink } from '../layout/AccountResets.js'
import { resetHold, type ResetHold } from '../layout/limitResets.js'
import { kindShown, noticeId, notDismissed, NoticeButtons } from '../layout/NoticeButtons.js'
import { Band } from '../ui/blocks.js'
import { LimitResetIcon } from '../ui/icons.js'
import './limitResetBand.css'

const markOf = (project: string) => noticeId('limit.reset', project)

/** The wait a reset would end, unless the kind is turned off or this wait was closed with "Got it". */
export function resetHoldShown(state: EvenKeelState, project: string, cards: readonly MachineCard[] = []): ResetHold | null {
  if (!kindShown(state, 'limit.reset')) return null
  const hold = resetHold(state, project, cards)
  return hold !== null && notDismissed(state, markOf(project), hold.stamp) ? hold : null
}

/** The chain waits for a limit its account has a reset for (BTN-981): the person presses it, the chain sees the open window itself. */
export function LimitResetBand({ state, project, hold }: { state: EvenKeelState; project: string; hold: ResetHold }) {
  const texts = resetTexts()
  return <Band tone="note" className="limit-reset-band" action={<>
    <ResetSiteLink entry={hold.entry} />
    <NoticeButtons stamps={{ [markOf(project)]: hold.stamp }} kind="limit.reset" small />
  </>}>
    <span className="limit-reset-band__text"><LimitResetIcon />
      <span>{texts.waits(hold.until === null ? null : formatMoment(hold.until, new Date()))} {texts.use(shortAccountName(hold.entry, state.account.accounts), texts.inline[resetKind(hold.reset)])}</span>
    </span>
  </Band>
}
