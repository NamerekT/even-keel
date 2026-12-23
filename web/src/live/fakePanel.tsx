import { useState } from 'react'
import { textNotice } from '../../../src/notice/notice.js'
import { TabFrame, type TabStatus } from '../pages/ChatSidePanel.js'
import { openTab, NO_TABS, writeTabs, type ChatTab, type ChatTabs } from '../pages/chatTabs.js'
import { tabViews, useOpenTab } from '../pages/useChatPanel.js'
import { fakeLiveTab, isLiveMode } from './fakeLiveTab.js'

/** The chat whose tabs are seeded: ABC-5's. */
const CHAT = 'ABC/ABC-5'
const MODE_KEY = 'even-keel.fake.panel'

const SHOP: ChatTab = { kind: 'page', ref: 'http://localhost:4761/cart', title: 'Магазин' }
const CART: ChatTab = { kind: 'page', ref: 'main', title: 'Корзина — Магазин', url: 'http://localhost:4761/cart' }
const FILE: ChatTab ={ kind: 'file', ref: 'src/chain/order.ts', title: 'order.ts' }
const LONG: ChatTab[] = [
  { kind: 'page', ref: 'http://localhost:4761/checkout', title: 'Оформление заказа: адрес доставки, способ оплаты и комментарий курьеру' },
  { kind: 'file', ref: 'docs/report.md', title: 'quarterly-report-with-a-very-long-file-name-2026-final.md' },
  { kind: 'file', ref: 'web/src/App.tsx', title: 'App.tsx' },
  { kind: 'page', ref: 'http://localhost:4761/lamp', title: 'Лампа' },
  { kind: 'file', ref: 'package.json', title: 'package.json' },
  { kind: 'page', ref: 'http://localhost:4761/shelf', title: 'Полка' },
]

const SOURCE = Array.from({ length: 80 }, (_, index) => `${String(index + 1).padStart(3)}  export const step${index + 1} = (order: Order) => order.after('ABC-${index + 1}')`).join('\n')

/**
 * `?panel=tabs|many|shut|loading|gone|error` (BTN-2219): a stand-in for each kind of tab and ABC-5's chat with some open;
 * `live`, `person` and the rest of `fakeLiveTab` (BTN-2221) — the real tab of the browser over a made-up page. The tabs are seeded once per mode, so what a person closes or opens then outlives a reload, as in the service.
 */
export function fillPanel(mode: string): void {
  const status: TabStatus =
    mode === 'loading' ? { is: 'loading' }
    : mode === 'gone' ? { is: 'gone' }
    : mode === 'error' ? { is: 'error', error: textNotice('The site did not answer. Start it and try again.'), onRetry: () => {} }
    : { is: 'ready' }

  function FakePage({ tab, onClose }: { tab: ChatTab; onClose: () => void }) {
    const open = useOpenTab()
    const [size, setSize] = useState('')
    return (
      <TabFrame
        status={status}
        onClose={onClose}
        onSize={({ width, height }) => setSize(`${width}×${height}`)}
        tools={
          <>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 13 }}>{tab.ref}</span>
            <span data-fake-size="" style={{ fontSize: 12, opacity: 0.7 }}>{size}</span>
          </>
        }
      >
        <div style={{ flex: 1, overflow: 'auto', padding: 24, background: '#f6f5f1', color: '#222' }}>
          <h1 style={{ margin: '0 0 16px' }}>{tab.title}</h1>
          <button type="button" className="fake-open" onClick={() => open(FILE)}>
            order.ts
          </button>
        </div>
      </TabFrame>
    )
  }

  function FakeFile({ onClose }: { tab: ChatTab; onClose: () => void }) {
    return (
      <TabFrame status={status} onClose={onClose} tools={<button type="button" className="button button--small">Скачать</button>}>
        <pre style={{ flex: 1, margin: 0, padding: 12, overflow: 'auto', fontSize: 13 }}>{SOURCE}</pre>
      </TabFrame>
    )
  }

  const live = isLiveMode(mode)
  if (live) fakeLiveTab(mode)
  else tabViews.page = FakePage
  tabViews.file = FakeFile
  if (localStorage.getItem(MODE_KEY) === mode) return
  localStorage.setItem(MODE_KEY, mode)
  const all = live ? [FILE, CART] : mode === 'many' ? [SHOP, ...LONG, FILE] : [FILE, SHOP]
  const tabs = all.reduce<ChatTabs>(openTab, NO_TABS)
  writeTabs(localStorage, CHAT, mode === 'shut' ? { ...tabs, open: false } : tabs)
}
