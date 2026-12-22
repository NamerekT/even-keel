// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useNewcomers, usePendingRows, type PendingRows } from './useCardRows.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | null = null
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
})

/** Renders the hook with `input` and gives what it answered last. */
function hosted<I, O>(use: (input: I) => O) {
  let last: O
  const Host = ({ input }: { input: I }) => {
    last = use(input)
    return null
  }
  root = createRoot(document.createElement('div'))
  return {
    render: (input: I) => act(async () => root!.render(createElement(Host, { input }))),
    now: () => last,
  }
}

function writeOf() {
  let answer: (ok: boolean) => void = () => {}
  const write = () => new Promise<boolean>((resolve) => (answer = resolve))
  return { write, answer: (ok: boolean) => act(async () => answer(ok)) }
}

describe('rows of the card on their way to the tracker (BTN-2233)', () => {
  it('shows an added row until the card is read anew, not only until the answer', async () => {
    const hook = hosted<unknown, PendingRows>(usePendingRows)
    await hook.render(['a'])
    const { write, answer } = writeOf()
    await act(async () => void hook.now().mark('b', 'add', write))
    expect(hook.now().adding).toEqual(['b'])

    await answer(true)
    expect(hook.now().adding).toEqual(['b'])

    await hook.render(['a', 'b'])
    expect(hook.now().adding).toEqual([])
  })

  it('keeps a row still on its way through a read of the card that came by itself', async () => {
    const hook = hosted<unknown, PendingRows>(usePendingRows)
    await hook.render(['a'])
    await act(async () => void hook.now().mark('a', 'remove', writeOf().write))
    await hook.render(['a'])
    expect(hook.now().leaving('a')).toBe(true)
    expect(hook.now().leaving('b')).toBe(false)
  })

  it('takes a refused row back at once', async () => {
    const hook = hosted<unknown, PendingRows>(usePendingRows)
    await hook.render(['a'])
    const { write, answer } = writeOf()
    await act(async () => void hook.now().mark('a', 'remove', write))
    await answer(false)
    expect(hook.now().leaving('a')).toBe(false)
  })
})

describe('rows that came after the card was drawn', () => {
  it('names only those, and forgets them with the task', async () => {
    const hook = hosted<{ owner: string; keys: string[] }, (key: string) => boolean>(({ owner, keys }) => useNewcomers(owner, keys))
    await hook.render({ owner: 'ABC-1', keys: ['a', 'b'] })
    expect(hook.now()('a')).toBe(false)

    await hook.render({ owner: 'ABC-1', keys: ['b', 'c'] })
    expect(hook.now()('c')).toBe(true)
    await hook.render({ owner: 'ABC-1', keys: ['a', 'b', 'c'] })
    expect(hook.now()('a')).toBe(true)

    await hook.render({ owner: 'ABC-2', keys: ['c'] })
    expect(hook.now()('c')).toBe(false)
  })
})
