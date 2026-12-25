// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { watchWindows } from '../ui/windowStack.js'
import { OpenCard, useCardAddress } from './OpenCard.js'
import { useReportAddress } from './reportAddress.js'
import { ReportWindows } from './ReportWindows.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const source = createFakeSource('?delay=0&reportsState=on')
const state = source.snapshot().state!
const project = state.projects[0]!

let root: Root
let unwatch: () => void
let go: NavigateFunction

/** The project page as far as its windows go: the reports and a task's card over them. */
function Page() {
  go = useNavigate()
  const reports = useReportAddress()
  const { opened, open, close, fields } = useCardAddress()
  const shown = reports.reports.length > 0 || reports.archive !== null || reports.settings !== null
  return [
    shown && createElement(ReportWindows, { key: 'reports', state, address: reports, onTask: open, onShown: () => {} }),
    opened !== null && createElement(OpenCard, { key: 'card', state, task: opened, onOpen: open, onClose: close, fields }),
  ]
}

const step = async (run: () => void) => {
  await act(async () => run())
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
}

/** What the loader and a chunk bring in their own time. */
async function until(selector: string) {
  for (let tries = 0; tries < 200 && document.querySelector(selector) === null; tries++) await step(() => {})
}

const REPORT = '.report-dialog--report'
const SETTINGS = '.report-dialog--settings'
const CARD = '.task-card'
const top = (selector: string) => document.querySelector<HTMLDialogElement>(`${selector}:not([data-window-leaving])`)!
const open = () => ({ report: top(REPORT) !== null, settings: top(SETTINGS) !== null, card: top(CARD) !== null })
const press = (within: string, button: string) => step(() => top(within).querySelector<HTMLButtonElement>(button)!.click())
const WAYS: [string, (dialog: HTMLDialogElement) => void][] = [
  ['a press outside', (dialog) => ['pointerdown', 'pointerup'].forEach((type) => dialog.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0 })))],
  ['Escape', (dialog) => dialog.dispatchEvent(new Event('cancel', { cancelable: true }))],
  ['"back"', () => void go(-1)],
]

async function render() {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const router = createElement(MemoryRouter, { initialEntries: ['/home', `/p/${project}`], initialIndex: 1 }, createElement(Page))
  await step(() => root.render(createElement(LiveProvider, { source, children: router })))
  await step(() => void go({ search: `?report=${project}.day-0` }, { state: { report: true } }))
  await until('.report-table--done')
}

beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  unwatch = watchWindows()
  await render()
})

afterEach(async () => {
  await act(async () => root.unmount())
  unwatch()
  document.body.innerHTML = ''
})

describe.each(WAYS)('%s', (_, close) => {
  it('closes the settings over a report, then the report', async () => {
    await press(REPORT, '.add-package__foot button')
    expect(open()).toEqual({ report: true, settings: true, card: false })
    await step(() => close(top(SETTINGS)))
    expect(open()).toEqual({ report: true, settings: false, card: false })
    await step(() => close(top(REPORT)))
    expect(open()).toEqual({ report: false, settings: false, card: false })
  })

  it('closes a task’s card over a report alone', async () => {
    await press(REPORT, '.report-table--done .report-key')
    await until(CARD)
    expect(open()).toEqual({ report: true, settings: false, card: true })
    await step(() => close(top(CARD)))
    expect(open()).toEqual({ report: true, settings: false, card: false })
  })
})

it('changes the report under the settings at the press', async () => {
  await press(REPORT, '.add-package__foot button')
  const row = [...top(SETTINGS).querySelectorAll('.settings__field')].find((each) => each.textContent?.startsWith('Done'))!
  await step(() => row.querySelector<HTMLInputElement>('[role=switch]')!.click())
  expect(top(REPORT).querySelector('.report-table--done')).toBeNull()
})
