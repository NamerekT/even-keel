/** The bottom of the chat window: the window's own foot, the shut field of a transcript, or the task chat's composer. */
import type { ReactNode, RefObject } from 'react'
import { say, t } from '../i18n/index.js'
import { ChatComposer, type ComposerHandle } from './ChatComposer.js'
import { ShutComposer } from './ComposerBox.js'
import type { Echo } from './composerHold.js'
import { NoticeFixButton } from './FixButtons.js'
import type { SiteHint } from './siteHint.js'
import { FootLine } from './TranscriptParts.js'
import type { TranscriptWindowProps, WindowFoot } from './transcriptProps.js'
import type { DraftOwner } from './useChatDraft.js'
import type { useHandover } from './useHandover.js'

interface Foot extends Pick<TranscriptWindowProps, 'foot' | 'chat' | 'task' | 'live'> {
  sessionId: string
  /** No session yet: the next message is its first. */
  unstarted: boolean
  mail: TranscriptWindowProps['mail']
  status: ReactNode
  awaitingFirstPrompt: boolean
  handle: RefObject<ComposerHandle | null>
  answered: ReadonlySet<string>
  siteHint: SiteHint | null
  stopFailure: ReactNode
  turnLine: ReactNode
  limited: boolean
  handing: ReturnType<typeof useHandover>
  onSent: (line: Parameters<WindowFoot['onSent']>[0], files: File[], midTurn: boolean, decision?: Parameters<WindowFoot['onSent']>[3], first?: boolean) => Echo
}

export function TranscriptFoot({ foot, chat, task, live, sessionId, unstarted, mail, status, awaitingFirstPrompt, handle, answered, siteHint, stopFailure, turnLine, limited, handing, onSent }: Foot) {
  const owner: DraftOwner | null = task?.project === undefined ? null : { project: task.project, task: task.key }
  if (foot !== undefined) {
    return (
      <div className="transcript__foot">
        <FootLine>{stopFailure}</FootLine>
        <FootLine>{turnLine}</FootLine>
        {foot({
          status,
          awaitingFirstPrompt,
          handle,
          answered,
          siteHint,
          onSent: (line, files, midTurn, decision) => onSent(line, files, midTurn, decision, unstarted),
        })}
      </div>
    )
  }
  if (chat === undefined) {
    return (
      <div className="transcript__foot">
        {owner === null ? (
          status
        ) : (
          <ShutComposer
            owner={owner}
            mail={mail}
            sessionId={sessionId}
            reason={
              task?.parent === true
                ? t.session.chat.parent
                : task?.closed === true
                  ? t.session.chat.closed
                  : live
                    ? t.session.chat.elsewhere
                    : limited
                      ? t.session.chat.limit
                      : t.session.chat.finished
            }
            status={status}
          />
        )}
      </div>
    )
  }
  return (
    <div className="transcript__foot">
      <FootLine>
        {handing.error !== null && (
          <p role="alert" className="notice notice--error">
            {say(handing.error)} <NoticeFixButton project={chat.project} notice={handing.error} />
          </p>
        )}
      </FootLine>
      <FootLine>{stopFailure}</FootLine>
      <FootLine>{turnLine}</FootLine>
      <ChatComposer
        project={chat.project}
        task={chat.task}
        owner={owner ?? { project: chat.project, task: chat.task }}
        closed={task?.closed === true}
        session={chat.session}
        aside={chat.aside}
        held={chat.held}
        limited={limited}
        renews={chat.renews}
        accepts={chat.accepts === true}
        mail={chat.mail}
        answered={answered}
        siteHint={siteHint}
        handle={handle}
        status={status}
        handing={handing.shown !== null}
        onRenew={handing.press}
        restore={handing.restore}
        onSent={onSent}
      />
    </div>
  )
}
