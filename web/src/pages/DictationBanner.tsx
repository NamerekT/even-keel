import type { Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { FoldPresence } from '../ui/Fold.js'
import { ComposerBanner } from './ComposerBanner.js'
import type { DictationProblem } from './dictation.js'
import { NoticeFixButton } from './FixButtons.js'
import { noticeFixOf } from './noticeFix.js'

/** Why the microphone does not write, where its button has no tip to say it. */
export interface DictationTrouble {
  why: Notice | DictationProblem
  /** Read: the button gets its own look back. */
  dismiss: () => void
}

export const troubleText = (why: DictationTrouble['why']): string => (typeof why === 'string' ? t.session.chat.dictate[why] : say(why))

/** The reason of the amber microphone over the field of a touch screen (BTN-2372), with the way to the setting that mends it. */
export function DictationBanner({ trouble, project }: { trouble: DictationTrouble | null; project?: string }) {
  return <FoldPresence className="chat__banner">{trouble !== null && <Banner trouble={trouble} project={project} />}</FoldPresence>
}

function Banner({ trouble: { why, dismiss }, project }: { trouble: DictationTrouble; project?: string }) {
  const notice = typeof why === 'string' ? null : why
  return (
    <ComposerBanner
      tone="warn"
      className={noticeFixOf(notice) === null ? undefined : 'chat-banner--offer'}
      actions={<NoticeFixButton project={project ?? null} notice={notice} />}
      onClose={dismiss}
    >
      {troubleText(why)}
    </ComposerBanner>
  )
}
