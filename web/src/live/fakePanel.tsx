import { useState } from 'react'
import { textNotice } from '../../../src/notice/notice.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
// The chat's window, loaded later, would register the real kinds over the stand-ins.
import '../pages/panelKinds.js'
import { fileRef } from '../pages/feedFiles.js'
import { FileTab } from '../pages/FileTab.js'
import { TabFrame, type TabStatus } from '../pages/ChatSidePanel.js'
import { t } from '../i18n/index.js'
import { imageFrom } from '../pages/chatMedia.js'
import { openTab, NO_TABS, writeTabs, type ChatTab, type ChatTabs, type TabMedia } from '../pages/chatTabs.js'
import { tabViews, useOpenTab } from '../pages/useChatPanel.js'
import { withEnglishContent } from './fakeEnglish.js'
import { fakeLiveTab, isHtmlMode, isLiveMode } from './fakeLiveTab.js'
import { session } from './fakeSessions.js'

/** The chat whose tabs are seeded: ABC-5's. */
const CHAT = 'ABC/ABC-5'
const MODE_KEY = 'even-keel.fake.panel'

const SHOP: ChatTab = { kind: 'page', ref: 'http://localhost:4761/cart', title: 'Магазин' }
const CART: ChatTab = { kind: 'page', ref: 'main', title: 'Корзина — Магазин', url: 'http://localhost:4761/cart' }
/** A tab of a file of `fakeShare`, by its place there. */
const shared = (index: number, title: string): ChatTab => ({ kind: 'file', ref: fileRef({ session: 'fake', tool: 'toolu_fake_share', index, name: title }), title })
const FILE = shared(7, 'order.ts')
const REPORT = shared(6, 'report.html')
const REPORT_TAB: ChatTab = { ...REPORT, file: { ref: REPORT.ref, path: '.temp/report.html' } }
const LONG: ChatTab[] = [
  { kind: 'page', ref: 'http://localhost:4761/checkout', title: 'Оформление заказа: адрес доставки, способ оплаты и комментарий курьеру' },
  shared(0, 'quarterly-report-with-a-very-long-file-name-2026-final.md'),
  REPORT,
  { kind: 'page', ref: 'http://localhost:4761/lamp', title: 'Лампа' },
  shared(8, 'package.json'),
  { kind: 'page', ref: 'http://localhost:4761/shelf', title: 'Полка' },
]

const FAKE_SESSION = session('ABC-5', 0).sessionId
/** A picture or a video of `fakeShare` as a tab, told by the same `ref` as its tile. */
const sharedMedia = (index: number, name: string, kind: TabMedia['kind']): ChatTab => {
  const ref = `${FAKE_SESSION}/share:toolu_fake_share/${index}`
  return { kind: 'media', ref, title: name, media: [{ kind, name, ref, from: fileRef({ session: FAKE_SESSION, tool: 'toolu_fake_share', index, name }) }] }
}
const FILM = sharedMedia(2, 'chain-demo.webm', 'video')
const GONE_FILM = sharedMedia(5, 'before.mp4', 'video')
const SHOTS: TabMedia[] = Array.from({ length: 12 }, (_, index) => {
  const tool = `toolu_fake_step_${index}`
  return { kind: 'image', name: `project-add-step-${index + 1}-with-a-long-name-of-the-state.png`, ref: `${FAKE_SESSION}/tool:${tool}/0`, from: imageFrom(FAKE_SESSION, tool, 0) }
})
/** The last one opened is on view. */
const MEDIA_MODES: Record<string, () => ChatTab[]> = {
  media: () => [FILM, { kind: 'media', ref: `group/${SHOTS[0]!.ref}`, title: t.session.chat.beside.pictures(SHOTS.length), media: SHOTS }, sharedMedia(1, 'chain-dark.png', 'image')],
  film: () => [sharedMedia(1, 'chain-dark.png', 'image'), FILM],
  mediaGone: () => [FILM, GONE_FILM],
}

/** `?sentFiles=<n>` (BTN-2510): a message with so many files at the feed's end, the newest first in the list of the start screen. */
export function fakeSentFiles(ago: (minutes: number) => string, count: number): FeedLine[] {
  const nameOf = (at: number) => (at % 5 === 4 ? `run-${at + 1}.log` : at === 1 ? 'screenshot-of-the-settings-page-with-every-group-open-and-a-long-name-of-the-state.png' : `paste-20261226-${String(100000 + at)}.png`)
  return [{ kind: 'prompt', at: ago(1), text: 'Files for the list', files: Array.from({ length: count }, (_, at) => `C:\\repos\\example-project\\.temp\\inbox\\${nameOf(at)}`) }]
}

/**
 * `?panel=start` (BTN-2382): the panel open by hand, with no tab; an address given there opens the made-up page.
 * `?panel=media|film|mediaGone` (BTN-2387): the real tabs of a video, a group and a picture, with the last one on view.
 * `?panel=tabs|many|shut|loading|gone|error` (BTN-2219): a stand-in for a page, the real tab of a file (a stand-in in the states that are not `ready`) and ABC-5's chat with some open;
 * `live`, `person` and the rest of `fakeLiveTab` (BTN-2221) — the real tab of the browser over a made-up page, `html`, `htmlOffline` and `htmlLibraries` (BTN-2224) — an HTML in the isolated frame with the line over it, `htmlLate` and `htmlFails` (BTN-2476) — its browser late or failed. `english` — the made-up page and the tabs' names under `?content=en`. The tabs are seeded once per mode, so what a person closes or opens then outlives a reload, as in the service.
 */
export function fillPanel(mode: string, english = false): void {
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
      <TabFrame status={status} onClose={onClose} tools={<button type="button" className="button button--small">Скачать</button>} />
    )
  }

  const live = isLiveMode(mode)
  if (live) fakeLiveTab(mode, english)
  else tabViews.page = FakePage
  tabViews.file = status.is === 'ready' ? FileTab : FakeFile
  const seed = english ? `${mode} en` : mode
  if (localStorage.getItem(MODE_KEY) === seed) return
  localStorage.setItem(MODE_KEY, seed)
  if (mode === 'start') return writeTabs(localStorage, CHAT, { ...NO_TABS, open: true })
  const all = MEDIA_MODES[mode] !== undefined ? MEDIA_MODES[mode]() : isHtmlMode(mode) ? [FILE, REPORT_TAB] : live ? [FILE, CART] : mode === 'many' ? [SHOP, ...LONG, FILE] : [FILE, SHOP]
  const tabs = (english ? withEnglishContent(all) : all).reduce<ChatTabs>(openTab, NO_TABS)
  writeTabs(localStorage, CHAT, mode === 'shut' ? { ...tabs, open: false } : tabs)
}
