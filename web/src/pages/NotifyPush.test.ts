// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { deviceOf } from '../../../src/access/device-name.js'
import type { NotifyChannel, PushChannelView } from '../../../src/notify/model.js'
import { setLanguage } from '../i18n/index.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { WEB_PUSH_VIEW } from './NotifyPush.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const APP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) EvenKeel/0.1.0 Chrome/148.0.0.0 Safari/537.36'
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36'

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
  setLanguage('en')
})

/** The lines of the "Devices" dialog, opened from the channel's card. */
async function deviceLines(...userAgents: string[]): Promise<(string | null)[]> {
  const push: PushChannelView = {
    key: 'key',
    devices: userAgents.map((agent, index) => ({ id: `device-${index}`, ...deviceOf(agent), at: '2026-12-24T09:00:00.000Z' })),
  }
  const channel = { id: 'push', kind: 'webpush', name: 'Push' } as NotifyChannel
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  const card = createElement(WEB_PUSH_VIEW.Card!, { channel, push })
  await act(async () => root!.render(createElement(LiveProvider, { source: createFakeSource('?delay=0'), children: card })))
  await act(async () => host.querySelector<HTMLButtonElement>('.notify-push__devices')!.click())
  return [...host.querySelectorAll('.notify-push__line')].map((each) => each.textContent)
}

it('names the desktop app in the language of the page, a browser by its own name', async () => {
  setLanguage('ru')
  expect(await deviceLines(APP, CHROME)).toEqual(['приложение Even Keel на Windows', 'Chrome на Windows'])
})

it('names the desktop app on the English page', async () => {
  expect(await deviceLines(APP)).toEqual(['Even Keel app on Windows'])
})
