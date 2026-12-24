import { useEffect, useRef } from 'react'
import type { OpenTab, PageState } from '../../../src/browser/live.js'
import { t } from '../i18n/index.js'
import { tabId, type ChatTab } from './chatTabs.js'
import { shownAddress, tabTitle } from './liveTabs.js'
import { useOpenTab, type TabViewProps } from './useChatPanel.js'

/** The `OpenTab.id` of the tabs that had their place in the strip: one closed there does not come back while the browser closes it. */
const seen = new Set<string>()

function chatTabOf({ name, label, url }: OpenTab): ChatTab {
  const address = shownAddress(url)
  return { kind: 'page', ref: name, title: tabTitle(name, { label, title: '', url }) ?? t.session.chat.live.untitled, ...(address !== '' && { url: address }) }
}

/**
 * Puts the tabs the session's pages open into the strip (BTN-2390): the panel goes to one the person's press opened, as a
 * browser does, and one a step of the agent opened leaves the view alone. What was open before the page was watched is only
 * added: a reload or a second window takes nobody away. Returns what adds the tabs the strip does not show; `null` — it shows all.
 */
export function useOpenedTabs(page: PageState | null, strip: TabViewProps['strip']): (() => void) | null {
  const open = useOpenTab()
  const known = useRef(false)
  useEffect(() => {
    const first = !known.current
    known.current = page !== null
    for (const tab of page?.tabs ?? []) {
      if (tab.opener === null || seen.has(tab.id)) continue
      seen.add(tab.id)
      if (tab.opener === 'person' && !first) open(chatTabOf(tab))
      else strip?.add(chatTabOf(tab))
    }
  }, [page])

  const missing = strip === undefined || page === null ? [] : page.tabs.map(chatTabOf).filter((tab) => !strip.has(tabId(tab)))
  return missing.length === 0 ? null : () => missing.forEach((tab) => strip?.add(tab))
}
