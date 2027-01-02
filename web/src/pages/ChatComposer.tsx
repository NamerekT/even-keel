import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { notice, type Notice } from '../../../src/notice/notice.js'
import { CUT_OFF_REPLY } from '../../../src/sessions/cutoff.js'
import type { SessionMail } from '../../../src/sessions/mail.js'
import { ownWords } from '../../../src/sessions/own-words.js'
import { plainNotes } from '../../../src/sessions/page-note.js'
import { reachedByRemote } from '../../../src/sessions/remote.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { SessionView } from '../../../src/state.js'
import { inTurn, type ChainBlock } from '../state.js'
import { say, t } from '../i18n/index.js'
import { fromApp } from '../desktop/agentTabs.js'
import { useCommand, useHold } from '../live/useCommand.js'
import { useLive } from '../live/context.js'
import { FoldPresence } from '../ui/Fold.js'
import { Tipped } from '../ui/Tipped.js'
import { AskPanel } from './AskPanel.js'
import type { Ask, AskAnswers } from '../../../src/sessions/ask.js'
import { askAnswers, carriedPicks, decisionOf, NO_PICK, permissionAnswer, pickAnswer, questionsKey, type Decision, type Pick } from './askPick.js'
import { ownerKey } from './ChatMini.js'
import { useConsentShown } from './consentPlace.js'
import { ConsentSpot } from './ConsentSpot.js'
import { PermissionBanner } from './PermissionBanner.js'
import { SecretBanner } from './SecretBanner.js'
import { SiteHintBanner } from './SiteHintBanner.js'
import type { SiteHint } from './siteHint.js'
import { holdKey, sendAhead, shownAsk, type Echo } from './composerHold.js'
import { lockReason } from './composerLock.js'
import { useAcceptClosed } from './acceptClosed.js'
import { ComposerBanner } from './ComposerBanner.js'
import { ComposerBox } from './ComposerBox.js'
import { useChatDraft, type Attached, type DraftOwner } from './useChatDraft.js'
import { encoded } from './fileCopy.js'
import { ColdReplyDialog } from './ColdReplyDialog.js'
import { coldReply } from './coldReply.js'
import type { CommandTextHandle } from './CommandText.js'
import { openTabNote, useTabOnView } from './openTabNote.js'
import type { Selected } from './SelectionReply.js'
import type { RepliesHandle } from './useReplies.js'
import { useChatMenu } from './useChatMenu.js'

/** How long the composer stays shut after a reply went out, unless the session moves on sooner. */
const SENT_HOLD_MS = 90_000

/** What the chat window hands the composer: files dropped anywhere on it. */
export interface ComposerHandle {
  attach: (files: File[]) => Promise<Attached>
  /** A dropped file that did not come is said over the field. */
  refuse: (failure: Notice) => void
  /** "Accept as answer" from the menu of the last message: sent as from the banner, its refusal shown over the field. */
  accept?: () => void
  /** A Markdown quote of text selected in the feed goes into the field (BTN-2028); absent while the field is not shown. */
  quote?: (block: string) => void
  /** Opens the window of a reply to text selected in the feed, which becomes a block over the field (BTN-2218); absent with `quote`. */
  reply?: (selected: Selected) => void
}

interface Props {
  project: string
  task: string
  /** The task whose draft the field keeps, the same through a handoff and after the task closes. */
  owner: DraftOwner
  /** The task is closed: the field keeps what was typed, nothing is sent. */
  closed: boolean
  session: SessionView
  aside: boolean
  /** The chain runs another task: the answer is kept for this one's turn (BTN-2187); `answer` — what is kept already. */
  held?: ChainBlock['held']
  /** Even Keel stopped the session on a spent allowance and goes on with it by itself (EKR-246). */
  limited: boolean
  /** The chain runs the task, so a reply may go to a new session instead (BTN-757); `false` — a session left after its chain stopped. */
  renews: boolean
  /** "Accept as answer" is offered (BTN-885): the session's last message may close the task. */
  accepts: boolean
  /** The session's mailbox; `listens` — it takes a message mid-turn, `steers` — straight in, not by the mailbox. */
  mail: SessionMail | undefined
  /** Questions the feed holds answers to: their panel is never offered again. */
  answered: ReadonlySet<string>
  /** A site of this session to offer the browser for (BTN-2225). */
  siteHint: SiteHint | null
  /** Echo the send before the request starts. */
  onSent: (line: FeedLine, files: File[], midTurn: boolean, decision?: Decision) => Echo
  /** A new session is taking the message over (BTN-1281): the field is shut until it is up. */
  handing: boolean
  /** "New session with this message" is pressed; called before the server answers, it gives what takes the press back. */
  onRenew: (message: string) => () => void
  /** The message of a handover that failed, put back into an empty field once per `key`. */
  restore: { key: string; text: string } | null
  handle?: Ref<ComposerHandle>
  /** The session's status line, under the field. */
  status?: ReactNode
}

