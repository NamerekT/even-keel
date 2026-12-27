import { useEffect, useSyncExternalStore } from 'react'
import { agentTabId, chatKey } from '../../../src/browser/app-name.js'
import { appThat } from './app.js'
import type { AgentTabs } from './bridge.js'

/** The tabs of the sessions in the desktop app this page is open in (`docs/browser/app.md`); `null` — a browser, or an app older than them. */
export const agentTabs = (): AgentTabs | null => appThat('agentTabs', window.evenKeelApp)?.agentTabs ?? null

/** What a person's message carries from a page in the desktop app: a tab the session asks for opens there then. */
export function fromApp(): { app?: string } {
  const app = agentTabs()?.id
  return app === undefined ? {} : { app }
}

/** The chat as the app and the hub name it, from the key of its panel (`TabHostState.chat`); `null` — it can have no such tab. */
export function appChat({ chat, project }: { chat: string; project?: string }): string | null {
  const [, own] = /^chat:(.+)$/.exec(chat) ?? []
  if (own !== undefined) return project === undefined ? null : chatKey(project, own)
  return chat.includes('/') ? chat : null
}

const LISTED_MS = 2_000

let heard: AgentTabs | null = null
let ids: readonly string[] = []
const hearers = new Set<() => void>()

function hear(changed: () => void): () => void {
  const tabs = agentTabs()
  // The app has no way to stop listening: once for the page.
  if (tabs !== null && heard !== tabs) {
    heard = tabs
    tabs.onList((now) => {
      ids = now
      for (const each of [...hearers]) each()
    })
  }
  hearers.add(changed)
  return () => void hearers.delete(changed)
}

/** The app's id of a session's tab that stands in this very app; `null` — it stands elsewhere. */
export function useAgentTab(host: { chat: string; project?: string } | null, name: string): string | null {
  const chat = host === null ? null : appChat(host)
  const id = chat === null ? null : agentTabId(chat, name)
  return useSyncExternalStore(hear, () => (id !== null && ids.includes(id) ? id : null))
}

/** Resolves once the app has told of the tab it opened, or has not for `LISTED_MS`: shown before that, the tab would be watched the long way. */
export function appListed(host: { chat: string; project?: string }, name: string): Promise<void> {
  const chat = appChat(host)
  const id = chat === null ? null : agentTabId(chat, name)
  if (id === null || agentTabs() === null) return Promise.resolve()
  return new Promise((resolve) => {
    let end = () => {}
    const done = () => {
      clearTimeout(timer)
      end()
      resolve()
    }
    const timer = setTimeout(done, LISTED_MS)
    end = hear(() => ids.includes(id) && done())
    if (ids.includes(id)) done()
  })
}

/** Every chat on view, one a window of it. */
const open = new Map<object, string>()

/** Tells the app that the person has the chat before them: a tab of its session opens here then. */
export function useOpenChat(chat: string | null): void {
  useEffect(() => {
    const tabs = agentTabs()
    if (tabs === null || chat === null) return
    const mine = {}
    const say = () => tabs.chats([...new Set(open.values())])
    open.set(mine, chat)
    say()
    return () => {
      open.delete(mine)
      say()
    }
  }, [chat])
}
