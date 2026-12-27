import type { SessionMail } from '../../../src/sessions/mail.js'
import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { say, t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { useNarrow } from '../layout/useNarrow.js'
import { FoldPresence } from '../ui/Fold.js'
import { ComposerBanner } from './ComposerBanner.js'
import { SendIcon, SlashIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { ChatAttach } from './ChatAttach.js'
import type { PackagesOwner } from './ChatPackageList.js'
import { AttachButton, FileStrip } from './ComposerFiles.js'
import { useChatDraft, type DraftOwner } from './useChatDraft.js'
import { takenFiles } from './chatFiles.js'
import { sendsReply } from './chatKeys.js'
import { CommandText, type CommandTextHandle } from './CommandText.js'
import { DictateButton } from './DictateButton.js'
import { DictationBanner, type DictationTrouble } from './DictationBanner.js'
import { MiniChat } from './miniChat.js'
import { ReplyEditor } from './ReplyEditor.js'
import { ReplyList } from './ReplyList.js'
import { evenKeelMenu, type ChatMenu } from './useChatMenu.js'
import { useFieldGlide } from './useFieldGlide.js'
import { useReplies, type Replies } from './useReplies.js'

interface BoxProps {
  /** The chat's project, for its names in dictation. */
  project?: string
  command: RefObject<CommandTextHandle | null>
  text: string
  files: File[]
  sending: boolean
  rows: number
  onText: (text: string) => void
  onFiles: (change: (now: File[]) => File[]) => void
  /** Files picked or pasted: the draft's `attach`, which reads them into memory at once (BTN-1841). */
  onAttach: (files: File[]) => void
  sendOff: boolean
  busy?: boolean
  reason?: string | null
  sendTip?: string
  /** The `/` menu (`useChatMenu`); `null` — no slash button and no menu; absent — Even Keel's commands alone. */
  menu?: ChatMenu | null
  /** The reply blocks over the field (BTN-2218); absent — none. */
  replies?: Replies
  /** The project chat whose packages stand under the "+" (BTN-2320); absent — the "+" is for files alone. */
  packages?: PackagesOwner
}

/** The field of a chat with its reply blocks, files, attach and command buttons and the send button: the same in an open and a shut chat. */
export function ComposerBox({ project, command, text, files, sending, rows, onText, onFiles, onAttach, sendOff, busy, reason, sendTip, menu: given, replies: gathered, packages }: BoxProps) {
  const coarsePointer = useCoarsePointer()
  // A phone has no `/` button (BTN-1947): its row is "+", the field, the microphone and send; a typed `/` opens the menu.
  const narrow = useNarrow()
  // A narrow chat gives the text a tier of its own, over the buttons: a phone's, and the small window over the side panel.
  const mini = useContext(MiniChat)
  const tiers = narrow || mini
  const menu = given === undefined ? evenKeelMenu() : given
  const tip = reason ?? sendTip
  // The whole reason takes two lines of a narrow field; there it stays in the send button's tip (BTN-2240).
  const hint = tiers && reason === t.session.chat.working ? t.session.chat.workingShort : reason
  // A command goes only at the start of the message, so the button is there for an empty field only.
  const gone = text !== ''
  // A draft that was there at the first paint shows without the slide.
  const placed = useRef(false)
  useEffect(() => {
    placed.current = true
  }, [])
  // The draft the chat opened with does not rise on a phone either (BTN-2128): the row is in two tiers from the first frame.
  const opened = useRef(text)
  const asOpened = text !== '' && text === opened.current
  const attach = (more: File[]) => {
    if (!sending) onAttach(more)
  }
  const row = useRef<HTMLDivElement>(null)
  const glide = useFieldGlide(row, text)
  // A chat moving between the two shapes glides from the old height to the new: the rise from one line is not for this.
  useLayoutEffect(() => {
    for (const rise of row.current?.getAnimations?.({ subtree: true }) ?? []) {
      if ((rise as CSSAnimation).animationName?.startsWith('composer-rise')) rise.finish()
    }
    glide()
  }, [tiers])
  const box = useRef<HTMLDivElement>(null)
  const replies = useReplies(gathered, box, command, attach)
  const [trouble, setTrouble] = useState<DictationTrouble | null>(null)
  return (
    <>
    <DictationBanner trouble={trouble} project={project} />
    <div
      ref={box}
      className="chat__box"
      onMouseDown={(event) => {
        // Keep a tap on a composer control on target while a mobile draft would fold on blur.
        if (event.target instanceof Element && event.target.closest('button, label') && event.currentTarget.querySelector('.chat__text:focus')) {
          event.preventDefault()
        }
      }}
    >
      <FoldPresence className="chat__replies" appear={false}>
        {replies.blocks.length > 0 && <ReplyList replies={replies} sending={sending} />}
      </FoldPresence>
      {files.length > 0 && (
        <FileStrip files={files} sending={sending} onRemove={(index) => onFiles((now) => now.filter((_, at) => at !== index))} />
      )}
      <div ref={row} className={`chat__row${tiers ? ' chat__row--tiers' : ''}${asOpened ? ' chat__row--as-opened' : ''}`}>
        {packages === undefined ? <AttachButton sending={sending} onAttach={attach} /> : <ChatAttach owner={packages} sending={sending} onAttach={attach} />}
        {/* The slot narrows to nothing once the field holds text (BTN-2122): the field takes its place, the shut button is no Tab stop. */}
        {menu !== null && !narrow && (
          <span className={`chat__slash-slot${gone ? ' chat__slash-slot--gone' : ''}${placed.current ? '' : ' chat__slash-slot--still'}`}>
            <Tipped key={gone ? 'gone' : 'here'} inline align="start" tip={t.session.chat.slash} off={gone}>
              <button
                type="button"
                className="chat__icon chat__slash"
                aria-label={t.session.chat.slash}
                disabled={sending}
                tabIndex={gone ? -1 : undefined}
                onClick={() => command.current?.startCommand()}
              >
                <SlashIcon />
              </button>
            </Tipped>
          </span>
        )}
        <CommandText
          handle={command}
          menu={menu}
          rows={rows}
          value={text}
          disabled={sending}
          placeholder={hint ?? t.session.chat.placeholder}
          onChange={onText}
          onPaste={(event) => {
            // Text goes into the field as usual; a picture or files copied in Explorer go into the list.
            const pasted = takenFiles(event.clipboardData.items, new Date())
            if (pasted.length > 0) attach(pasted)
          }}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if (!sendsReply(event.nativeEvent, coarsePointer)) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }}
        />
        <DictateButton project={project} text={text} onText={onText} sending={sending} yields={replies.writing !== null} onTrouble={setTrouble} />
        <Tipped inline tip={tip ?? ''} off={!tip} acts={!sendOff}>
          <button
            type="submit"
            className="chat__icon chat__send"
            disabled={sendOff && !tip}
            aria-disabled={sendOff && tip ? true : undefined}
            aria-busy={busy || undefined}
            aria-label={t.session.chat.send}
          >
            <SendIcon />
          </button>
        </Tipped>
      </div>
    </div>
    {replies.writing !== null && <ReplyEditor key={replies.writing.block.id} project={project} replies={replies} reason={sendOff ? (reason ?? null) : null} />}
    </>
  )
}

