// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onWindowsChange, underWindow, watchWindows, windowOver } from './windowStack.js'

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

it('names the topmost window over another one, none over the top one or a closed one', async () => {
  const card = await open()
  const panel = await open(card)
  const sheet = await open(panel)
  expect([windowOver(card), windowOver(panel), windowOver(sheet), windowOver(add())]).toEqual([sheet, sheet, null, null])
})
