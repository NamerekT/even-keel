import type { CDPSession, Frame, Page } from 'playwright-core'
import { within } from './wait.js'

/** The same world for every session of the tab: what one script keeps on `window` there, another finds. */
export const WORLD_NAME = 'even-keel'

/** How long a frame of a page is waited for, ms. */
export const FRAME_MS = 2_000

type FrameTree = Awaited<ReturnType<typeof frameTreeOf>>

/** What a frame answered; `failed` — the code did not run there; `undefined` — the frame said nothing in time. */
export type FrameAnswer = { main: boolean; value: unknown; failed?: true } | undefined

export interface OwnWorld {
  /** Runs the code in the main frame. */
  (code: string): Promise<unknown>
  /** Runs the code in every frame, those of other sites too. */
  everyFrame(code: string, ms: number): Promise<FrameAnswer[]>
}

const frameTreeOf = async (cdp: CDPSession) => (await cdp.send('Page.getFrameTree')).frameTree

const framesOf = (tree: FrameTree): FrameTree['frame'][] => [tree.frame, ...(tree.childFrames ?? []).flatMap(framesOf)]

/** The worlds of the frames one CDP session reaches: a page's own, or a frame of another site with what is inside it. */
class Worlds {
  private readonly made = new Map<string, { loader: string; context: Promise<number> }>()

  constructor(readonly cdp: CDPSession) {}

  async run({ id: frameId, loaderId: loader }: FrameTree['frame'], code: string): Promise<unknown> {
    let world = this.made.get(frameId)
    if (world?.loader !== loader) {
      world = { loader, context: this.cdp.send('Page.createIsolatedWorld', { frameId, worldName: WORLD_NAME }).then((made) => made.executionContextId) }
      this.made.set(frameId, world)
    }
    try {
      const contextId = await world.context
      const { result, exceptionDetails } = await this.cdp.send('Runtime.evaluate', { expression: code, contextId, returnByValue: true, awaitPromise: true })
      if (exceptionDetails !== undefined) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value as unknown
    } catch (error) {
      // A context that is gone, as after a return to a kept document: the next ask makes another.
      if (this.made.get(frameId) === world && /context/i.test((error as Error).message)) this.made.delete(frameId)
      throw error
    }
  }
}

/**
 * Runs code in a world of its own on the page's documents: the page's globals are not seen there, so a `const CSS` of a
 * site takes nothing from our code. The same world until the document changes, so what the code keeps on `window` stays.
 */
export function ownWorld(page: Page): OwnWorld {
  let own: Promise<Worlds> | undefined
  /** Frames of other sites, which the page's session does not reach. */
  const apart = new WeakMap<Frame, Worlds>()
  const ownWorlds = () => (own ??= page.context().newCDPSession(page).then((cdp) => new Worlds(cdp)))

  const main = async (code: string): Promise<unknown> => {
    const worlds = await ownWorlds()
    // The tree is asked every time: after another document an id of before may name a context of the page's own.
    return worlds.run((await frameTreeOf(worlds.cdp)).frame, code)
  }

  /** `inside` — the frame is in its parent's process; `unreached` — it gives no session, or is gone. */
  const worldsApart = async (frame: Frame): Promise<{ worlds: Worlds; tree: FrameTree } | 'inside' | 'unreached'> => {
    let worlds = apart.get(frame)
    try {
      worlds ??= new Worlds(await page.context().newCDPSession(frame))
      const tree = await frameTreeOf(worlds.cdp)
      apart.set(frame, worlds)
      return { worlds, tree }
    } catch (error) {
      apart.delete(frame)
      return /separate CDP session/.test((error as Error).message) ? 'inside' : 'unreached'
    }
  }

  const everyFrame = async (code: string, ms: number): Promise<FrameAnswer[]> => {
    const ask = async (worlds: Worlds, frame: FrameTree['frame'], isMain: boolean): Promise<FrameAnswer> => {
      const answer = worlds.run(frame, code).then(
        (value) => ({ main: isMain, value }),
        () => ({ main: isMain, value: undefined, failed: true as const }),
      )
      return within(answer, ms)
    }
    const ofPage = async (): Promise<FrameAnswer[]> => {
      const worlds = await ownWorlds()
      const tree = await within(frameTreeOf(worlds.cdp), ms)
      if (tree === undefined) return [undefined]
      return Promise.all(framesOf(tree).map((frame) => ask(worlds, frame, frame.id === tree.frame.id)))
    }
    // The desktop app's bridge gives sessions to pages only: its frames of other sites run the code in the page's world.
    const inPage = (frame: Frame): Promise<FrameAnswer[]> => {
      const answer = frame.evaluate(code).then(
        (value): FrameAnswer[] => [{ main: false, value }],
        (): FrameAnswer[] => (frame.isDetached() ? [] : [{ main: false, value: undefined, failed: true }]),
      )
      return within(answer, ms).then((found) => found ?? [undefined])
    }
    const ofFrame = async (frame: Frame): Promise<FrameAnswer[]> => {
      const found = await within(worldsApart(frame), ms)
      if (found === undefined) return [undefined]
      if (found === 'inside') return []
      return found === 'unreached' ? inPage(frame) : Promise.all(framesOf(found.tree).map((each) => ask(found.worlds, each, false)))
    }
    const children = page.frames().filter((frame) => frame !== page.mainFrame())
    return (await Promise.all([ofPage().catch(() => [{ main: true, value: undefined, failed: true as const }]), ...children.map(ofFrame)])).flat()
  }

  return Object.assign(main, { everyFrame })
}