/**
 * The field's frame with no field, for a chat that is only read: why, muted, where the text goes and its one way on
 * where the send button stands (BTN-1679). On a phone the action goes under the reason, the whole width.
 */
export function ReadOnlyComposer({ reason, children }: { reason: string; children: ReactNode }) {
  return (
    <div className="chat__box chat__box--readonly">
      <div className="chat__row chat__row--readonly">
        <p className="chat__readonly">{reason}</p>
        {children}
      </div>
    </div>
  )
}

interface ShutProps {
  mail?: SessionMail
  owner: DraftOwner
  sessionId: string
  /** Why nothing can be sent from here. */
  reason: string
  /** The session's status line, under the field. */
  status?: ReactNode
}

/**
 * The composer of a transcript window that answers nothing — a session that is not the task's current one, or the
 * task is closed: the field keeps the task's draft and takes more, and shows why sending is unavailable.
 */
export function ShutComposer({ owner, sessionId, mail, reason, status }: ShutProps) {
  const command = useRef<CommandTextHandle>(null)
  const { text, files, blocks, setText, setFiles, keepBlock, dropBlock, attach, failure, dismissFailure } = useChatDraft(owner, sessionId, mail)
  return (
    <form className="chat" onSubmit={(event) => event.preventDefault()}>
      <FoldPresence className="chat__banner">
        {failure !== undefined && (
          <ComposerBanner tone="error" onClose={dismissFailure}>
            {say(failure)}
          </ComposerBanner>
        )}
      </FoldPresence>
      <ComposerBox
        project={owner.project}
        command={command}
        text={text}
        files={files}
        sending={false}
        rows={2}
        onText={setText}
        onFiles={setFiles}
        onAttach={(more) => void attach(more)}
        sendOff
        reason={reason}
        replies={{ blocks, onKeep: keepBlock, onDrop: dropBlock }}
      />
      {status}
    </form>
  )
}
