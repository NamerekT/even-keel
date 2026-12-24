import { describe, expect, it } from 'vitest'
import type { AppAnswer, AppNotification } from '../../web/src/desktop/bridge.js'
import { AppNotifications, type Toast, type ToastEvents, type ToastOptions } from './notifications.js'

const question = (fields: Partial<AppNotification> = {}): AppNotification => ({
  title: 'shop-app · SHOP-142',
  body: 'Which database?',
  path: '/shop',
  urgent: true,
  buttons: [{ action: 'yes', title: 'Yes' }, { action: 'no', title: 'No' }],
  tag: 'q1',
  at: '2026-12-24T10:00:00.000Z',
  silent: false,
  act: { id: 'a1', via: 'Desk' },
  ...fields,
})

function setup() {
  let front = false
  let now = 0
  const toasts: { options: ToastOptions; events: ToastEvents; closed: boolean }[] = []
  const removed: string[] = []
  const opened: string[] = []
  const answers: AppAnswer[] = []
  const notifications = new AppNotifications({
    show: (options, events): Toast => {
      const toast = { options, events, closed: false }
      toasts.push(toast)
      return { close: () => void (toast.closed = true) }
    },
    remove: (tag) => void removed.push(tag),
    inFront: () => front,
    answer: (_from, answer) => void answers.push(answer),
    openApp: () => void opened.push('app'),
    now: () => now,
  })
  return { notifications, toasts, removed, opened, answers, front: (on: boolean) => (front = on), pass: (ms: number) => (now += ms) }
}

describe('AppNotifications', () => {
  it('shows a question that stays, with its buttons, and gives back what was pressed', () => {
    const { notifications, toasts, answers } = setup()
    notifications.notify('page', question())
    expect(toasts[0]!.options).toMatchObject({ id: 'q1', title: 'shop-app · SHOP-142', body: 'Which database?', timeoutType: 'never', silent: false, actions: [{ type: 'button', text: 'Yes' }, { type: 'button', text: 'No' }] })
    toasts[0]!.events.action(1)
    expect(answers).toMatchObject([{ kind: 'action', action: 'no', notification: { tag: 'q1' } }])
  })

  it('opens on a click, and tells of a swipe but not of a timeout', () => {
    const { notifications, toasts, answers } = setup()
    notifications.notify('page', question())
    toasts[0]!.events.close('timedOut')
    expect(answers).toEqual([])
    toasts[0]!.events.click()
    expect(answers).toMatchObject([{ kind: 'open' }])
    notifications.notify('page', question({ tag: 'q2' }))
    toasts[1]!.events.close('userCanceled')
    expect(answers).toMatchObject([{ kind: 'open' }, { kind: 'dismiss', notification: { tag: 'q2' } }])
  })

  it('shows nothing while a window is in front, and takes a closed event’s one off', () => {
    const { notifications, toasts, removed, front } = setup()
    notifications.notify('page', question())
    front(true)
    notifications.notify('page', question({ tag: 'q2' }))
    notifications.notify('page', question({ silent: true, body: 'Answered' }))
    expect(toasts).toHaveLength(1)
    expect(toasts[0]!.closed).toBe(true)
    expect(removed).toContain('q1')
  })

  it('replaces the one of the same tag, and the replaced one says nothing any more', () => {
    const { notifications, toasts, answers } = setup()
    notifications.notify('page', question())
    notifications.notify('page', question({ silent: true, buttons: [], act: null, body: 'Answered', at: '2026-12-24T10:01:00.000Z' }))
    expect(toasts).toHaveLength(2)
    expect(toasts[1]!.options).toMatchObject({ id: 'q1', silent: true, timeoutType: 'default' })
    toasts[0]!.events.close('userCanceled')
    expect(answers).toEqual([])
  })

  it('shows no word of a closed event nobody has on the screen', () => {
    const { notifications, toasts, removed } = setup()
    notifications.notify('page', question({ silent: true }))
    expect(toasts).toHaveLength(0)
    expect(removed).toEqual(['q1'])
  })

  it('shows once what two windows of the app were both sent', () => {
    const { notifications, toasts, pass } = setup()
    notifications.notify('page', question())
    notifications.notify('second', question())
    expect(toasts).toHaveLength(1)
    pass(60_000)
    notifications.notify('page', question())
    expect(toasts).toHaveLength(2)
  })

  it('clears the tags the page names and every closed event’s one', () => {
    const { notifications, toasts } = setup()
    notifications.notify('page', question())
    notifications.notify('page', question({ tag: 'q2' }))
    notifications.notify('page', question({ tag: 'q3' }))
    notifications.notify('page', question({ tag: 'q3', silent: true }))
    notifications.clear(['q1'])
    expect(toasts.map((each) => each.closed)).toEqual([true, false, false, true])
  })

  it('answers a press in the notification centre after the toast was closed, once', () => {
    const { notifications, toasts, answers, opened } = setup()
    notifications.notify('page', question())
    toasts[0]!.events.close('userCanceled')
    toasts[0]!.events.close('userCanceled')
    notifications.activated('q1', 1)
    toasts[0]!.events.action(1)
    notifications.activated('q1', 1)
    expect(answers).toMatchObject([{ kind: 'dismiss' }, { kind: 'action', action: 'no' }])
    expect(opened).toEqual([])
  })

  it('opens the app on a press of an earlier run’s', () => {
    const { notifications, answers, opened } = setup()
    notifications.activated('q0', 0)
    notifications.activated(null, null)
    expect(answers).toEqual([])
    expect(opened).toEqual(['app', 'app'])
  })

  it('does not bring a closed one back with its "Answered"', () => {
    const { notifications, toasts } = setup()
    notifications.notify('page', question())
    toasts[0]!.events.close('userCanceled')
    notifications.notify('page', question({ silent: true, body: 'Answered' }))
    expect(toasts).toHaveLength(1)
    expect(toasts[0]!.closed).toBe(true)
  })

  it('takes off all it has shown when the app quits', () => {
    const { notifications, toasts, removed, answers } = setup()
    notifications.notify('page', question())
    notifications.notify('page', question({ tag: 'q2', urgent: false }))
    toasts[1]!.events.close('timedOut')
    notifications.clearAll()
    expect(toasts.map((each) => each.closed)).toEqual([true, true])
    expect(removed).toEqual(['q1', 'q2'])
    expect(answers).toEqual([])
  })

  it('takes a page’s odd message as nothing', () => {
    const { notifications, toasts } = setup()
    notifications.notify('page', { title: 5 } as unknown as AppNotification)
    notifications.notify('page', null as unknown as AppNotification)
    expect(toasts).toHaveLength(0)
  })
})
