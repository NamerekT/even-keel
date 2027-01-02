import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { ChatCard, ChatChoice } from '../../../src/chats/model.js'
import { notice, noticeOf, type Notice } from '../../../src/notice/notice.js'
import { idleBeforePrompt } from '../../../src/sessions/boot.js'
import { CHAT_CUT_OFF_REPLY } from '../../../src/sessions/cutoff.js'
import type { SessionMail } from '../../../src/sessions/mail.js'
import { guardWords } from '../../../src/sessions/own-words.js'
import { plainNotes } from '../../../src/sessions/page-note.js'
import type { SessionView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { fromApp } from '../desktop/agentTabs.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { AgentIcon } from '../layout/accountParts.js'
import { useNarrow } from '../layout/useNarrow.js'
import { sameAccountOn } from '../machineLimits.js'
import { FoldPresence } from '../ui/Fold.js'
import { ContinuedIcon } from '../ui/icons.js'
import { MoreMenu, type MoreItem } from '../ui/MoreMenu.js'
import { AskPanel } from './AskPanel.js'
import type { AskAnswers } from '../../../src/sessions/ask.js'
import { askAnswers, decisionOf, NO_PICK, permissionAnswer, pickAnswer, type Pick } from './askPick.js'
import { ownerKey } from './ChatMini.js'
import { useConsentShown } from './consentPlace.js'
import { ConsentSpot } from './ConsentSpot.js'
import { PermissionBanner } from './PermissionBanner.js'
import { SecretBanner } from './SecretBanner.js'
import { SiteHintBanner } from './SiteHintBanner.js'
import { sentLine } from './ChatComposer.js'
import { encoded } from './fileCopy.js'
import { chatRenewal, renewalChoice, type ChatRenewal } from './chatRenewal.js'
import { ChatContinued } from './ChatContinued.js'
import { ChatMenu } from './ChatMenu.js'
import { chatTone, type ChatAction } from './projectChats.js'
import { ChatRenewDialog } from './ChatRenewDialog.js'
import { shownAsk } from './composerHold.js'
import { openTabNote, useTabOnView } from './openTabNote.js'
import { useChatAccounts } from './useChatAccounts.js'
import { moveDraft, useChatDraft } from './useChatDraft.js'
import { ComposerBanner } from './ComposerBanner.js'
import { ComposerBox, ReadOnlyComposer } from './ComposerBox.js'
import type { Selected } from './SelectionReply.js'
import type { RepliesHandle } from './useReplies.js'
import type { CommandTextHandle } from './CommandText.js'
import { useChatMenu } from './useChatMenu.js'
import { TranscriptWindow } from './TranscriptWindow.js'
import type { WindowFoot } from './transcriptProps.js'

const NO_MAIL: SessionMail = { listens: false, steers: false, mail: [] }

interface Props {
  chat: ChatCard
  /** The project's last choice of a new chat, offered first when the chat goes on in a new session. */
  choice: ChatChoice | null
  onClose: () => void
  /** A phone's back gesture on the window (BTN-2117); absent — `onClose`. */
  onBack?: () => void
  /** "Continue in a new session" of an archived chat: the window of a new session. */
  onContinue: () => void
  /** A message went out: the list reads the chats again. */
  onChanged: () => void
  /** Opens another chat in place of this one: the one it goes on from, or the one it went on in (BTN-1232). */
  onOpen: (chat: ChatCard) => void
  /** An action of the head's ⋯ menu, the card's own list (BTN-1775); the panel closes the window. */
  onAct: (chat: ChatCard, action: ChatAction) => void
}

/**
 * A project chat's window (BTN-1231): the transcript window with a field of its own that sends to the chat, no commands
 * menu. A chat with no message yet has no session: the window shows an empty feed until the first one goes out. An
 * archived chat is only read. A message to a chat whose cache went cold or whose account is at a limit asks first whether
 * to go on in a new session (BTN-1232).
 */
export function ProjectChatWindow({ chat, choice, onClose, onBack = onClose, onContinue, onChanged, onOpen, onAct }: Props) {
  const { state, query } = useLive()
  const { send } = useCommand()
  const [renameFailure, setRenameFailure] = useState<Notice | null>(null)
  const archived = chat.archivedAt !== null
  const rename = async (name: string) => {
    setRenameFailure(null)
    try {
      const card = await query<ChatCard>('chats/rename', { id: chat.id, name })
      onChanged()
      return card.title
    } catch (error) {
      setRenameFailure(noticeOf(error))
      throw error
    }
  }
  const project = state?.config.projects[chat.project]
  const branch = state?.branchDrift[chat.project]
  const session = chat.sessionId === null ? undefined : state?.sessions.find((each) => each.sessionId === chat.sessionId)
  // The page's counts of folders are the hub's own machine's: a chat elsewhere works in another checkout.
  const onOwnMachine = chat.machine === undefined || state?.ownMachine === undefined || chat.machine === state.ownMachine
  // Opening the chat reads its answer; one that comes while it is open is read too.
  useEffect(() => {
    if (!archived && chat.unread) void send('chats/read', { id: chat.id })
  }, [chat.id, chat.unread, archived])
  return (
    <TranscriptWindow
      oneTalk
      panelKey={`chat:${chat.id}`}
      chatProject={chat.project}
      packages={chat.packages}
      readOnly={archived}
      machine={chat.machine}
      sessionId={chat.sessionId}
      account={chat.account}
      live={!archived && chat.sessionId !== null}
      task={{ key: t.chats.window.key, title: chat.title, ...(onOwnMachine ? { checkout: chat.project } : {}) }}
      known={{ agent: chat.agent, model: chat.model, ...(chat.modelTitle === undefined ? {} : { modelTitle: chat.modelTitle }), effort: chat.effort, branch: project?.git ? (branch === undefined ? project.branch : branch.current) : null }}
      blank={chat.sessionId === null ? t.chats.window.blank : undefined}
      initialPrompt={(chat.state === 'starting' || chat.state === 'working') && chat.last?.from === 'user' ?
        { kind: 'prompt', at: chat.last.at, text: guardWords(chat.last.text) } : undefined}
      rename={rename}
      accountQuiet={chatTone(chat.state) === 'idle'}
      onOtherAccount={() => onAct(chat, 'continue')}
      headMenu={<ChatMenu chat={chat} className="transcript__more" onAct={onAct} remote={archived ? null : (session?.remoteUrl ?? null)} />}
      lead={renameFailure !== null && <p className="notice notice--error">{say(renameFailure)}</p>}
      feedTop={chat.previous !== null && <ChatContinued previous={chat.previous} onOpen={onOpen} />}
      mail={archived || chat.sessionId === null ? undefined : (state?.mailbox[chat.sessionId] ?? NO_MAIL)}
      session={archived ? undefined : session}
      launching={chat.state === 'new' || chat.state === 'starting' || chat.state === 'working' || (session !== undefined && idleBeforePrompt(session, new Date()))}
      onClose={onClose}
      onBack={onBack}
      foot={(parts) =>
        archived ? (
          <div className="chat">
            <ReadOnlyComposer reason={t.chats.window.archived}>
              <span className="chat__continue-actions">
                <ContinuedIn id={chat.id} onOpen={onOpen} />
                <button type="button" className="button button--primary" onClick={onContinue}>
                  {t.chats.window.continue}
                </button>
              </span>
            </ReadOnlyComposer>
            {parts.status}
          </div>
        ) : (
          <ChatField chat={chat} choice={choice} session={session} parts={parts} onChanged={onChanged} onRenewed={onOpen} />
        )
      }
    />
  )
}

/** A title on the "Continued in" button is cut past this many characters; the whole one is its tip. */
const CONTINUED_TITLE = 24

/**
 * "Continued in …" beside an archived chat's "Continue in a new session" (BTN-2071): the chats that went on from it, read
 * once. One opens at a press; several are a list. Narrow, or with no room, the button is the icon and their count.
 */
function ContinuedIn({ id, onOpen }: { id: string; onOpen: (chat: ChatCard) => void }) {
  const { query } = useLive()
  const narrow = useNarrow()
  const [next, setNext] = useState<ChatCard[]>([])
  useEffect(() => {
    let alive = true
    query<ChatCard[]>('chats/continuations', { id }).then(
      (found) => alive && setNext(found),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [id])
  if (next.length === 0) return null
  const titleOf = (chat: ChatCard) => chat.title ?? t.chats.untitled
  const count = <span className="count-badge">{next.length}</span>
  if (next.length === 1) {
    const only = next[0]!
    const title = titleOf(only)
    const cut = title.length > CONTINUED_TITLE ? `${title.slice(0, CONTINUED_TITLE - 1).trimEnd()}…` : title
    return (
      <button type="button" className="button chat__continued-in" title={t.chats.window.continuedTip(title)} aria-label={t.chats.window.continuedTip(title)} onClick={() => onOpen(only)}>
        <ContinuedIcon />
        {narrow ? count : t.chats.window.continuedOne(cut)}
      </button>
    )
  }
  const face = (
    <>
      <ContinuedIcon />
      {!narrow && t.chats.window.continuedIn}
      {count}
    </>
  )
  const items: MoreItem[] = next.map((chat) => ({ label: titleOf(chat), icon: <AgentIcon agent={chat.agent} />, pick: () => onOpen(chat) }))
  return <MoreMenu items={items} label={t.chats.window.continuedMany(next.length)} face={face} className="chat__continued-in" />
}

interface FieldProps {
  chat: ChatCard
  choice: ChatChoice | null
  session: SessionView | undefined
  parts: WindowFoot
  onChanged: () => void
  onRenewed: (chat: ChatCard) => void
}

/** The field of a project chat: the open question's options or a free message, with files; shut while the chat starts, or works in a session that takes nothing mid-turn. */
function ChatField({ chat, choice, session, parts, onChanged, onRenewed }: FieldProps) {
  const command = useRef<CommandTextHandle>(null)
  const replies = useRef<RepliesHandle>(null)
  const menu = useChatMenu(chat.project, null, chat.agent, chat.id)
  const { state, query, deliver } = useLive()
  const mail = chat.sessionId === null ? undefined : state?.mailbox[chat.sessionId]
  const secret = state?.secretRequests?.find((card) => card.chat === chat.id)
  const owner = ownerKey({ project: chat.project, task: null, chat: chat.id })
  const consent = useConsentShown(owner)
  const tabOnView = useTabOnView()
  const { text, message, blocks, files, outgoing, setText, setFiles, keepBlock, dropBlock, attach, refuse, sending, failure, dismissFailure, landing, send } = useChatDraft({ project: chat.project, task: chat.id }, chat.sessionId ?? chat.id, mail)
  const [renewal, setRenewal] = useState<ChatRenewal | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const ask = shownAsk(session?.ask ?? null, pending === null ? parts.answered : new Set([...parts.answered, pending]))
  const [asked, setAsked] = useState(session?.ask?.id ?? null)
  const [picks, setPicks] = useState<Pick[]>(() => session?.ask?.questions.map(() => NO_PICK) ?? [])
  if ((session?.ask?.id ?? null) !== asked) {
    setAsked(session?.ask?.id ?? null)
    setPicks(session?.ask?.questions.map(() => NO_PICK) ?? [])
  }
  // The server takes no message while the chat's session starts (BTN-1230). Mid-turn it takes one from a session that
  // steers or whose inbox or hooks listen, as the task chat does, and the turn goes on (BTN-1345).
  const starting = chat.state === 'starting' || (parts.awaitingFirstPrompt && chat.state !== 'error' && chat.state !== 'cold')
  const midTurn = chat.state === 'working' && mail?.listens === true
  const locked = chat.state === 'working' && !midTurn ? t.session.chat.working : starting ? t.chats.window.starting : null
  const sendTip = midTurn ? (mail.steers ? t.session.chat.steers : t.session.chat.mailbox) : undefined
  const mailing = midTurn && !mail.steers
  // The question's card stands in for the field until it is answered or skipped; the draft waits unsent (BTN-1949).
  const [skipped, setSkipped] = useState<string | null>(null)
  const asking = ask !== null && ask.permission === undefined && skipped !== ask.id
  useImperativeHandle(parts.handle, () => ({
    attach,
    refuse,
    ...(asking ? {} : {
      quote: (block: string) => command.current?.quote(block),
      reply: (selected: Selected) => replies.current?.open(selected),
    }),
  }))
  const left = ask === null ? 0 : ask.questions.filter((question, index) => pickAnswer(question, picks[index] ?? NO_PICK) === '').length
  const ready = (!asking && (message.trim() !== '' || files.length > 0)) || (ask !== null && left < ask.questions.length)
  const off = locked !== null || sending || !ready
  const submit = async (given?: AskAnswers) => {
    const answers = given ?? (ask === null ? {} : askAnswers(ask, picks))
    const note = openTabNote(owner, tabOnView(files))
    const echo = parts.onSent(asking ? sentLine(ask.id, answers, '', []) : sentLine(ask?.id ?? null, answers, note.line(message), outgoing), asking ? [] : outgoing, midTurn, decisionOf(ask, answers))
    if (ask !== null) setPending(ask.id)
    const ok = await send(async (message, sendId) => deliver('chats/send', { id: chat.id, text: message.text, answers, files: await Promise.all(message.files.map(encoded)), sendId, ...fromApp() }), mailing, asking, note.line)
    if (ok) {
      note.told()
      echo.taken()
      if (!asking) command.current?.sent()
      onChanged()
    } else {
      echo.retract(landing())
      setPending(null)
    }
  }

  // A turn a restart broke off (EKR-192) goes on in the same session, never through the renewal window: a new session
  // would not know what the turn left done. The draft stays in the field.
  const [cutOffClosed, setCutOffClosed] = useState<string | null>(null)
  const cutOff = (session === undefined ? chat.cutOff === true : session.cutOff === true) && cutOffClosed !== chat.sessionId
  const cutOffShown = cutOff && locked === null
  // The chat's own choice may have the browser on where the project has not.
  const siteHint = parts.siteHint !== null && chat.packages?.[parts.siteHint.name] === true ? null : parts.siteHint
  // A first message the session never got goes again in place of the reply, which the server decides (EKR-200).
  const goOn = async () => {
    const shown = chat.unsent === true && chat.last?.from === 'user' ? guardWords(chat.last.text) : CHAT_CUT_OFF_REPLY
    const { retract } = parts.onSent(sentLine(null, {}, shown, []), [], false)
    const ok = await send((_message, sendId) => deliver('chats/send', { id: chat.id, text: CHAT_CUT_OFF_REPLY, answers: {}, files: [], sendId, goOn: true, ...fromApp() }), false, true)
    if (ok) {
      setCutOffClosed(chat.sessionId)
      onChanged()
    } else retract(landing())
  }

  const renew = async (picked: ChatChoice) => {
    const answers = ask === null ? {} : askAnswers(ask, picks)
    const note = openTabNote(owner, tabOnView(files), true)
    const ok = await send(async (message) => {
      const next = await query<ChatCard>('chats/renew', { id: chat.id, text: message.text, answers, files: await Promise.all(message.files.map(encoded)), ...picked, ...fromApp() })
      note.told(ownerKey({ project: chat.project, task: null, chat: next.id }))
      onChanged()
      onRenewed(next)
    }, false, asking, note.line)
    // A refusal before the old chat was archived leaves the window as it is; so does a read that fails.
    if (!ok) return followFailed().catch(() => {})
    if (!asking) command.current?.sent()
    setRenewal(null)
  }

  // A new session that failed to launch has left this chat in the archive: the message goes on, in the field of the chat
  // that replaced it (BTN-2830). One that is starting or has a session got the message already.
  const followFailed = async () => {
    const old = await query<ChatCard | null>('chats/chat', { id: chat.id })
    if (old?.successor == null) return
    const next = await query<ChatCard | null>('chats/chat', { id: old.successor })
    if (next?.state !== 'new') return
    await moveDraft({ project: chat.project, task: chat.id }, { project: chat.project, task: next.id }, true)
    onChanged()
    onRenewed(next)
  }

  // The chat's machine's accounts tell its limit and the account offered first; the window may move the session (BTN-1711).
  const accounts = useChatAccounts(chat, renewal !== null)
  // The window stands beside the field's form, not in it: a form holds no other form.
  return (
    <>
      {renewal !== null && accounts !== undefined && (
        <ChatRenewDialog
          chat={chat}
          accounts={accounts}
          renewal={renewal}
          busy={sending}
          failure={failure}
          message={asking ? '' : message.trim() !== '' ? plainNotes(message).trim() : files.map((file) => file.name).join(', ')}
          choice={renewalChoice(chat, renewal, choice, accounts, sameAccountOn(state, chat.machine))}
          onClose={() => setRenewal(null)}
          onReply={() => {
            setRenewal(null)
            void submit()
          }}
          onRenew={renew}
        />
      )}
      <form
        className="chat"
        onSubmit={(event) => {
          event.preventDefault()
          if (off) return
          const found = chatRenewal(chat, session, accounts?.find((each) => each.key === chat.account), new Date())
          if (found === null) void submit()
          else setRenewal(found)
        }}
      >
      <FoldPresence className="chat__ask">
        {ask !== null && ask.permission !== undefined && (
          // The call waits mid-turn: the answer starts no new session, so the renewal window is not asked first.
          <PermissionBanner ask={ask} disabled={locked !== null || sending} onDecide={(label) => void submit(permissionAnswer(ask, label))} />
        )}
        {asking && (
          <AskPanel
            ask={ask}
            picks={picks}
            disabled={locked !== null || sending}
            ready={ready}
            onPick={(index, pick) => setPicks((now) => now.map((each, at) => (at === index ? pick : each)))}
            onSkip={() => setSkipped(ask.id)}
          />
        )}
      </FoldPresence>
      <FoldPresence className="chat__ask">{secret !== undefined && <SecretBanner key={secret.id} card={secret} />}</FoldPresence>
      <ConsentSpot owner={owner} shown={consent} />
      <FoldPresence className="chat__banner">
        {failure && (
          <ComposerBanner tone="error" onClose={dismissFailure}>
            {say(failure)}
          </ComposerBanner>
        )}
      </FoldPresence>
      <FoldPresence className="chat__banner">
        {cutOffShown && (
          <ComposerBanner
            tone="warn"
            tip={say(notice('session.cutOff', {}))}
            actions={
              <button type="button" className="button button--small" disabled={sending} onClick={() => void goOn()}>
                {t.session.cutOffContinue}
              </button>
            }
            closeTip={t.session.cutOffClose}
            onClose={() => setCutOffClosed(chat.sessionId)}
          >
            {t.session.cutOffTitle}
          </ComposerBanner>
        )}
      </FoldPresence>
      <SiteHintBanner hint={siteHint} waits={ask !== null || secret !== undefined || consent !== null || failure !== undefined || cutOffShown} />
      {!asking && (
        <ComposerBox
          project={chat.project}
          command={command}
          menu={menu}
          text={text}
          files={files}
          sending={false}
          rows={ask?.permission === undefined ? 2 : 1}
          onText={setText}
          onFiles={setFiles}
          onAttach={(more) => void attach(more)}
          sendOff={off}
          busy={sending}
          reason={locked ?? (sending ? t.session.chat.sending : null)}
          sendTip={sendTip}
          replies={{ blocks, onKeep: keepBlock, onDrop: dropBlock, handle: replies }}
          packages={{ chat, session, onChanged }}
        />
      )}
      {parts.status}
      </form>
    </>
  )
}
