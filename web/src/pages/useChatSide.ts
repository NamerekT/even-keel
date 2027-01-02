/** What stands beside the chat: the side panel with its tabs, and the task's panel with its card and checks. */
import { useMemo, useState, type RefObject } from 'react'
import { isOwnName } from '../../../src/chain/fix.js'
import type { RunningCommand } from '../../../src/sessions/feed.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { EvenKeelState } from '../../../src/state.js'
import { appChat, useOpenChat } from '../desktop/agentTabs.js'
import type { ComposerHandle } from './ChatComposer.js'
import { focusMedia, mediaTab } from './chatMedia.js'
import { ChatPlaces } from './chatPlaces.js'
import { useTaskPanelOpen } from './ChatTaskPanel.js'
import type { ChatFilesState } from './feedFiles.js'
import { useHostedTabs } from './liveTabs.js'
import { useSiteHint } from './siteHint.js'
import type { PanelStartState } from './startFiles.js'
import type { TranscriptWindowProps } from './transcriptProps.js'
import { useChatPanel } from './useChatPanel.js'
import { useOpenFile } from './useOpenFile.js'
import type { useFeedMedia } from './useFeedMedia.js'
import { useSentTabs } from './useSentTabs.js'
import type { useSessionChecks } from './useSessionChecks.js'

type Given = Pick<TranscriptWindowProps, 'chat' | 'task' | 'onCard' | 'panelKey' | 'chatProject' | 'packages' | 'machine'>

interface Beside extends Given {
  sessionId: string
  narrow: boolean
  /** The window writes to its session. */
  canCheck: boolean
  /** The person writes here, so they open tabs of their own too (BTN-2382). */
  starts: boolean
  state: EvenKeelState | null
  lines: FeedLine[] | null | undefined
  all: FeedLine[] | null
  commands: RunningCommand[] | undefined
  media: ReturnType<typeof useFeedMedia>['media']
  files: ReturnType<typeof useFeedMedia>['files']
  closeViewer: () => void
  checks: ReturnType<typeof useSessionChecks>
  composer: RefObject<ComposerHandle | null>
  dialog: RefObject<HTMLDialogElement | null>
}

export function useChatSide({ sessionId, narrow, canCheck, starts, state, lines, all, commands, media, files, closeViewer, checks, composer, dialog, chat, task, onCard, panelKey, chatProject, packages, machine }: Beside) {
  const project = chat?.project ?? task?.project
  const side = useChatPanel(panelKey ?? (project === undefined ? `session:${sessionId}` : `${project}/${chat?.task ?? task?.key}`), narrow, starts)
  useSentTabs(side, { session: sessionId, lines: all, media, files })
  const panelStart = useMemo<PanelStartState>(
    () => ({ lines: all ?? [], media, files, attach: async (more) => (await composer.current?.attach(more)) ?? { added: [], unread: [] }, refuse: (failure) => composer.current?.refuse(failure), ...(packages !== undefined && { packages }) }),
    [all, media, files, packages],
  )
  const viewBeside = (index: number) => {
    const tab = mediaTab([media.items[index]!])
    if (tab === null) return
    side.open(tab)
    closeViewer()
    focusMedia(dialog.current)
  }
  const [places] = useState(() => new ChatPlaces())
  places.uncover = () => narrow && side.show(false)
  places.onView = () => (side.shown ? side.active : null)
  const tabHost = useHostedTabs(state, { session: sessionId, chat: side.chat, project: project ?? chatProject, task: chat?.task, machine, takes: canCheck })
  useOpenChat(tabHost === null || side.folded ? null : appChat(tabHost))
  const siteHint = useSiteHint(canCheck ? (project ?? chatProject) : undefined, side.chat, lines, side.folded, commands)
  const openFile = useOpenFile(side)
  const chatFiles = useMemo<ChatFilesState>(() => ({ ...files, open: openFile }), [files, openFile])
  // The task panel at the left of the feed; a fix of main has no card, so its panel holds only the checks. On a phone
  // the button opens the full card over the chat, which shows again when it closes, and the chip opens the checks.
  const paneled = side.shown && !narrow
  const taskPanel = useTaskPanelOpen(paneled)
  const cardTask = chat !== undefined && onCard !== undefined && task !== undefined && !isOwnName(task.key) ? task.key : null
  const hasPanel = cardTask !== null || canCheck
  const panel = hasPanel && taskPanel.open && !narrow
  const panelShown = panel || (hasPanel && taskPanel.leaving && !narrow)
  const toggleTask = () => {
    if (!hasPanel || side.folded) return
    if (narrow && cardTask !== null) onCard?.(cardTask)
    else if (narrow) checks.setScreen(!checks.screen)
    else taskPanel.choose(!taskPanel.open)
  }
  const openChecks = () => {
    if (narrow) return checks.setScreen(true)
    // A chat with no card has only the checks: opening them there is no choice of a tab.
    if (cardTask !== null) checks.chooseTab('checks')
    if (!taskPanel.open) taskPanel.choose(true)
  }
  return { project, side, panelStart, viewBeside, places, tabHost, siteHint, chatFiles, paneled, taskPanel, cardTask, hasPanel, panel, panelShown, toggleTask, openChecks }
}
