import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import type { ContextScale, EvenKeelState, SessionRecord, SessionView } from '../../../src/state.js'
import { accountOf, type FolderPlace } from '../accountName.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { AccountCard } from '../layout/AccountLevels.js'
import '../layout/accountLevels.css'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { useNow, useSharedNow } from '../layout/useNow.js'
import { useLive } from '../live/context.js'
import { placeAccount } from '../machineAccountView.js'
import { AccountTag } from '../ui/AccountTag.js'
import { SectionLabel } from '../ui/blocks.js'
import { BottomSheet } from '../ui/BottomSheet.js'
import { BranchIcon } from '../ui/icons.js'
import { modelTip } from '../ui/modelLabel.js'
import { ModelName } from '../ui/ModelName.js'
import { EffortBars } from '../ui/RunLabelTag.js'
import { Tipped } from '../ui/Tipped.js'
import { handoffAsk, ringFacts, type HandoffAsk, type RingFacts } from './contextRing.js'
import { EditSize } from './ToolCalls.js'
import type { ChatEdits } from './chatEdits.js'
import { accountQuiet } from './projectChats.js'
import { fromLayerAbove } from '../ui/layers.js'
import './chatStatus.css'

/** What the status line knows of a session: all of it for one the state lists, its record's facts for a past one. */
export interface StatusFacts {
  sessionId: string
  agent: string | undefined
  account: string | null
  /** The session's account folder, which names it in place of `account` while signed out (BTN-2116); absent — `account` does. */
  folder?: FolderPlace
  branch: string | null
  model: string | null
  /** The catalogue's name of `model` (`SessionView.modelTitle`); absent — none. */
  modelTitle?: string
  effort: string | null
  /** `null` — nothing is known of the context. */
  context: { tokens: number; window: number | null } | null
}

/**
 * The facts of the window's session: from the chat's target or the state, else read once from its record. `machine` — a
 * project chat's, whose `account` is then its folder there.
 */
