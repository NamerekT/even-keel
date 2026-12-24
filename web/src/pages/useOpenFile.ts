import { useCallback, useRef } from 'react'
import { noticeOf } from '../../../src/notice/notice.js'
import type { ChatTab } from './chatTabs.js'
import { fileKind, fileTab, tabOfFile, type ChatFile } from './feedFiles.js'
import { keepRefusal, tabWays, type TabHostState } from './liveTabs.js'
import type { ChatPanelState } from './useChatPanel.js'

/**
 * Opens a file of the chat in its side panel (BTN-2217), or goes to the tab that shows it already. HTML opens in the
 * session's own browser; without one, or when the file lies where that browser may not read, in the page's own isolated
 * frame (`FileTab`). `at` — the place among the tabs it was dropped at.
 */
export function useOpenFile(panel: Pick<ChatPanelState, 'chat' | 'tabs' | 'open'>, host: TabHostState | null): (file: ChatFile, at?: number) => Promise<void> {
  const now = useRef({ panel, host })
  now.current = { panel, host }
  return useCallback(async (file, at) => {
    const { panel, host } = now.current
    const open = (tab: ChatTab) => now.current.panel.open(tab, ...(at === undefined ? [] : [at]))
    const there = tabOfFile(panel.tabs, file)
    if (there !== undefined) return open(there)
    let tab = fileTab(file)
    if (fileKind(file.name) === 'html' && host !== null && host.session !== '') {
      const page = await tabWays.open(host.session, { file: file.path }).catch((error) => {
        keepRefusal(host.session, file.ref, noticeOf(error))
        return null
      })
      if (page !== null) tab = { kind: 'page', ref: page, title: file.name, file: { ref: file.ref, path: file.path } }
    }
    // The window may show another chat by now, whose panel it is not for.
    if (now.current.panel.chat === panel.chat) open(tab)
  }, [])
}
