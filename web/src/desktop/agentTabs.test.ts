// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appChat, useAgentTab, useOpenChat } from './agentTabs.js'
import type { EvenKeelApp } from './bridge.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const root = createRoot(document.createElement('div'))

afterEach(() => act(() => root.render(null)))

function inApp() {
  const chats: (readonly string[])[] = []
  let tell: (ids: readonly string[]) => void = () => {}
  const agentTabs = { id: 'app-1', chats: (now: readonly string[]) => void chats.push(now), onList: (listener: typeof tell) => void (tell = listener) }
  window.evenKeelApp = { can: ['agentTabs'], agentTabs } as unknown as EvenKeelApp
  return { chats, list: (ids: readonly string[]) => act(() => tell(ids)) }
}

describe('the chat as the app names it', () => {
  it('is the project and the task, or the project and the chat', () => {
    expect(appChat({ chat: 'p-1/ABC-5', project: 'p-1' })).toBe('p-1/ABC-5')
    expect(appChat({ chat: 'chat:c-9', project: 'p-1' })).toBe('p-1/c-9')
  })

  it('is none for a chat of no project and a session with no task', () => {
    expect(appChat({ chat: 'chat:c-9' })).toBeNull()
    expect(appChat({ chat: 'session:s-1' })).toBeNull()
  })
})

it('finds the tab of the chat among those of the app, and follows them', () => {
  const app = inApp()
  const seen: (string | null)[] = []
  const Probe = ({ chat }: { chat: string }) => {
    seen.push(useAgentTab({ chat }, 'main'))
    return null
  }
  act(() => root.render(createElement(Probe, { chat: 'p-1/ABC-5' })))
  app.list(['agent:p-1/ABC-6/main'])
  expect(seen.at(-1)).toBeNull()
  app.list(['agent:p-1/ABC-6/main', 'agent:p-1/ABC-5/main'])
  expect(seen.at(-1)).toBe('agent:p-1/ABC-5/main')
  app.list([])
  expect(seen.at(-1)).toBeNull()
})

it('tells the app the chats on view, and that one is gone', () => {
  const app = inApp()
  const Chat = ({ chat }: { chat: string | null }) => (useOpenChat(chat), null)
  const show = (...chats: (string | null)[]) => act(() => root.render(createElement(Fragment, null, ...chats.map((chat, key) => createElement(Chat, { chat, key })))))
  show('p-1/ABC-5', null)
  expect(app.chats).toEqual([['p-1/ABC-5']])
  show('p-1/ABC-5', 'p-1/ABC-6')
  expect(app.chats.at(-1)).toEqual(['p-1/ABC-5', 'p-1/ABC-6'])
  show(null, 'p-1/ABC-6')
  expect(app.chats.at(-1)).toEqual(['p-1/ABC-6'])
})