export function useStatusFacts(sessionId: string, account: string | null, listed: SessionView | null, machine?: string): StatusFacts {
  const { state, session } = useLive()
  const [record, setRecord] = useState<SessionRecord | null>(null)
  const known = listed !== null
  useEffect(() => {
    // A project chat before its first message has no session yet (BTN-1231).
    if (known || sessionId === '') return
    let alive = true
    session(sessionId).then(
      (found) => alive && setRecord(found),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [sessionId, known])
  const named = machine === undefined || account === null ? undefined : { account, machine }
  if (listed !== null) {
    const folder = sessionFolder(state, account, listed, named)
    return {
      sessionId,
      agent: listed.agent,
      account,
      ...(folder !== undefined && { folder }),
      branch: listed.branch,
      model: listed.model,
      ...(listed.modelTitle === undefined ? {} : { modelTitle: listed.modelTitle }),
      effort: listed.effort,
      context: { tokens: listed.contextTokens, window: listed.contextWindow },
    }
  }
  return {
    sessionId,
    agent: record?.agent,
    account: account ?? record?.account ?? null,
    ...(named !== undefined && { folder: named }),
    branch: record?.branch ?? null,
    model: record?.model ?? null,
    ...(record?.modelTitle === undefined ? {} : { modelTitle: record.modelTitle }),
    effort: record?.effort ?? null,
    context: record === null || record.contextTokens === 0 ? null : { tokens: record.contextTokens, window: record.contextWindow },
  }
}

/** The sign-in card of the session while it still waits for its folder (BTN-2024). */
const openCard = (state: EvenKeelState | null | undefined, sessionId: string) =>
  state?.signIns?.find((card) => card.sessionId === sessionId && (card.phase === 'out' || card.phase === 'waiting'))

/**
 * The folder to name the session's account by: its open sign-in card's, else the chat's own (`chat`), else the session's
 * while it tells no e-mail.
 */
export function sessionFolder(state: EvenKeelState | null | undefined, account: string | null, listed: SessionView, chat?: FolderPlace): FolderPlace | undefined {
  const card = openCard(state, listed.sessionId)
  if (card !== undefined) return card
  if (chat !== undefined) return chat
  if (account !== null || listed.folder === undefined) return undefined
  const machine = state?.signIns?.find((each) => each.sessionId === listed.sessionId)?.machine
    ?? state?.taskSessions[listed.task]?.find((run) => run.sessionId === listed.sessionId)?.machine
  return { account: listed.folder, ...(machine !== undefined && { machine }) }
}

interface Props {
  facts: StatusFacts
  scale: ContextScale | null
  edits: ChatEdits | null
  /** The session as the state lists it; `null` — it does not. With `starting` it tells whether the account is quiet. */
  session: SessionView | null
  starting: boolean
  /** The account's look told by a project chat's card (`chatTone`), which outranks `session`; absent — none. */
  quiet?: boolean
  /** The chip of the session's last check (`CheckChip`, BTN-1304), after the branch; absent — it ran none. */
  check?: ReactNode
}

/**
 * The line under the chat's field, what the session is at now: its branch, the lines changed (`chatEdits`) and its
 * last check at the left; its account, quiet while the cache is cold (`accountQuiet`), the model and effort of its last answer and the
 * ring of its context at the right.
 */
export function ChatStatus({ facts, scale, edits, session, starting, quiet: told, check }: Props) {
  const { state } = useLive()
  const now = useSharedNow()
  // Red while the session's folder is signed out and it has not gone on yet (BTN-2024).
  const out = openCard(state, facts.sessionId) !== undefined
  const quiet = told === undefined ? accountQuiet(session, starting, now) : told && !starting
  const head = t.session.chat.head
  const changed = edits === null ? null : (edits.of === 'branch' ? head.branchEdits : head.checkoutEdits)(edits.added, edits.removed)
  const place = [facts.branch === null ? null : head.branch(facts.branch), changed].filter((part) => part !== null)
  return (
    <div className="chat-status">
      {place.length > 0 && (
        <Tipped inline align="start" className="chat-status__place" tip={place.map((part) => <span key={part} className="chat-status__tip-line">{part}</span>)} focusable>
          {facts.branch !== null && (
            <span className="chat-status__branch">
              <BranchIcon />
              <span className="chat-status__branch-name cap-text">{facts.branch}</span>
            </span>
          )}
          {edits !== null && <EditSize added={edits.added} removed={edits.removed} />}
        </Tipped>
      )}
      {check}
      <span className="chat-status__session">
        <AccountTag account={facts.account} agent={facts.agent} folder={facts.folder} muted={quiet} out={out} />
        {facts.model !== null && (
          <Tipped
            inline
            className="chat-status__model"
            tip={[
              <span key="model" className="chat-status__tip-line">{`${t.session.chat.head.model}: ${modelTip(facts.model, facts.modelTitle)}`}</span>,
              facts.effort !== null && <span key="effort" className="chat-status__tip-line">{`${t.session.chat.head.effort}: ${facts.effort}`}</span>,
            ]}
          >
            <ModelName model={facts.model} title={facts.modelTitle} className="chat-status__model-name" />
            <EffortBars effort={facts.effort} spaced className="chat-status__model-effort" />
          </Tipped>
        )}
        <ContextRing facts={facts} scale={scale} />
      </span>
    </div>
  )
}

const RING_RADIUS = 7
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

/** The ring of the session's context; when it hands off is read while what shows it is open. */
function useRing(facts: StatusFacts, scale: ContextScale | null, open: boolean): { ring: RingFacts | null; handoff: HandoffAsk | null } {
  const { checkpoint } = useLive()
  const [handoff, setHandoff] = useState<HandoffAsk | null>(null)
  useEffect(() => {
    if (!open || facts.sessionId === '') return
    let alive = true
    checkpoint(facts.sessionId).then(
      (found) => alive && setHandoff(handoffAsk(found)),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [open, facts.sessionId])
  const ring = facts.context === null ? null : ringFacts(facts.context.tokens, facts.context.window, scale, handoff?.context ?? null)
  return { ring, handoff }
}

/** The ring itself, filled by the context's share; dashed and empty while the window or the context is unknown. */
function RingIcon({ ring }: { ring: RingFacts | null }) {
  const filled = ring?.percent == null ? 0 : (RING_LENGTH * ring.percent) / 100
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
      <circle className="context-ring__track" cx="9" cy="9" r={RING_RADIUS} />
      {filled > 0 && <circle className="context-ring__fill" cx="9" cy="9" r={RING_RADIUS} strokeDasharray={`${filled} ${RING_LENGTH}`} />}
    </svg>
  )
}

const ringLook = (ring: RingFacts | null) => `context-ring--${ring?.level ?? 'ok'}${ring?.percent == null ? ' context-ring--unknown' : ''}`

/** When the session hands off, in words; by the context alone only where the bar has its mark. */
function handoffText(ring: RingFacts, handoff: HandoffAsk | null): string | null {
  if (handoff === null) return null
  const { head } = t.session.chat
  if (handoff.spent !== null) return head.checkpointSpent(formatTokens(handoff.spent.limit), formatTokens(handoff.spent.now), formatTokens(handoff.context))
  return ring.mark === null ? null : head.checkpoint(formatTokens(handoff.context))
}

/** How full the context is: the figures, a bar with the checkpoint's mark and when the session hands off under it. */
function ContextFill({ ring, handoff }: { ring: RingFacts; handoff: HandoffAsk | null }) {
  const text = handoffText(ring, handoff)
  return (
    <>
      <span className="context-pop__figures">{ringFigures(ring)}</span>
      {ring.percent !== null && (
        <span className={`context-pop__bar context-ring--${ring.level}`}>
          <span className="context-pop__fill" style={{ width: `${ring.percent}%` }} />
          {ring.mark !== null && <span className="context-pop__mark" style={{ left: `${ring.mark}%` }} />}
        </span>
      )}
      {text !== null && <span className="context-pop__checkpoint">{text}</span>}
    </>
  )
}

/** The session's account with its limits as the service last read them: no read of its own (`/usage` is rationed). */
function AccountPart({ facts, className }: { facts: StatusFacts; className: string }) {
  const { state } = useLive()
  const { cards } = useMachineFilter()
  const view = state?.account
  const named = facts.folder !== undefined || facts.account === null ? undefined : accountOf(view, facts.account, facts.agent)
  const shown = state != null && facts.folder !== undefined ? placeAccount(state, cards, facts.folder)
    : view === undefined || named === undefined ? undefined : { view, entry: named }
  if (shown === undefined) return null
  return (
    <section className={className}>
      <SectionLabel>{t.session.chat.head.account}</SectionLabel>
      <AccountNow account={shown.view} entry={shown.entry} />
    </section>
  )
}

/** The model of the last answer and its effort, quiet text rather than a control. */
export function ModelPart({ facts }: { facts: StatusFacts }) {
  if (facts.model === null) return null
  return (
    <section className="usage-sheet__part">
      <SectionLabel>{t.session.chat.head.modelPart}</SectionLabel>
      <span className="usage-sheet__model" title={facts.effort === null ? undefined : `${t.session.chat.head.effort}: ${facts.effort}`}>
        <ModelName model={facts.model} title={facts.modelTitle} className="usage-sheet__model-name" />
        <EffortBars effort={facts.effort} spaced className="usage-sheet__model-effort" />
      </span>
    </section>
  )
}

/**
 * The phone chat's head button (BTN-1948): the ring of the session's context, and on a press a sheet from the bottom
 * with the context, the session's last check (BTN-1304), the account and its limits, and the model. It stands in for
 * the status line, which a phone has not. `check` draws the check's row, given how to close the sheet; absent — no check.
 */
export function ChatUsageButton({ facts, scale, check }: { facts: StatusFacts; scale: ContextScale | null; check?: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const { ring, handoff } = useRing(facts, scale, open)
  const head = t.session.chat.head
  return (
    <>
      <button
        type="button"
        className={`more-menu__quiet chat-usage ${ringLook(ring)}`}
        aria-label={ring === null ? head.usage : `${head.usage}: ${ringFigures(ring)}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <RingIcon ring={ring} />
      </button>
      {open && (
        <BottomSheet title={head.usage} className="usage-sheet" onClose={() => setOpen(false)}>
          {ring !== null && (
            <section className="usage-sheet__part">
              <SectionLabel>{t.session.context}</SectionLabel>
              <div className="usage-sheet__card">
                <ContextFill ring={ring} handoff={handoff} />
              </div>
            </section>
          )}
          {check !== undefined && (
            <section className="usage-sheet__part">
              <SectionLabel>{t.session.chat.checks.tab}</SectionLabel>
              {check(() => setOpen(false))}
            </section>
          )}
          <AccountPart facts={facts} className="usage-sheet__part" />
          <ModelPart facts={facts} />
        </BottomSheet>
      )}
    </>
  )
}

/** A ring filled by the context's share, its figures and the account's limits in a popover opened by a press. */
function ContextRing({ facts, scale }: { facts: StatusFacts; scale: ContextScale | null }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popId = useId()
  const { ring, handoff } = useRing(facts, scale, open)

  // A press outside closes it; Escape closes only it, not the chat window around it. A dialog over the chat — a task's
  // card, a sheet — takes its own press and Escape, and this stays as it was under it (BTN-2027).
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !fromLayerAbove(rootRef.current, event.target)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || fromLayerAbove(rootRef.current, event.target)) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      if (rootRef.current?.contains(document.activeElement)) buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  if (ring === null) return null
  return (
    <span ref={rootRef} className="context-ring">
      <button
        ref={buttonRef}
        type="button"
        className={`context-ring__button ${ringLook(ring)}`}
        aria-label={`${t.context.label}: ${ringFigures(ring)}`}
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        onClick={() => setOpen(!open)}
      >
        <RingIcon ring={ring} />
      </button>
      {open && (
        <div id={popId} className="context-pop" role="dialog" aria-label={t.session.chat.head.ring}>
          <section className="context-pop__part">
            <SectionLabel>{t.session.context}</SectionLabel>
            <ContextFill ring={ring} handoff={handoff} />
          </section>
          <AccountPart facts={facts} className="context-pop__part" />
        </div>
      )}
    </span>
  )
}

function AccountNow({ account, entry }: { account: AccountView; entry: AccountEntry }) {
  const now = useNow(30_000)
  return <AccountCard account={account} entry={entry} now={now} />
}

/** "147k of 285k (52%)", or the tokens alone. */
function ringFigures(ring: RingFacts): string {
  if (ring.window === null || ring.percent === null) {
    return formatTokens(ring.tokens)
  }
  return t.context.of(formatTokens(ring.tokens), formatTokens(ring.window), Math.round(ring.percent))
}
