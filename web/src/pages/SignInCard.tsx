import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { COPILOT } from '../../../src/copilot/name.js'
import type { SignInCard as Card } from '../../../src/sessions/signins.js'
import { agentLabel, folderAccount } from '../accountName.js'
import { say, t } from '../i18n/index.js'
import { ReplaceKeyDialog } from '../layout/ReplaceKeyDialog.js'
import { useSignInWay } from '../layout/SignInWay.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { severalMachines } from '../machineView.js'
import { BangIcon, CheckIcon, ClockIcon, RefreshIcon } from '../ui/icons.js'
import type { FeedEntry } from './toolGroups.js'
import './signInCard.css'

const TONES = { out: 'error', waiting: 'working', continued: 'done', restarted: 'warn', failed: 'error' } as const
const ICONS: Record<Card['phase'], () => ReactNode> = { out: BangIcon, waiting: ClockIcon, continued: CheckIcon, restarted: RefreshIcon, failed: BangIcon }

interface Props {
  card: Card
  /**
   * "Another account…": a project chat's continue in a new session, a task chat's accounts page through `go`. The card
   * alone needs the router, so a chat without a card renders outside one.
   */
  onOther: (go: (to: string) => void) => void
  /** The tip of "Another account…", which says where it goes. */
  otherTip: string
}

/**
 * The chat's sign-in card on the feed's refusal of a sign-in (BTN-2024): "Sign in" starts a sign-in into the session's
 * folder on its machine — its window is the accounts page's, opened by the state — and the session goes on by itself once
 * the folder reads signed in. A folder on a long token or a key takes a new one in place of it instead (BTN-2600).
 */
export function SignInCard({ card, onOther, otherTip }: Props) {
  const { state } = useLive()
  const { send, failure } = useCommand()
  const navigate = useNavigate()
  const text = t.session.signIn
  const agent = agentLabel(card.agent)
  const account = folderAccount(state, card).name
  const machine = severalMachines(state) ? (state?.machineNames?.[card.machine ?? state.ownMachine ?? ''] ?? null) : null
  const Icon = ICONS[card.phase]
  const [replacing, setReplacing] = useState(false)
  const word = card.way === 'token' ? 'longToken' : card.agent === COPILOT ? 'token' : 'key'
  const secret = card.way === 'token' || card.way === 'key' ? text.secret[word] : null
  const [title, line] =
    card.phase === 'out' ?
      secret !== null ? [secret.title(agent), secret.text]
      : [text.outTitle(agent), card.way === 'outside' ? text.outsideText(agent) : text.outText(agent)]
    : card.phase === 'waiting' ?
      secret !== null ? [secret.waitingTitle, text.secretWaitingText(account, machine)]
      : [text.waitingTitle(agent), text.waitingText(account, machine)]
    : card.phase === 'continued' ? [text.continuedTitle, text.continuedText]
    : card.phase === 'restarted' ? [text.restartedTitle, text.restartedText]
    : [text.failedTitle, text.failedText]
  // A folder on a token or a key gets no browser sign-in: the press arms the wait, then asks the new one.
  const start = async (method?: string) => {
    if ((await send('session/signin', { sessionId: card.sessionId, ...(method !== undefined && { method }) })) && secret !== null) setReplacing(true)
  }
  const { signIn, asking } = useSignInWay()
  // The folder's own way, as its accounts panel tells it: the chain reads it itself unless there is none to read.
  const told = card.machine === undefined
    ? state?.account?.accounts.find((each) => each.key === card.account)?.signInMethod
    : state?.machineSignIns?.find((each) => each.machine === card.machine)?.accounts.find((each) => each.key === card.account)?.signInMethod
  const press = () => {
    if (card.way !== undefined) void start()
    else signIn(card.agent, told, (method) => void start(method))
  }
  const fix = card.way !== 'outside' && card.signingIn !== true && (
    <button type="button" className="button button--primary" onClick={press}>
      {secret !== null ? t.account.replaceKey[word] : text.signIn}
    </button>
  )
  const other = (
    <button type="button" className="button" title={otherTip} onClick={() => onOther((to) => void navigate(to))}>
      {text.other}
    </button>
  )
  return (
    <>
    <section className={`sign-in-card sign-in-card--${TONES[card.phase]}`} aria-live="polite">
      <span className="sign-in-card__icon" aria-hidden="true">
        <Icon />
      </span>
      <div className="sign-in-card__body">
        <h3 className="sign-in-card__title">{title}</h3>
        <p className="sign-in-card__text">{line}</p>
        {(card.phase === 'out' || card.phase === 'failed') && (
          <span className="sign-in-card__plaques">
            <span className="tag sign-in-card__plaque">
              <span className="sign-in-card__caption">{text.account}</span>
              {account}
            </span>
            {machine !== null && (
              <span className="tag sign-in-card__plaque">
                <span className="sign-in-card__caption">{text.machine}</span>
                {machine}
              </span>
            )}
          </span>
        )}
        {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
        {card.phase === 'out' && (
          <span className="sign-in-card__actions">
            {other}
            {fix}
          </span>
        )}
        {card.phase === 'waiting' && (
          <span className="sign-in-card__actions">
            <button type="button" className="button" onClick={() => void send('session/signin/cancel', { sessionId: card.sessionId })}>
              {text.stop}
            </button>
            {fix}
          </span>
        )}
        {card.phase === 'failed' && <span className="sign-in-card__actions">{other}</span>}
      </div>
    </section>
    {asking}
    {replacing && (
      <ReplaceKeyDialog account={card.account} word={word} {...(card.machine !== undefined && { machine: card.machine })}
        title={machine === null ? account : text.folderOn(account, machine)} onClose={() => setReplacing(false)} />
    )}
    </>
  )
}

export interface SignInEntry {
  card: Card
  /** The feed's entry of the refusal the card stands on; -1 — none, the card stands at the feed's end. */
  at: number
  onOther: (go: (to: string) => void) => void
  otherTip: string
}

/**
 * The chat's sign-in card and its place in the feed. The same card keeps its object through the state's events, so the
 * feed's lines are not drawn again for it. A card whose refusal the feed does not hold stands at its end only while it
 * still asks for the sign-in.
 */
export function useSignInEntry(sessionId: string, entries: FeedEntry[] | null, onOtherAccount: (() => void) | undefined, leave: () => void): SignInEntry | undefined {
  const { state } = useLive()
  const found = state?.signIns?.find((each) => each.sessionId === sessionId)
  const key = found === undefined ? '' : JSON.stringify(found)
  const card = useMemo(() => found, [key])
  const latest = useRef({ onOtherAccount, leave })
  latest.current = { onOtherAccount, leave }
  const onOther = useCallback((go: (to: string) => void) => {
    const { onOtherAccount: own, leave: close } = latest.current
    if (own !== undefined) return own()
    close()
    go('/accounts')
  }, [])
  const ownDialog = onOtherAccount !== undefined
  return useMemo(() => {
    if (card === undefined || entries == null) return undefined
    const at = entries.findLastIndex((entry) => entry.kind === 'line' && entry.line.kind === 'error' && entry.line.at === card.at)
    if (at === -1 && card.phase !== 'out' && card.phase !== 'waiting') return undefined
    return { card, at, onOther, otherTip: ownDialog ? t.session.signIn.otherTip.chat : t.session.signIn.otherTip.task }
  }, [card, entries, onOther, ownDialog])
}
