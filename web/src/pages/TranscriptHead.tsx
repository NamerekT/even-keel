/** The head of the chat window: the task or the chat it shows, and its controls. */
import type { ReactNode, Ref } from 'react'
import type { ContextScale, EvenKeelState } from '../../../src/state.js'
import { folderAccount } from '../accountName.js'
import { t } from '../i18n/index.js'
import { PullButton } from '../ui/PullChip.js'
import { CloseIcon, OpenOutIcon } from '../ui/icons.js'
import { ChatKey, ChatTitle } from './ChatHead.js'
import { FoldChat } from './ChatMini.js'
import { PanelToggle } from './ChatSidePanel.js'
import { ChatUsageButton, type StatusFacts } from './ChatStatus.js'
import { TaskToggle, WindowTitle } from './TranscriptParts.js'
import type { TranscriptWindowProps } from './transcriptProps.js'
import type { useChatSide } from './useChatSide.js'

interface Head extends Pick<TranscriptWindowProps, 'account' | 'chat' | 'task' | 'rename' | 'headMenu'> {
  sessionId: string
  narrow: boolean
  canCheck: boolean
  beside: ReturnType<typeof useChatSide>
  /** The title the window opened with, for a chat whose first message is not in the transcript yet. */
  openingTitle: string | null | undefined
  awaitingFirstPrompt: boolean
  facts: StatusFacts
  state: EvenKeelState | null
  scale: ContextScale | null
  check: ((close: () => void) => ReactNode) | undefined
  closeRef: Ref<HTMLButtonElement>
  onShut: () => void
}

export function TranscriptHead({ sessionId, narrow, canCheck, beside: { side, cardTask, panel, toggleTask }, openingTitle, awaitingFirstPrompt, account, chat, task, rename, headMenu, facts, state, scale, check, closeRef, onShut }: Head) {
  const remoteUrl = chat?.session.remoteUrl
  const title = (awaitingFirstPrompt ? openingTitle : task?.title) ?? null
  return (
    <header className="panel__head">
      {(cardTask !== null || (canCheck && !narrow)) && <TaskToggle open={panel} narrow={narrow} checks={cardTask === null} onToggle={toggleTask} />}
      <h2 className="panel__task">
        {cardTask !== null ? (
          <button type="button" className="panel__key chat__task-key" aria-expanded={narrow ? undefined : panel} onClick={toggleTask}>
            {cardTask}
          </button>
        ) : rename !== undefined ? (
          <ChatKey label={task?.key ?? ''} sessionId={sessionId} />
        ) : (
          <span className="panel__key">{task?.key ?? chat?.task ?? sessionId.slice(0, 8)}</span>
        )}
        {rename !== undefined ? (
          <ChatTitle title={title} rename={rename} />
        ) : (
          <WindowTitle sessionId={sessionId} title={title ?? (chat === undefined ? t.session.transcriptTitle : t.session.chat.title)} />
        )}
      </h2>
      {chat?.review !== undefined && <PullButton review={chat.review} compact />}
      {remoteUrl != null && (
        <a
          className="panel__remote"
          href={remoteUrl}
          target="_blank"
          rel="noreferrer"
          title={`${t.session.openRemote}${account === null ? '' : t.session.onlyIn(facts.folder === undefined ? account : folderAccount(state, facts.folder).name)}`}
          aria-label={t.session.openRemote}
        >
          <OpenOutIcon />
        </a>
      )}
      {narrow && <ChatUsageButton facts={facts} scale={scale} {...(check === undefined ? {} : { check })} />}
      {headMenu}
      <PanelToggle panel={side} narrow={narrow} />
      {side.full ? (
        <FoldChat panel={side} />
      ) : (
        <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closeTranscript} onClick={onShut}>
          <CloseIcon />
        </button>
      )}
    </header>
  )
}
