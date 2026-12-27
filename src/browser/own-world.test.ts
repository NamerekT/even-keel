import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { ownWorld } from './own-world.js'

/** A page with one frame beside the main one, which no session of the page lists. */
function page(refusal: string, detached = false): Page {
  const frame = { evaluate: async () => (detached ? Promise.reject(new Error('Frame was detached')) : 'by the library'), isDetached: () => detached }
  const main = {}
  const cdp = {
    send: async (method: string) => (method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main', loaderId: '1' } } } : method === 'Page.createIsolatedWorld' ? { executionContextId: 1 } : { result: { value: 'in a world' } }),
  }
  const newCDPSession = async (target: unknown) => (target === frame ? Promise.reject(new Error(refusal)) : cdp)
  return { context: () => ({ newCDPSession }), frames: () => [main, frame], mainFrame: () => main } as unknown as Page
}

describe('ownWorld.everyFrame', () => {
  const run = (of: Page) => ownWorld(of).everyFrame('1', 1_000)

  it('leaves a frame of its parent’s process to the parent’s session', async () => {
    expect(await run(page('This frame does not have a separate CDP session'))).toEqual([{ main: true, value: 'in a world' }])
  })

  it('asks through the library a frame that gives no session, as in the desktop app', async () => {
    expect(await run(page('No target with given id found'))).toEqual([{ main: true, value: 'in a world' }, { main: false, value: 'by the library' }])
  })

  it('says nothing of a frame that is gone', async () => {
    expect(await run(page('Target closed', true))).toEqual([{ main: true, value: 'in a world' }])
  })
})
