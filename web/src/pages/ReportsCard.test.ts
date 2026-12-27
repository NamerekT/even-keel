// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import type { LiveSource } from '../live/connection.js'
import type { ReportAddress } from './reportAddress.js'
import { ReportsCard } from './ReportsCard.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))

const address = { open() {}, showAll() {}, showSettings() {} } as unknown as ReportAddress
const sourceOf = (params: string) => createFakeSource(params)

let root: Root | null = null
let host: HTMLElement

const pause = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))))
const find = (selector: string) => host.querySelector<HTMLElement>(selector)
const loader = () => find('.ui-loader')
const off = () => find('.ui-empty')
const rows = () => find('.report-rows')
const failure = () => find('.read-failure')

async function until(there: () => boolean, onStep: () => void = () => {}) {
  for (let tries = 0; tries < 200 && !there(); tries++) {
    await pause(10)
    onStep()
  }
  expect(there()).toBe(true)
}

function render(source: LiveSource, at = 0, from: LiveSource = source) {
  const state = from.snapshot().state!
  unmount()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  const card = createElement(ReportsCard, { state, project: state.projects[at]!, address })
  act(() => root!.render(createElement(LiveProvider, { source, children: card })))
}

function unmount() {
  act(() => root?.unmount())
  root = null
  document.body.replaceChildren()
}

afterEach(unmount)

describe('the reports card while it reads (BTN-2474)', () => {
  it('shows a loader of one line while reports that are on are read', () => {
    render(sourceOf('?delay=50&reportsState=on'))
    expect(loader()?.classList.contains('ui-loader--line')).toBe(true)
  })

  it('says at once that reports are off, with no loader, and lists the old ones under that line', async () => {
    render(sourceOf('?delay=50&reportsState=old'))
    expect(loader()).toBeNull()
    expect(off()).not.toBeNull()
    await until(() => rows() !== null)
    expect(off()!.compareDocumentPosition(rows()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows a failed read only once the loader is gone, so the card never holds both and then shrinks', async () => {
    // A project no other test reads: the card keeps the answers of the whole run.
    render(sourceOf('?delay=0&reportsState=fail'), 2)
    expect(loader()).not.toBeNull()
    await until(
      () => failure() !== null,
      () => expect(loader() !== null && failure() !== null).toBe(false),
    )
    expect(loader()).toBeNull()
  })

  it('stands with the project\'s last answer when it is opened again, never with a neighbour\'s', async () => {
    const source = sourceOf('?delay=50&reportsState=on')
    render(source)
    await until(() => rows() !== null)
    const own = rows()!.textContent

    render(source, 1)
    expect(rows()).toBeNull()
    expect(loader()).not.toBeNull()

    render(source)
    expect(loader()).toBeNull()
    expect(rows()?.textContent).toBe(own)
  })

  it('keeps the card of a failed read under the line that reports are off', async () => {
    const failing = sourceOf('?delay=0&reportsState=fail')
    render(failing, 1, sourceOf('?delay=0'))
    await until(() => failure() !== null)
    expect(off()!.compareDocumentPosition(failure()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
