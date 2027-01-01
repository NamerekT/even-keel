/** The task's panel at the left of the chat's feed, and a phone's screen of the checks over the chat. */
import type { ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { ChatTaskPanel } from './ChatTaskPanel.js'
import type { WindowTask } from './transcriptProps.js'
import type { useChatSide } from './useChatSide.js'
import type { useSessionChecks } from './useSessionChecks.js'

interface Panels {
  beside: ReturnType<typeof useChatSide>
  checks: ReturnType<typeof useSessionChecks>
  list: ReactNode
  narrow: boolean
  canCheck: boolean
  task: WindowTask | undefined
  beat: string
  onCard: (task: string) => void
}

export function TranscriptPanels({ beside: { project, cardTask, taskPanel, panel, panelShown }, checks, list, narrow, canCheck, task, beat, onCard }: Panels) {
  return (
    <>
      {panelShown && (
        <ChatTaskPanel
          project={project ?? ''}
          task={cardTask}
          tab={checks.tab}
          onTab={checks.chooseTab}
          checks={list}
          failed={checks.failed}
          beat={beat}
          onCard={onCard}
          slide={taskPanel.moved}
          leaving={!panel}
          yields={taskPanel.yields}
          onLeft={taskPanel.left}
        />
      )}
      {narrow && checks.screen && canCheck && (
        <ChatTaskPanel
          project={project ?? ''}
          task={null}
          tab="checks"
          onTab={checks.chooseTab}
          checks={list}
          failed={checks.failed}
          screen={{
            title: (
              <>
                {task?.key !== undefined && <span className="panel__key">{task.key}</span>}
                <span>{t.session.chat.checks.tab}</span>
              </>
            ),
            onBack: () => checks.setScreen(false),
          }}
          beat=""
          onCard={onCard}
          slide={false}
          leaving={false}
          onLeft={() => {}}
        />
      )}
    </>
  )
}
