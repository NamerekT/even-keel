// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { BrowserPreviewTag } from './browserOffer.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const tagOf = async (name: string) => {
  const snapshot = { state: { packages: { marketplace: { name: 'even-keel' } } }, link: 'live' }
  const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(BrowserPreviewTag, { name }) })))
  const text = host.textContent
  await act(async () => root.unmount())
  return text
}

describe('the preview mark of the browser package (BTN-2667)', () => {
  it('stands by Even Keel’s own browser, not by a package of the same name from elsewhere or by another one', async () => {
    expect(await tagOf('browser@even-keel')).toBe(t.packages.preview)
    expect(await tagOf('browser@example-tools')).toBe('')
    expect(await tagOf('tasks@even-keel')).toBe('')
  })
})
