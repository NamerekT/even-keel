import type { ReactNode } from 'react'
import type { TaskSession } from '../../../src/chain/launches.js'
import { formatFullTime, formatStamp } from '../format.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { useLive } from '../live/context.js'
import { AccountTag } from '../ui/AccountTag.js'
import { SectionLabel } from '../ui/blocks.js'
import { ChatIcon, CompactIcon, KeepGoingIcon } from '../ui/icons.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { Tipped } from '../ui/Tipped.js'

interface SessionListProps {
  rows: TaskSession[]
  current: string | null
  onOpen: (row: TaskSession) => void
}

/** "Sessions of the task" of the session panel. */
export function SessionList(props: SessionListProps) {
  return (
    <section className="panel__sessions" aria-label={t.session.list}>
      <SectionLabel>{t.session.list}</SectionLabel>
      <SessionRows {...props} />
    </section>
  )
}

/** A task's sessions, a pressable row each. */
export function SessionRows({ rows, current, onOpen }: SessionListProps) {
  const { state } = useLive()
  const now = useNow(60_000)
  return (
    <ul className="sessions">
      {rows.map((row) => (
        <li key={row.sessionId} {...pressBlock} className="sessions__row">
          <button {...pressKey} type="button" className="sessions__open" onClick={() => onOpen(row)}>
            <span className="sessions__meta">
              <Tipped inline align="start" className="sessions__seg sessions__time" tip={formatFullTime(row.at)}>
                <time dateTime={row.at}>{formatStamp(row.at, now)}</time>
              </Tipped>
              <span className="sessions__seg sessions__account">
                <AccountTag account={row.account} agent={row.agent ?? state?.sessions.find((session) => session.sessionId === row.sessionId)?.agent} />
              </span>
              <span className="sessions__seg sessions__id">
                <span className="cap-text">{row.sessionId.slice(0, 8)}</span>
              </span>
              {row.sessionId === current && <span className="sessions__now">{t.session.current}</span>}
            </span>
          </button>
          <SessionHow row={row} />
        </li>
      ))}
    </ul>
  )
}

/** A session's count in the list: an icon and the number, the words in the tip (docs/design.md, "Facts are never glued"). */
function CountBadge({ count, tip, children }: { count: number; tip: string; children: ReactNode }) {
  return (
    <Tipped inline focusable align="start" tip={tip}>
      <span className="sessions__badge" role="img" aria-label={tip}>
        {children}
        {count}
      </span>
    </Tipped>
  )
}

/** How a session started with its resumes, answers and compactions as badges, then how it ended, a line each. */
export function SessionHow({ row }: { row: TaskSession }) {
  const compactions = row.compactions ?? 0
  return (
    <>
      <span className="sessions__how">
        <span>{launchText(row)}</span>
        {row.resumed > 0 && <CountBadge count={row.resumed} tip={t.session.resumed(row.resumed)}><KeepGoingIcon /></CountBadge>}
        {row.answers > 0 && <CountBadge count={row.answers} tip={t.session.answered(row.answers)}><ChatIcon /></CountBadge>}
        {compactions > 0 && <CountBadge count={compactions} tip={t.session.compacted(compactions)}><CompactIcon /></CountBadge>}
      </span>
      {row.left !== undefined && <span className="sessions__end">{leftText(row.left)}</span>}
      {row.replaced !== undefined && <span className="sessions__end">{replacedText(row.replaced)}</span>}
    </>
  )
}

export function launchText(row: TaskSession): string {
  return row.how === 'relay' || row.cause !== undefined ? t.session.relayed[row.cause ?? 'limit'] : t.session.launches[row.how]
}

function replacedText(replaced: NonNullable<TaskSession['replaced']>): string {
  return replaced.how === 'relay' || replaced.cause !== undefined ? t.session.replacedRelay[replaced.cause ?? 'limit'] : t.session.replaced[replaced.how]
}

function leftText(left: NonNullable<TaskSession['left']>): string {
  return left.reason === 'skip' ? t.session.skipped : t.session.postponed(t.common.taskKeys(left.blockers))
}
