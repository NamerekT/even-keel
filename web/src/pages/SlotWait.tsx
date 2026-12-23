import { useLocation, useNavigate } from 'react-router'
import type { Notice } from '../../../src/notice/notice.js'
import { sayIds, sentence, t } from '../i18n/index.js'
import type { SlotReason } from '../slotReasons.js'
import { ProjectLinks } from '../ui/ProjectLinks.js'
import { Tipped } from '../ui/Tipped.js'
import { canCopy, useCopied } from '../ui/useCopied.js'
import { cardAddress } from './OpenCard.js'
import './slotWait.css'

const COPIED_MS = 2000
const FILES_SHOWN = 3

/**
 * The wait for a free slot (BTN-2252): what waits, then a line per slot with why it is taken and one button; `plain` —
 * without the buttons, inside a tip. What lies uncommitted in a slot is someone's work, so the page only copies the
 * folder's path and never touches the files.
 */
export function SlotWait({ notice, reasons, plain }: { notice: Notice; reasons: SlotReason[]; plain: boolean }) {
  // A copy, not a spread: a spread over the `Notice` union is a union too large for the compiler.
  const head = structuredClone(notice)
  head.items = []
  return (
    <>
      <strong className="slot-wait__head">
        <ProjectLinks text={sentence(sayIds(head))} />
      </strong>
      {reasons.map((reason, index) => (
        <span key={index} className="slot-wait__reason">
          <span className="slot-wait__text">{reasonText(reason)}</span>
          {!plain && (reason.kind === 'dirty' ? <CopyPath path={reason.path} /> : <OpenTask task={reason.tasks[0]} />)}
        </span>
      ))}
    </>
  )
}

function reasonText(reason: SlotReason): string {
  if (reason.kind === 'busy') return t.slotWait.busy(reason.slot, reason.tasks)
  const { slot, files } = reason
  return t.slotWait.dirty(slot, files.length, files.slice(0, FILES_SHOWN), Math.max(0, files.length - FILES_SHOWN))
}

function CopyPath({ path }: { path: string }) {
  const { copied, press } = useCopied(COPIED_MS)
  if (!canCopy()) return null
  return (
    <Tipped inline acts tip={path}>
      <button type="button" className="button button--small" onClick={() => press(path)}>
        {copied ? t.slotWait.copied : t.slotWait.copyPath}
      </button>
    </Tipped>
  )
}

function OpenTask({ task }: { task: string | undefined }) {
  const card = cardAddress(useLocation(), useNavigate())
  if (task === undefined) return null
  return (
    <button type="button" className="button button--small" onClick={() => card.open(task)}>
      {t.slotWait.open(task)}
    </button>
  )
}
