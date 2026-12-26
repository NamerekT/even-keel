/**
 * The runs of `mirror-check.ts` that comparing two still views cannot make (BTN-2569): a page scrolled while the frame's
 * check is on its way, and what a person sees of a scrolled frame while the page is told whole again.
 */
import { site } from '../src/browser/engine.fixture.js'
import { Sides } from './mirror-check-side.js'

const INNER = `<!doctype html><style>body{margin:0;height:3000px} #box{height:200px;overflow:auto} #box p{height:900px} h1{margin:900px 0;height:300px;background:%23ccc}</style><div id=box><p>in a box</p></div><h1>far below</h1>`
const PAGE = `<!doctype html><body style="margin:0"><button style="margin:20px">Press</button><iframe style="display:block;width:900px;height:600px;border:0" srcdoc="${INNER.replaceAll('%23', '#')}"></iframe>`
/** Where the frame and the block in it are put. */
const AT = [644, 100] as const
const FRAME = `document.querySelector('iframe').contentDocument`
const SCROLL = (y: number) => `(() => { const d = ${FRAME}; d.defaultView.scrollTo(0, ${y}); d.querySelector('#box').scrollTop = ${AT[1]} })()`
/** What a person sees, frame of the screen by frame: where the frame of the page and its block stand. */
const TRAIL = `(() => {
  const handle = window[Symbol.for('even-keel.mirror')]
  const seen = (window.trail = new Set())
  const tick = () => {
    const d = handle.document().querySelector('iframe')?.contentDocument
    seen.add(d?.querySelector('#box') ? d.defaultView.scrollY + ',' + d.querySelector('#box').scrollTop : 'an empty frame')
    requestAnimationFrame(tick)
  }
  tick()
})()`
/** Long enough for the frame's look after a press and the machine's two after it. */
const CHECK_MS = 6_000
/** A person's line, one way. */
const LINE_MS = 80

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** What is wrong, a line each; none — nothing. */
export async function scrollRuns(dir: string): Promise<string[]> {
  const own = await site({ '/': PAGE })
  const logged: string[] = []
  const sides = await Sides.start(dir, (line) => void logged.push(line))
  const wrong: string[] = []
  try {
    await sides.open(`${own.origin}/`)
    await sides.page.evaluate(SCROLL(AT[0]))
    await sides.settled()
    await pause(1_500)
    await sides.frame.evaluate(TRAIL)
    sides.delay = LINE_MS
    await sides.page.evaluate(`window[Symbol.for('even-keel.mirror')].full(true)`)
    await pause(500)
    await sides.settled()
    const trail = (await sides.frame.evaluate('[...window.trail]')) as string[]
    if (trail.join() !== AT.join()) wrong.push(`a redraw is seen: the scrolled frame stood at ${trail.join(' → ')}`)

    sides.delay = 0
    await sides.page.evaluate(SCROLL(0))
    await sides.settled()
    let held = false
    sides.onTheWay = async () => {
      held = true
      sides.onTheWay = undefined
      await sides.page.evaluate(SCROLL(AT[0]))
      await pause(100)
    }
    await sides.host.mouse.click(1_100, 700)
    await pause(CHECK_MS)
    if (!held) wrong.push('the frame sent no check after a press')
    wrong.push(...logged.filter((line) => /mirror (differs|still differs)/.test(line)).map((line) => `a scroll during the check counts: ${line}`))
  } finally {
    await sides.close().catch(() => {})
    await own.close()
  }
  return wrong
}
