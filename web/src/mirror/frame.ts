/** The script of the mirror's frame (`page.ts`, BTN-2369, `docs/browser/mirror.md`): draws a session's tab and gives back what the person does in it. */
import { TAB_ASSET } from '../../../src/browser/mirror-shape.js'
import { Acts } from './acts.js'
import { Checker } from './checker.js'
import { Drawn } from './drawn.js'
import type { FromFrame, ToFrame } from './messages.js'
import type { Recorded } from './rewrite.js'

const tell = (message: FromFrame) => parent.postMessage(message, '*')

/** The frame itself has no origin. */
const { origin } = new URL((document.currentScript as HTMLScriptElement).src)
let assets = ''
let phone = false
let mac = false
let own: string[] = []
const root = document.createElement('div')
document.body.append(root)
const drawn = new Drawn(root, {
  scrolled: ({ id, x, y }) => {
    checker.scrolled()
    tell({ t: 'input', input: { kind: 'scroll', id, x, y } })
  },
  written: (document) => acts.wire(document),
  blank: (document) => acts.files(document),
  rooted: (root) => acts.wireRoot(root),
})
const checker = new Checker(drawn, tell)
const acts = new Acts({ drawn, tell, phone: () => phone, mac: () => mac, own: () => own, pressed: () => checker.pressed() })
/** For `scripts/mirror-check.ts`: the page's own handle of this name gives the same ids. */
Object.assign(window, { [Symbol.for('even-keel.mirror')]: { idOf: (node: Node) => drawn.mirror.getId(node), nodeOf: (id: number) => drawn.mirror.getNode(id), document: () => drawn.document } })

const read = async (body: Uint8Array<ArrayBuffer>): Promise<Recorded[]> =>
  (await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate'))).json()) as Recorded[]

async function take(message: ToFrame): Promise<void> {
  if (message.t === 'open') {
    ;({ assets, phone, mac } = message)
    return
  }
  if (message.t === 'own') {
    own = message.keys
    return
  }
  try {
    if (message.t === 'parts') await drawn.picture(message.info, message.jpeg)
    else {
      const { dark } = message.head
      const events = await read(message.body)
      drawn.apply(message.head, events, (url) => `${origin}${TAB_ASSET}?${new URLSearchParams({ k: assets, d: dark ? '1' : '0', u: url })}`)
      checker.applied(message.head)
    }
    tell({ t: 'done', n: message.n })
  } catch (error) {
    console.debug('even keel: the mirror', error)
    // A picture that did not open leaves the last one in its place.
    tell(message.t === 'parts' ? { t: 'done', n: message.n } : { t: 'done', n: message.n, failed: true })
  }
}

let turn: Promise<void> = Promise.resolve()
addEventListener('message', (event: MessageEvent<ToFrame>) => {
  if (event.source !== parent) return
  turn = turn.then(() => take(event.data))
})
tell({ t: 'ready' })
