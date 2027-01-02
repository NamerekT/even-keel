// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onWindowsChange, stackWindows, underWindow, watchWindows, windowOver } from './windowStack.js'

let stop: () => void
beforeEach(() => {
  stop = watchWindows()
})
afterEach(() => {
  stop()
  document.body.innerHTML = ''
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const root = () => document.documentElement.dataset.endless
const add = (host: Element = document.body) => {
  const dialog = document.createElement('dialog')
  host.append(dialog)
  return dialog
}
const open = async (host?: Element) => {
  const dialog = add(host)
  dialog.showModal()
  await settled()
  return dialog
}

describe('endless animations under a modal window', () => {
  it('stand on the page while a window is open and run in the window', async () => {
    const card = await open()
    expect(root()).toBe('paused')
    expect(card.dataset.endless).toBe('running')
    card.close()
    await settled()
    expect(root()).toBeUndefined()
    expect(card.dataset.endless).toBeUndefined()
  })

  it('run only in the window opened last, whatever the order in the document', async () => {
    const card = add()
    const chat = await open()
    card.showModal()
    await settled()
    expect([card.dataset.endless, chat.dataset.endless]).toEqual(['running', 'paused'])
    card.close()
    await settled()
    expect(root()).toBe('paused')
    expect([card.dataset.endless, chat.dataset.endless]).toEqual([undefined, 'running'])
  })

  it('run in a window nested in another one', async () => {
    const chat = await open()
    const confirm = await open(chat)
    expect([chat.dataset.endless, confirm.dataset.endless]).toEqual(['paused', 'running'])
  })

  it('come back when the window is taken out of the page without being closed', async () => {
    const chat = await open()
    const host = document.createElement('div')
    document.body.append(host)
    await open(host)
    host.remove()
    await settled()
    expect(chat.dataset.endless).toBe('running')
    chat.remove()
    await settled()
    expect(root()).toBeUndefined()
  })

  it('put a window opened again on top', async () => {
    const card = await open()
    const chat = await open()
    card.close()
    card.showModal()
    await settled()
    expect([card.dataset.endless, chat.dataset.endless]).toEqual(['running', 'paused'])
  })

  it('tell a drawing of the page, which no stylesheet stops, whether it lies under a window', async () => {
    const heard = vi.fn()
    const off = onWindowsChange(heard)
    expect(underWindow(document.body)).toBe(false)
    const card = await open()
    expect(underWindow(document.body)).toBe(true)
    expect(underWindow(card)).toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)
    off()
    card.close()
    await settled()
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('windows laid in another order', () => {
  /** A dialog with an entrance still playing; happy-dom has no animations of its own. */
  const entering = async (className: string) => {
    const dialog = add()
    dialog.className = className
    const finish = vi.fn()
    dialog.getAnimations = () => [{ finish, effect: { getComputedTiming: () => ({ endTime: 150 }) } } as unknown as Animation]
    dialog.showModal()
    await settled()
    return { dialog, finish }
  }

  it('show an uncovered window again at once, the one asked for with its entrance', async () => {
    const chat = await entering('chat')
    const card = await entering('card')
    stackWindows(['.card', '.chat'], '.card')
    await settled()
    expect(windowOver(card.dialog)).toBe(chat.dialog)
    expect(chat.finish).toHaveBeenCalled()

    chat.finish.mockClear()
    stackWindows(['.chat', '.card'], '.card')
    await settled()
    expect(windowOver(chat.dialog)).toBe(card.dialog)
    expect(card.finish).not.toHaveBeenCalled()
  })
})

// Chrome groups windows shown without a press: one Escape asks each of them to close, from the top one down.
describe('a close request that goes on past the window on top', () => {
  const heard = (dialog: HTMLDialogElement) => {
    const listener = vi.fn()
    for (const type of ['cancel', 'close']) dialog.addEventListener(type, listener)
    return listener
  }
  const request = (dialog: HTMLDialogElement, cancelable: boolean) => {
    const cancel = new Event('cancel', { cancelable })
    dialog.dispatchEvent(cancel)
    if (!cancel.defaultPrevented) dialog.close()
    return cancel
  }

  it('stops at a window below, which does not hear of it', async () => {
    const report = await open()
    const chat = await open()
    const below = heard(report)
    request(chat, true)
    expect(request(report, true).defaultPrevented).toBe(true)
    expect([chat.open, report.open]).toEqual([false, true])
    expect(below).not.toHaveBeenCalled()
  })

  it('shows again a window below the browser closes all the same', async () => {
    const report = await open()
    const chat = await open()
    const below = heard(report)
    const top = heard(chat)
    request(chat, false)
    request(report, false)
    expect([chat.open, report.open]).toEqual([false, true])
    expect(below).not.toHaveBeenCalled()
    expect(top).toHaveBeenCalledTimes(2)
    // The next request is its own: the window is the top one now.
    await settled()
    request(report, true)
    expect(report.open).toBe(false)
  })
})

it('names the topmost window over another one, none over the top one or a closed one', async () => {
  const card = await open()
  const panel = await open(card)
  const sheet = await open(panel)
  expect([windowOver(card), windowOver(panel), windowOver(sheet), windowOver(add())]).toEqual([sheet, sheet, null, null])
})
