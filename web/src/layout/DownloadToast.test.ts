// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDownloadNews, AppDownloadsState } from '../desktop/bridge.js'
import { fakeAppDownloads } from '../desktop/downloads.fixture.js'
import { watchWindows } from '../ui/windowStack.js'
import { DownloadToast } from './DownloadToast.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLElement
let root: Root
let app: ReturnType<typeof fakeAppDownloads>

const saved: AppDownloadNews = { id: 'page:1', name: 'report.csv', from: 'page', what: 'saved', missing: false }
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const toast = () => host.querySelector('.toast')
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.toast button')]
const press = async (name: string) => {
  await act(async () => void buttons().find((each) => each.textContent === name)!.click())
  await settle()
}

async function shown(news: AppDownloadNews, state: Partial<AppDownloadsState> = {}) {
  app = fakeAppDownloads(state)
  await act(async () => root.render(createElement(DownloadToast)))
  await act(async () => app.say(news))
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  delete window.evenKeelApp
  vi.useRealTimers()
})

describe('the toast of a file the app saved', () => {
  it('says where the file of the page lies, shows it there and goes', async () => {
    await shown(saved)
    expect(toast()!.textContent).toContain('report.csv')
    expect(toast()!.textContent).toContain('Saved to “Downloads”')
    await press('Show in folder')
    expect(app.calls).toEqual(['show page:1'])
    await settle(60_000)
    expect(toast()).toBeNull()
  })

  it('names another folder by the last of its path', async () => {
    await shown(saved, { folder: 'D:\\work\\inbox', system: false })
    expect(toast()!.textContent).toContain('Saved to “inbox”')
  })

  it('asks of the folder at the first file, and waits for the answer', async () => {
    await shown(saved, { ask: true })
    await settle(60_000)
    expect(buttons().map((each) => each.textContent)).toEqual(['Show in folder', 'Keep “Downloads”', 'Choose another folder…', 'Close'])
    await press('Keep “Downloads”')
    expect(app.calls).toEqual(['stay'])
    expect(toast()).toBeNull()
  })

  it('takes a closed question as the folder kept', async () => {
    await shown(saved, { ask: true })
    await press('Close')
    expect(app.calls).toEqual(['stay'])
  })

  it('opens the dialog of the folder, and goes on its timer once the folder is chosen', async () => {
    await shown(saved, { ask: true })
    await press('Choose another folder…')
    expect(app.calls).toEqual(['choose'])
    await act(async () => app.change({ ask: false, folder: 'D:\\work\\inbox', system: false }))
    expect(toast()!.textContent).toContain('Saved to “inbox”')
    await settle(60_000)
    expect(toast()).toBeNull()
  })

  it('says in words that the chosen folder is gone', async () => {
    await shown({ ...saved, from: 'tab', missing: true }, { folder: 'D:\\work\\inbox', system: false, missing: true })
    expect(toast()!.textContent).toContain('The folder “inbox” is not there: saved to “Downloads”')
  })

  it('says that a file was not saved, with no folder to show', async () => {
    await shown({ ...saved, what: 'failed' })
    expect(toast()!.textContent).toContain('Not saved')
    expect(buttons().map((each) => each.textContent)).toEqual(['Close'])
  })

  // A toast of the page lies under a modal window, and the chat is one.
  it('is shown inside the window opened over the page, and on the page again after it', async () => {
    const stop = watchWindows()
    const window = document.createElement('dialog')
    document.body.append(window)
    await act(async () => window.showModal())
    await shown(saved)
    expect(window.querySelector('.toast')).not.toBeNull()
    await act(async () => window.close())
    await settle()
    expect(window.querySelector('.toast')).toBeNull()
    expect(toast()!.textContent).toContain('report.csv')
    stop()
    window.remove()
  })

  it('says that the file is not there any more', async () => {
    await shown(saved)
    app.lost.add('page:1')
    await press('Show in folder')
    expect(toast()!.textContent).toContain('not in the folder any more')
  })
})
