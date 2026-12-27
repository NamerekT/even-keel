import type { PageCall } from '../../../src/sessions/page-call.js'
import { t } from '../i18n/index.js'
import { SidePanelIcon, WebPageIcon } from '../ui/icons.js'
import { askHere, tabTitle, useTabHost } from './liveTabs.js'
import { openedTabs, type Call } from './toolGroups.js'
import { useOpenTab } from './useChatPanel.js'
import './pageCards.css'

/** What a call did in the browser, in words: "Opened localhost:4761/cart", "On the page: pressed, typed 2×". */
export function PageCallText({ page: { does, url, steps = [] } }: { page: PageCall }) {
  const words = t.session.chat.live.steps
  if (does === 'act') return <span className="tools__text">{words.act(verbsOf(steps))}</span>
  return (
    <span className="tools__text">
      {words[does]}
      {(does === 'open' || does === 'grid') && url !== undefined && <> <span className="tools__subject">{shortAddress(url)}</span></>}
    </span>
  )
}

function verbsOf(steps: readonly string[]): string {
  const verbs = t.session.chat.live.steps.verbs
  const counts = new Map<string, number>()
  for (const step of steps) if (Object.hasOwn(verbs, step)) counts.set(step, (counts.get(step) ?? 0) + 1)
  return [...counts].map(([step, count]) => `${verbs[step as keyof typeof verbs]}${count === 1 ? '' : ` ${count}×`}`).join(', ')
}

const shortAddress = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

/** The pages these calls opened: a press shows the tab beside the chat, whether the calls are folded or not. */
export function PageCards({ calls }: { calls: readonly Call[] }) {
  const host = useTabHost()
  const open = useOpenTab()
  const tabs = host === null || host.session === '' ? [] : openedTabs(calls)
  if (tabs.length === 0) return null
  return (
    <div className="page-cards">
      {tabs.map(({ tab, url, file }) => {
        const title = tabTitle(tab, { label: null, title: '', url: url ?? '' }) ?? tab
        const address = url === undefined ? null : shortAddress(url)
        return (
          <button
            key={tab}
            type="button"
            className="page-card"
            onClick={() => {
              askHere(host!.session, tab)
              open({ kind: 'page', ref: tab, title, ...(url !== undefined && { url }), ...(file !== undefined && { pageFile: file }) })
            }}
          >
            <WebPageIcon />
            <span className="page-card__name">{address ?? title}</span>
            <span className="page-card__open">
              {t.session.chat.live.steps.card}
              <SidePanelIcon />
            </span>
          </button>
        )
      })}
    </div>
  )
}
