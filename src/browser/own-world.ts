import type { CDPSession, Page } from 'playwright-core'

const NAME = 'even-keel'

/**
 * Runs code in a world of its own on the page's document: the page's globals are not seen there, so a `const CSS` of a
 * site takes nothing from our code. The same world until the document changes, so what the code keeps on `window` stays.
 */
export function ownWorld(page: Page): (code: string) => Promise<unknown> {
  let session: Promise<CDPSession> | undefined
  let world: { loader: string; context: Promise<number> } | undefined
  return async (code) => {
    const cdp = await (session ??= page.context().newCDPSession(page))
    // Asked every time: after another document an id of before may name a context of the page's own.
    const { frameTree } = await cdp.send('Page.getFrameTree')
    const { id: frameId, loaderId: loader } = frameTree.frame
    if (world?.loader !== loader) {
      world = { loader, context: cdp.send('Page.createIsolatedWorld', { frameId, worldName: NAME }).then((made) => made.executionContextId) }
    }
    const made = world
    try {
      const contextId = await made.context
      const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression: code, contextId, returnByValue: true, awaitPromise: true })
      if (exceptionDetails !== undefined) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value as unknown
    } catch (error) {
      // A context that is gone, as after a return to a kept document: the next ask makes another.
      if (world === made && /context/i.test((error as Error).message)) world = undefined
      throw error
    }
  }
}
