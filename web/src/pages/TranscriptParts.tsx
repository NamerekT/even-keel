import { useState, type ReactNode } from 'react'
import { formatElapsed } from '../format.js'
import { formatCombo } from '../hotkeys/combo.js'
import { useHotkeyLayout } from '../hotkeys/useHotkeys.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import type { ChatHandover } from '../sessionStart.js'
import { FoldPresence } from '../ui/Fold.js'
import { SidebarIcon } from '../ui/icons.js'
import { Loader } from '../ui/Loader.js'
import type { LoaderPhase } from '../ui/loaderPhase.js'
import { Tipped } from '../ui/Tipped.js'

const TICK_MS = 1_000

/** A line over the field: comes and goes by a fold with its gap, the one there as the window opens stands at once. */
export function FootLine({ children }: { children: ReactNode }) {
  return <FoldPresence appear={false}>{Boolean(children) && <div className="transcript__foot-line">{children}</div>}</FoldPresence>
}

/** The boat under the user's message while a new session takes it over, with the phase and the time since the press. */
export function HandoverLoader({ handover, phase }: { handover: ChatHandover; phase: Exclude<LoaderPhase, 'done'> }) {
  const now = useNow(TICK_MS)
  const elapsed = formatElapsed(Math.max(0, now.getTime() - Date.parse(handover.since)))
  return <Loader phase={phase} label={t.session.chat.handing[handover.phase]} time={elapsed} fit="fill" />
}

export function toggleTip(label: string, keys: string) {
  return <><span>{label}</span><kbd className="tip__keys">{keys}</kbd></>
}

/** The head's switch of the task panel, at the side the panel opens on; on a phone it opens the full card. */
export function TaskToggle({ open, narrow, checks, onToggle }: { open: boolean; narrow: boolean; checks: boolean; onToggle: () => void }) {
  const { current, mac } = useHotkeyLayout()
  const words = checks ? t.session.chat.checks : t.session.chat.task
  const label = narrow && !checks ? t.session.chat.task.card : open ? words.hide : words.show
  return (
    <Tipped inline align="start" tip={narrow ? label : toggleTip(label, formatCombo(current.chatTask, mac))}>
      <button
        type="button"
        className={`chat__task-toggle${open ? ' chat__task-toggle--on' : ''}`}
        aria-label={label}
        aria-pressed={narrow ? undefined : open}
        onClick={onToggle}
      >
        <SidebarIcon />
      </button>
    </Tipped>
  )
}

/** The window's title cut to one line: the full one and the session's id in the tip, a press copies the id. */
export function WindowTitle({ sessionId, title }: { sessionId: string; title: string }) {
  const [copied, setCopied] = useState(false)
  const tip = sessionId === '' ? [title] : [title, t.session.chat.head.session(sessionId), copied ? t.session.chat.head.copied : t.session.chat.head.copy]
  return (
    <Tipped inline align="start" className="transcript__title-tip" tip={tip.map((line) => <span key={line} className="transcript__tip-line">{line}</span>)}>
      <button
        type="button"
        className="panel__title transcript__title"
        onClick={() => {
          if (sessionId !== '') void navigator.clipboard?.writeText(sessionId).then(() => setCopied(true), () => {})
        }}
        onBlur={() => setCopied(false)}
      >
        {title}
      </button>
    </Tipped>
  )
}
