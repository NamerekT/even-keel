import { describe, expect, it } from 'vitest'
import type { AppAnswer, AppNotification, EvenKeelApp } from './bridge.js'
import { answerNotification, appEvents, appThat } from './app.js'

const ENDPOINT = 'app:0b7f6a52-7a3e-4d5c-9a41-2f1f3f0f9a11'
const notification: AppNotification = {
  title: 'shop-app · SHOP-142',
  body: 'Which database?',
  path: '/shop/chat/SHOP-142',
  urgent: true,
  buttons: [{ action: 'yes', title: 'Yes' }],
  tag: 'question-1',
  at: '2026-12-24T10:00:00.000Z',
  silent: false,
  act: { id: 'a1', via: 'Desk' },
}

function appWith(can: EvenKeelApp['can']) {
  const shown: AppNotification[] = []
  const app: EvenKeelApp = { version: '0.1.0', can, device: { endpoint: ENDPOINT, id: 'device-1' }, notify: (each) => void shown.push(each), clear: () => {}, onAnswer: () => {} }
  return { app, shown }
}

describe('appThat', () => {
  it('gives the app only for what it can', () => {
    const { app } = appWith(['notify'])
    expect(appThat('notify', app)).toBe(app)
    expect(appThat('notify', appWith([]).app)).toBeNull()
    expect(appThat('notify', undefined)).toBeNull()
  })
})

describe('appEvents', () => {
  function open(app: EvenKeelApp | null) {
    const listeners = new Map<string, (event: { data: string }) => void>()
    const urls: string[] = []
    appEvents(app, (url) => {
      urls.push(url)
      return { addEventListener: (type: string, listener: (event: { data: string }) => void) => void listeners.set(type, listener) }
    })
    return { urls, listeners }
  }

  it('names the app in the stream and hands it the pushes that come there', () => {
    const { app, shown } = appWith(['notify'])
    const { urls, listeners } = open(app)
    expect(urls).toEqual(['/api/events?app=0b7f6a52-7a3e-4d5c-9a41-2f1f3f0f9a11'])
    listeners.get('appPush')!({ data: JSON.stringify(notification) })
    expect(shown).toEqual([notification])
  })

  it('is the plain stream in a browser', () => {
    const { urls, listeners } = open(null)
    expect(urls).toEqual(['/api/events'])
    expect(listeners.size).toBe(0)
  })
})

describe('answerNotification', () => {
  async function answered(change: Partial<Omit<AppAnswer, 'notification'>>, over: Partial<AppNotification> = {}, ok = true) {
    const did: string[] = []
    await answerNotification({ kind: 'open', action: null, notification: { ...notification, ...over }, ...change }, ENDPOINT, {
      post: async (path, body) => {
        did.push(`${path} ${JSON.stringify(body)}`)
        return ok
      },
      open: (path) => void did.push(`open ${path}`),
    })
    return did
  }
  const dismissed = `/api/notify/push/dismissed ${JSON.stringify({ tag: 'question-1', endpoint: ENDPOINT })}`

  it('opens the page of a clicked one, once the hub knows it is off the screen', async () => {
    expect(await answered({})).toEqual([dismissed, 'open /shop/chat/SHOP-142'])
  })

  it('answers by a button without opening anything', async () => {
    expect(await answered({ kind: 'action', action: 'yes' })).toEqual([dismissed, `/api/notify/act ${JSON.stringify({ id: 'a1', choice: 'yes', via: 'Desk' })}`])
  })

  it('opens the page when the hub refuses the answer', async () => {
    expect(await answered({ kind: 'action', action: 'yes' }, {}, false)).toContain('open /shop/chat/SHOP-142')
  })

  it('opens the page by the button that only opens it', async () => {
    expect(await answered({ kind: 'action', action: 'open' }, { act: null })).toEqual([dismissed, 'open /shop/chat/SHOP-142'])
  })

  it('only tells the hub of a swiped one, and nothing of a closed event’s or an untagged one', async () => {
    expect(await answered({ kind: 'dismiss' })).toEqual([dismissed])
    expect(await answered({ kind: 'dismiss' }, { silent: true })).toEqual([])
    expect(await answered({ kind: 'dismiss' }, { tag: null })).toEqual([])
  })
})