/**
 * The bottom of the chat window: the options of the open question or a free reply, with files. The open question's
 * card hides the field until it is answered or skipped, and the draft outlives it unsent. A reply is sent while the
 * session waits, or mid-turn straight in when it steers and into its mailbox when its hooks listen.
 */
export function ChatComposer({ project, task, owner, closed, session, aside, held, limited, renews, accepts, mail, answered, siteHint, onSent, handing, onRenew, restore, handle, status }: Props) {
  const command = useRef<CommandTextHandle>(null)
  const replies = useRef<RepliesHandle>(null)
  const menu = useChatMenu(project, task, session.agent)
  const accept = useCommand()
  const { deliver: post, state } = useLive()
  const secret = state?.secretRequests?.find((card) => card.project === project && card.task === task)
  const chat = ownerKey({ project, task, chat: null })
  const consent = useConsentShown(chat)
  const tabOnView = useTabOnView()
  const draft = useChatDraft(owner, session.sessionId, mail)
  const { text, message, files, outgoing, setText, setFiles } = draft
  const sending = draft.sending || accept.sending
  // A refusal of "Accept as answer" lives in this composer only: its ✕ hides that one, a new press may bring another.
  const [hiddenFailure, setHiddenFailure] = useState<Notice | null>(null)
  const acceptFailure = accept.failure === hiddenFailure ? null : accept.failure
  const failure = draft.failure ?? acceptFailure
  const acceptNow = () => {
    if (!sending) void accept.send('chain/accept', { project, task, sessionId: session.sessionId })
  }
  const [acceptClosed, closeAccept] = useAcceptClosed(session)
  const [unsavedClosed, setUnsavedClosed] = useState<string | null>(null)
  const [cutOffClosed, setCutOffClosed] = useState<string | null>(null)
  // The question being answered leaves at once; a refusal brings it back with its picks, which follow the session's
  // question rather than the shown one.
  const [pending, setPending] = useState<string | null>(null)
  // A reply that would resume a session whose cache went cold first asks how to send it (BTN-757).
  const [cold, setCold] = useState<{ since: string; tokens: number } | null>(null)
  // A handoff keeps the window and this composer with its draft; what belonged to the old session goes.
  const [shownSession, setShownSession] = useState(session.sessionId)
  if (shownSession !== session.sessionId) {
    setShownSession(session.sessionId)
    setPending(null)
    setCold(null)
  }
  const kept = held?.answer ?? null
  const [keptClosed, setKeptClosed] = useState<string | null>(null)
  // The session still asks the question a kept answer is for; what is written next is added to that answer.
  const ask = kept !== null ? null : shownAsk(session.ask, pending === null ? answered : new Set([...answered, pending]))
  // The last question the session had: a moment without one (a restart) keeps the picks, an answered one passes none on.
  const [asked, setAsked] = useState<Ask | null>(session.ask)
  const [picks, setPicks] = useState<Pick[]>(() => session.ask?.questions.map(() => NO_PICK) ?? [])
  if (session.ask !== null && session.ask.id !== asked?.id) {
    setAsked(session.ask)
    setPicks(carriedPicks(asked !== null && !answered.has(asked.id) ? asked : null, picks, session.ask))
  }
  const restored = useRef<string | null>(null)
  useEffect(() => {
    if (restore !== null && restore.key !== restored.current) {
      restored.current = restore.key
      if (message.trim() === '') setText(ownWords(restore.text))
    }
  }, [restore, message, setText])
  const attach = async (more: File[]): Promise<Attached> => (accept.sending ? { added: [], unread: [] } : draft.attach(more))
  const sent = useHold(holdKey(session), SENT_HOLD_MS)
  // A closed task takes nothing more: what a message asks would land in the worktree of a merged task (BTN-558).
  const midTurn = !closed && inTurn(session) && mail?.listens === true
  const steering = midTurn && mail.steers
  const mailing = midTurn && !steering
  const keeps = held !== undefined && !midTurn
  const locked = handing ? t.session.chat.handingHint : closed ? t.session.chat.closed : midTurn ? (aside ? t.session.chat.aside(reachedByRemote(session)) : null) : lockReason(session, aside, limited, renews)
  const disabled = locked !== null || sending || sent.on
  // The question's card stands in for the field until it is answered or skipped; the draft waits unsent (BTN-1949).
  const [skipped, setSkipped] = useState<string | null>(null)
  const asking = ask !== null && ask.permission === undefined && skipped !== ask.id
  useImperativeHandle(handle, () => ({ attach, refuse: draft.refuse, accept: acceptNow, ...(asking ? {} : {
    quote: (block: string) => command.current?.quote(block),
    reply: (selected: Selected) => replies.current?.open(selected),
  }) }))
  const left = ask === null ? 0 : ask.questions.filter((question, index) => pickAnswer(question, picks[index] ?? NO_PICK) === '').length
  // A question may be skipped: any answer, words or file is a reply.
  const ready = (!asking && (message.trim() !== '' || files.length > 0)) || (ask !== null && left < ask.questions.length)
  const sendOff = disabled || !ready
  const reason = locked ?? (sending ? t.session.chat.sending : sent.on ? t.session.chat.sent : null)
  const sendTip = mailing ? t.session.chat.mailbox : steering ? t.session.chat.steers : keeps ? t.session.chat.held : session.lamp === 'error' ? t.session.chat.error : undefined

  /** `fixed` — words sent instead of the draft, which stays in the field: "Continue" of a turn that broke off. */
  const submit = async (renew = false, given?: AskAnswers, fixed?: string) => {
    const answers = given ?? (ask === null ? {} : askAnswers(ask, picks))
    const keep = asking || fixed !== undefined
    const note = openTabNote(`${chat} ${session.sessionId}`, tabOnView(files), renew)
    // The reply's card stands in the feed before the server answers, so the question's panel and card never come back
    // in between; on `renew` the window shows the handover with the message instead (BTN-1281), and a kept answer stands
    // over the field, not in the feed: the session has not got it (BTN-2187).
    const show = () => {
      if (ask !== null) setPending(ask.id)
      const words = fixed ?? (asking ? '' : note.line(message))
      const echo: Echo = renew
        ? { retract: onRenew(words.trim()), taken: () => {} }
        : keeps
        ? { retract: () => {}, taken: () => {} }
        : onSent(sentLine(ask?.id ?? null, answers, words, keep ? [] : outgoing), keep ? [] : outgoing, midTurn, decisionOf(ask, answers))
      return {
        ...echo,
        retract: (landing?: () => void) => {
          setPending(null)
          echo.retract(landing)
        },
      }
    }
    const ok = await sendAhead(show, () => draft.send(async (message) => post('session/answer', {
      project, task, sessionId: session.sessionId, ask: (kept === null ? ask : session.ask)?.id ?? null, answers, renew,
      text: fixed ?? message.text, files: fixed === undefined ? await Promise.all(message.files.map(encoded)) : [], ...fromApp(),
    }), mailing, keep, note.line), draft.landing)
    if (!ok) return
    note.told()
    setPicks((now) => now.map(() => NO_PICK))
    if (!keep) command.current?.sent()
    if (!midTurn && !renew && !keeps) sent.begin()
  }

  const keptShown = kept !== null && !closed && keptClosed !== kept.at
  const unsavedShown = ask?.unsaved === true && unsavedClosed !== ask.id
  const acceptShown = accepts && !sent.on && !acceptClosed
  const cutOffShown = session.cutOff === true && kept === null && !closed && !handing && !sent.on && cutOffClosed !== session.sessionId
  const above = ask !== null || secret !== undefined || consent !== null || failure !== null || keptShown || unsavedShown || acceptShown || cutOffShown

  return (
    <form
      className="chat"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready || disabled) return
        // A kept answer resumes nothing now, and the cache at the task's turn is anyone's guess.
        const found = midTurn || keeps ? null : coldReply(session, new Date())
        if (found === null) void submit()
        else setCold(found)
      }}
    >
      {cold !== null && (
        <ColdReplyDialog
          agent={session.agent}
          cold={cold}
          renews={renews}
          onClose={() => setCold(null)}
          onReply={() => {
            setCold(null)
            void submit()
          }}
          onRenew={() => {
            setCold(null)
            void submit(true)
          }}
        />
      )}
      <FoldPresence className="chat__ask">
        {asking && (
          <AskPanel
            key={questionsKey(ask)}
            ask={ask}
            picks={picks}
            disabled={disabled}
            ready={ready}
            onPick={(index, pick) => setPicks((now) => now.map((each, at) => (at === index ? pick : each)))}
            onSkip={() => setSkipped(ask.id)}
          />
        )}
        {ask?.permission !== undefined && (
          // The call waits mid-turn: the answer resumes nothing, so a cold cache asks nothing first.
          <PermissionBanner ask={ask} disabled={disabled} onDecide={(label) => void submit(false, permissionAnswer(ask, label))} />
        )}
      </FoldPresence>
      <FoldPresence className="chat__ask">{secret !== undefined && <SecretBanner key={secret.id} card={secret} />}</FoldPresence>
      <ConsentSpot owner={chat} shown={consent} />
      <FoldPresence className="chat__banner">
        {failure !== null && (
          <ComposerBanner
            tone="error"
            actions={
              draft.failure === undefined && (
                <button type="button" className="button button--small" disabled={sending} onClick={acceptNow}>
                  {t.session.chat.banner.retry}
                </button>
              )
            }
            onClose={() => (draft.failure !== undefined ? draft.dismissFailure() : setHiddenFailure(accept.failure))}
          >
            {say(failure)}
          </ComposerBanner>
        )}
      </FoldPresence>
      <FoldPresence className="chat__banner">
        {keptShown && (
          <ComposerBanner tip={<span className="chat__kept">{t.session.chat.keptTip(plainNotes(kept.text))}</span>} onClose={() => setKeptClosed(kept.at)}>
            {t.session.chat.kept}
          </ComposerBanner>
        )}
      </FoldPresence>
      <FoldPresence className="chat__banner">
        {unsavedShown && (
          <ComposerBanner tone="warn" tip={t.session.chat.unsaved(reachedByRemote(session))} onClose={() => setUnsavedClosed(ask.id)}>
            {t.session.chat.unsavedTitle}
          </ComposerBanner>
        )}
      </FoldPresence>
      <FoldPresence className="chat__banner chat__banner--accept">
        {acceptShown && (
          <ComposerBanner
            actions={
              <Tipped inline tip={`${t.session.acceptWhy} ${t.session.acceptTitle}`}>
                <button type="button" className="button button--small" disabled={sending} onClick={acceptNow}>
                  {t.session.accept}
                </button>
              </Tipped>
            }
            closeTip={t.session.acceptClose}
            onClose={closeAccept}
          >
            {t.session.acceptAsk}
          </ComposerBanner>
        )}
      </FoldPresence>
      <FoldPresence className="chat__banner">
        {cutOffShown && (
          <ComposerBanner
            tone="warn"
            tip={say(notice('session.cutOff', {}))}
            actions={
              <button type="button" className="button button--small" disabled={sending} onClick={() => void submit(false, undefined, CUT_OFF_REPLY)}>
                {t.session.cutOffContinue}
              </button>
            }
            closeTip={t.session.cutOffClose}
            onClose={() => setCutOffClosed(session.sessionId)}
          >
            {t.session.cutOffTitle}
          </ComposerBanner>
        )}
      </FoldPresence>
      <SiteHintBanner hint={closed ? null : siteHint} waits={above} />
      {!asking && (
        <ComposerBox
          project={project}
          command={command}
          menu={menu}
          text={text}
          files={files}
          sending={accept.sending}
          rows={ask?.permission === undefined ? 2 : 1}
          onText={setText}
          onFiles={setFiles}
          onAttach={(more) => void attach(more)}
          sendOff={sendOff}
          busy={sending}
          reason={reason}
          sendTip={sendTip}
          replies={{ blocks: draft.blocks, onKeep: draft.keepBlock, onDrop: draft.dropBlock, handle: replies }}
        />
      )}
      {status}
    </form>
  )
}

/** The reply as the transcript will show it, put into the feed before the session reads it. */
export function sentLine(ask: string | null, answers: Record<string, string>, text: string, files: File[]): FeedLine {
  const given = Object.fromEntries(Object.entries(answers).filter(([, answer]) => answer.trim() !== ''))
  return {
    at: new Date().toISOString(),
    kind: ask === null ? 'prompt' : 'answer',
    text: text.trim(),
    ...(ask === null ? {} : { answers: { ask, answers: given } }),
    ...(files.length === 0 ? {} : { files: files.map((file) => file.name) }),
  }
}
