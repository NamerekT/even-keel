// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { useDescriptionsSwitch } from './useRemote.js'

vi.mock('../live/context.js', () => ({ useLive: () => ({ read: vi.fn() }) }))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('useDescriptionsSwitch', () => {
  it('is one switch for every place that shows it (BTN-2348)', async () => {
    localStorage.clear()
    const seen: Record<string, boolean> = {}
    let toggle = (_on: boolean) => {}
    function Place({ name }: { name: string }) {
      const [on, set] = useDescriptionsSwitch()
      seen[name] = on
      if (name === 'backlog') toggle = set
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render([createElement(Place, { key: 'bar', name: 'bar' }), createElement(Place, { key: 'backlog', name: 'backlog' })]))
    expect(seen).toEqual({ bar: false, backlog: false })
    await act(async () => toggle(true))
    expect(seen).toEqual({ bar: true, backlog: true })
    await act(async () => toggle(false))
    expect(seen).toEqual({ bar: false, backlog: false })
    await act(async () => root.unmount())
  })
})
