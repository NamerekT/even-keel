import { useCallback, useRef } from 'react'
import { fileTab, tabOfFile, type ChatFile } from './feedFiles.js'
import type { ChatPanelState } from './useChatPanel.js'

/**
 * Opens a file of the chat in its side panel (BTN-2217), or goes to the tab that shows it already. The tab is there at
 * once; an HTML goes on from it to the session's own browser (`FileTab`). `at` — the place among the tabs it was dropped at.
 */
export function useOpenFile(panel: Pick<ChatPanelState, 'tabs' | 'open'>): (file: ChatFile, at?: number) => void {
  const now = useRef(panel)
  now.current = panel
  return useCallback((file, at) => {
    const { tabs, open } = now.current
    open(tabOfFile(tabs, file) ?? fileTab(file), ...(at === undefined ? [] : [at]))
  }, [])
}
