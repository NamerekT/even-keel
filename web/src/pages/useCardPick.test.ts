// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCardPick, type CardPick } from './useCardPick.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let pick: CardPick<string>
let writes: { from: string; to: string; answer: (ok: boolean) => void }[]

function Probe({ saved }: { saved: string }) {
  pick = useCardPick(saved, (from, to) => new Promise<boolean>((answer) => writes.push({ from, to, answer })))
  return null
}

const show = (saved: string) => act(async () => root.render(createElement(Probe, { saved })))

beforeEach(async () => {
  writes = []
  root = createRoot(document.createElement('div'))
  await show('low')
})

afterEach(async () => {
  await act(async () => root.unmount())
})

describe('useCardPick', () => {
  it('shows the pick at once and lets go on the card read that brings it', async () => {
    await act(async () => pick.set('high'))
    expect(pick.shown).toBe('high')
    expect(pick.busy).toBe(true)
    expect(writes.map(({ from, to }) => [from, to])).toEqual([['low', 'high']])
    await act(async () => writes[0]!.answer(true))
    expect(pick.shown).toBe('high')
    await show('high')
    expect(pick.busy).toBe(false)
  })

  it('sends a folded pick from the one that landed before it, not from the card not read yet', async () => {
    await act(async () => pick.set('high'))
    await act(async () => pick.set('urgent'))
    expect(writes).toHaveLength(1)
    await act(async () => writes[0]!.answer(true))
    expect(writes.map(({ from, to }) => [from, to])).toEqual([
      ['low', 'high'],
      ['high', 'urgent'],
    ])
    expect(pick.shown).toBe('urgent')
  })

  it('shows the card value again after a refusal and sends the next pick from it', async () => {
    await act(async () => pick.set('high'))
    await act(async () => writes[0]!.answer(false))
    expect(pick.shown).toBe('low')
    expect(pick.busy).toBe(false)
    await act(async () => pick.set('medium'))
    expect(writes[1]).toMatchObject({ from: 'low', to: 'medium' })
  })
})
