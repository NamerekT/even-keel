import { useRef, type ReactNode } from 'react'
import type { StatsTaskDetail } from '../../../src/stats/model.js'
import { tallyPlace } from '../accountName.js'
import { formatMoment, formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { HelpTip } from '../pages/settingsParts.js'
import { AccountTag } from '../ui/AccountTag.js'
import { FactList } from '../ui/blocks.js'
import { seriesStyle } from '../ui/series.js'
import { Tipped } from '../ui/Tipped.js'
import { useLateContent } from '../ui/unfold.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { AnswerNotice, loadedData, useStatsAnswer } from './common.js'
import { formatSeconds, formatShare, formatUsd, kindLabel, launchLabel, modelLabel, reasonLabel } from './format.js'
import { costTip } from './spendColumns.js'

const tokens = (count: number | null) => (count === null ? '?' : formatTokens(count))

/**
 * What a row of the tasks' or the chats' table unfolds: its sessions on a timeline. `id` is a task or a chat;
 * `costNotes` and `facts` — what a narrow row's two lines have no room for; `empty` — the line of a row without sessions.
 */
export function SessionsDetail({ id, costNotes, facts, empty }: { id: string; costNotes: ReactNode | null; facts: ReactNode | null; empty: string }) {
  const { statsTask } = useLive()
  const loaded = useStatsAnswer(`task:${id}`, () => statsTask(id), false)
  const detail = loadedData(loaded)
  const frame = useRef<HTMLDivElement>(null)
  useHeightGlide(frame, loaded === null)
  useLateContent(loaded === null)
  return (
    <div ref={frame} className="task-detail">
      {costNotes !== null && <p className="task-detail__cost">{costNotes}</p>}
      {facts !== null && <FactList className="tasks__own">{facts}</FactList>}
      {detail === null ? <AnswerNotice loaded={loaded} /> : <Timeline detail={detail} empty={empty} />}
    </div>
  )
}

function Timeline({ detail, empty }: { detail: StatsTaskDetail; empty: string }) {
  const { state } = useLive()
  const now = new Date()
  const times = [...detail.sessions.flatMap((each) => [each.firstAt, each.lastAt]), ...detail.spans.flatMap((each) => [each.fromAt, each.toAt])].map(Date.parse)
  if (times.length === 0) return <p className="placeholder">{empty}</p>
  const start = Math.min(...times)
  const length = Math.max(Math.max(...times) - start, 60_000)
  const at = (moment: string) => `${((Date.parse(moment) - start) / length) * 100}%`
  const width = (from: string, to: string) => `max(3px, ${((Date.parse(to) - Date.parse(from)) / length) * 100}%)`

  return (
    <div className="timeline">
      <div className="timeline__axis">
        <span>{formatMoment(new Date(start).toISOString(), now)}</span>
        <span>{formatMoment(new Date(start + length).toISOString(), now)}</span>
      </div>
      <ul className="timeline__rows">
        {detail.sessions.map((session, index) => (
          <li key={session.sessionId} className="timeline__row">
            <span className="timeline__label">
              <Tipped className="timeline__name" tip={session.title ?? session.sessionId} align="start" inline>
                {launchLabel(session.reason)}
              </Tipped>
              <span className="timeline__meta">
                {session.model !== null && <span className="tag">{modelLabel(session.model.replace(/^claude-([a-z]+).*$/, '$1'))}</span>}
                {costTip(session) === null ? (
                  <span>{formatUsd(session.cost)}</span>
                ) : (
                  <Tipped tip={costTip(session)} align="start" inline>
                    {formatUsd(session.cost)}
                  </Tipped>
                )}
              </span>
              {session.account !== null && <AccountTag account={session.account} agent={state?.sessions.find((each) => each.sessionId === session.sessionId)?.agent} folder={tallyPlace(state, session.account)} />}
            </span>
            <span className="timeline__track">
              <span className="timeline__bar" style={{ ...seriesStyle((index % 8) + 1), left: at(session.firstAt), width: width(session.firstAt, session.lastAt) }} />
              {detail.spans
                .filter((span) => span.sessionId === session.sessionId)
                .map((span) => (
                  <span
                    key={span.id}
                    className="timeline__span"
                    style={{ left: at(span.fromAt), width: width(span.fromAt, span.toAt) }}
                    title={`${reasonLabel(span.reason)}: ${span.kinds.map(kindLabel).join(', ')}`}
                  />
                ))}
              {detail.compactions
                .filter((compaction) => compaction.sessionId === session.sessionId)
                .map((compaction) => (
                  <span key={compaction.at} className="timeline__compact" style={{ left: at(compaction.at) }}>
                    <Tipped
                      className="timeline__compact-hit"
                      tip={t.stats.tasks.compaction(compaction.trigger, tokens(compaction.preTokens), tokens(compaction.postTokens))}
                      align="start"
                      inline
                      focusable
                    >
                      <span className="timeline__compact-tick" />
                    </Tipped>
                  </span>
                ))}
            </span>
          </li>
        ))}
      </ul>
      {detail.spans.length > 0 && (
        <ul className="stuck-list">
          {detail.spans.map((span) => (
            <li key={span.id} className="stuck-list__item">
              <span className="stuck-list__head">
                <span className="stuck-list__when">{formatMoment(span.toAt, now)}</span>
                <span className="stuck-list__kinds">{span.kinds.map(kindLabel).join(', ')}</span>
              </span>
              <span className="stuck-list__facts">
                <strong>{reasonLabel(span.reason)}</strong>
                {span.note !== null && span.note !== '' && ` — ${span.note}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {detail.steps.length > 0 && (
        <p className="task-steps">
          {t.stats.tasks.steps}<HelpTip text={t.stats.tasks.stepsNote} />{' '}
          {detail.steps.map((step) => (
            <span key={step.step} className="task-steps__step" title={`${t.stats.tasks.launches(step.runs)}, ${formatSeconds(step.seconds)}`}>
              <code>{step.step}</code> {step.share === null ? formatSeconds(step.seconds) : formatShare(step.share * 100)}
            </span>
          ))}
        </p>
      )}
    </div>
  )
}
