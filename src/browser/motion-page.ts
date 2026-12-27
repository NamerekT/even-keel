/**
 * The recorder of `tab_motion` (`docs/browser/motion.md`), run inside the page: as text for the reason in `in-page.ts`.
 * Times are the document timeline's, which is also what a frame callback and an animation's `startTime` count in.
 */

const KEY = `'even-keel.motion'`

/** Fewer frames of change by a script than this are a state switched, not a movement. */
const SCRIPT_FRAMES = 3

/** What the page saw of one movement; times in ms of the document's timeline. */
export interface SeenAnimation {
  /** The keyframes' name, or the properties a transition or a script animates. */
  name: string
  target: string
  start: number
  end: number
  endless: boolean
  state: 'finished' | 'running' | 'paused' | 'cut'
  /** Of the present round, 0…1. */
  progress: number | null
  /** The moments of the keyframes between the first and the last. */
  peaks: number[]
  /** Only properties the compositor moves by itself while a script holds the page. */
  smooth: boolean
  /** It can be put on a clock of ours: the element is still there to be drawn. */
  replays: boolean
}

export interface SeenScript {
  target: string
  what: 'style' | 'content' | 'scroll'
  start: number
  end: number
}

export interface SeenShift {
  target: string
  dx: number
  dy: number
  start: number
  end: number
  times: number
}

export interface Seen {
  /** When the input or, without one, the first movement came. */
  zero: number
  /** When the recording ended. */
  now: number
  /** The wall clock at 0 of the timeline, to place the screencast's frames. */
  origin: number
  frames: number[]
  long: { start: number; end: number; script?: string }[]
  animations: SeenAnimation[]
  scripts: SeenScript[]
  shifts: SeenShift[]
  /** What the watched element covered in the viewport all the while. */
  area: { x: number; y: number; width: number; height: number } | null
}

const NAME_OF = `
  const nameOf = (node, withText) => {
    const element = node.nodeType === 1 ? node : node.parentElement
    if (!element) return 'text'
    const classes = [...element.classList].slice(0, 2).map((each) => '.' + each).join('')
    const text = withText && !/^(input|textarea|select)$/.test(element.localName) ? (element.textContent || '').replace(/\\s+/g, ' ').trim() : ''
    return element.localName + (element.id ? '#' + element.id : '') + classes + (text ? ' ' + JSON.stringify(text.length > 30 ? text.slice(0, 30) + '…' : text) : '')
  }`

/**
 * Starts the recorder. With `everything` the animations that run already count too: the document is a new one, or
 * nothing is going to be started.
 *
 * The name at the end keeps the recorder's own callbacks out of `long-animation-frame`: Chromium leaves out a script
 * whose address is not a page's, while one with no address at all (`eval`) is reported.
 *
 * It runs among the page's globals, so it takes none a page may have made its own: `Symbol`, `Set`, `Animation`,
 * `KeyframeEffect`. `Map` it may: without that one the library runs no code in the page at all.
 */
export const record = (everything: boolean) => `(() => {
  if (window !== window.top) return
  if (window[${KEY}]) window[${KEY}].stop()
  ${NAME_OF}
  const LAYOUT = /^(top|left|right|bottom|inset|width|height|margin|padding|block|inline|min|max|font|line|gap|row|column|flex|grid|border.*width)/i
  const SMOOTH = /^(transform|opacity|filter|backdropFilter|translate|rotate|scale)$/
  const armed = performance.now()
  const before = ${everything} ? [] : document.getAnimations()
  const unique = (list) => list.filter((each, index) => list.indexOf(each) === index)
  const frames = [], long = [], shifts = []
  const animations = new Map(), scripts = new Map()
  let input, first, watched, area = null, stopped = false

  const moved = (at) => { if (first === undefined || at < first) first = at }
  const zero = () => (input === undefined ? first : first === undefined ? input : Math.min(input, first))
  const keysOf = (animation) => unique(animation.effect.getKeyframes().flatMap((each) => Object.keys(each))).filter((each) => !/^(offset|computedOffset|easing|composite)$/.test(each))
  const measure = () => {
    if (!watched || !watched.isConnected) return
    const box = watched.getBoundingClientRect()
    if (box.width === 0 || box.height === 0) return
    const x = area ? Math.min(area.x, box.x) : box.x, y = area ? Math.min(area.y, box.y) : box.y
    area = { x, y, width: Math.max(area ? area.x + area.width : 0, box.right) - x, height: Math.max(area ? area.y + area.height : 0, box.bottom) - y }
  }
  const frame = (at) => {
    if (stopped) return
    frames.push(at)
    for (const animation of document.getAnimations()) {
      if (before.includes(animation) || animation.timeline !== document.timeline || !animation.effect || !animation.effect.target) continue
      let known = animations.get(animation)
      if (!known) {
        const start = animation.startTime ?? at - (animation.currentTime || 0) / (animation.playbackRate || 1)
        animations.set(animation, (known = { start, keys: keysOf(animation), target: animation.effect.target }))
        moved(start)
      }
      known.last = at
    }
    measure()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  const byScript = (target, what) => {
    const at = performance.now()
    const known = scripts.get(target)
    if (!known) return void scripts.set(target, { what, start: at, end: at, count: 1, frame: frames.length })
    if (known.frame === frames.length) return
    known.frame = frames.length
    known.end = at
    if (++known.count === ${SCRIPT_FRAMES}) moved(known.start)
  }
  const mutations = new MutationObserver((records) => {
    for (const each of records) byScript(each.target.nodeType === 1 ? each.target : each.target.parentElement || document.documentElement, each.type === 'attributes' ? 'style' : 'content')
  })
  mutations.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'transform', 'd', 'points', 'x', 'y', 'cx', 'cy', 'r', 'width', 'height', 'viewBox', 'value'] })
  const onScroll = (event) => byScript(event.target === document ? document.documentElement : event.target, 'scroll')
  const onInput = (event) => { if (event.isTrusted && input === undefined && event.timeStamp >= armed) input = event.timeStamp }
  const INPUTS = ['pointermove', 'pointerdown', 'keydown', 'wheel']
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  for (const each of INPUTS) window.addEventListener(each, onInput, { capture: true, passive: true })

  const observe = (type, take) => {
    const observer = new PerformanceObserver((list) => list.getEntries().forEach(take))
    try { observer.observe({ type }) } catch { return () => {} }
    return () => { observer.takeRecords().forEach(take); observer.disconnect() }
  }
  const endLong = observe('long-animation-frame', (entry) => {
    const script = [...entry.scripts].sort((a, b) => b.duration - a.duration)[0]
    const file = script && script.sourceURL ? script.sourceURL.split(/[?#]/)[0].split('/').pop() : ''
    long.push({ start: entry.startTime, end: entry.startTime + entry.duration, ...(script && { script: Math.round(script.duration) + ' ms in ' + (script.sourceFunctionName || script.invoker || 'a script') + (file ? ' (' + file + ')' : '') }) })
  })
  const endShifts = observe('layout-shift', (entry) => {
    for (const { node, previousRect: from, currentRect: to } of entry.sources) {
      const element = node && (node.nodeType === 1 ? node : node.parentElement)
      // A rect is cut to the viewport, so one that is empty tells nothing of the distance.
      if (!element || from.width === 0 || to.width === 0 || (from.x === to.x && from.y === to.y)) continue
      shifts.push({ element, at: entry.startTime, from, to })
    }
  })

  const drawn = (element) => element.isConnected && element.checkVisibility()
  const result = () => {
    const now = performance.now()
    stop()
    const own = []
    const seen = [...animations].map(([animation, known]) => {
      const { target, keys, last } = known
      const start = animation.startTime ?? known.start
      const timing = animation.effect ? animation.effect.getComputedTiming() : { endTime: 0, delay: 0, duration: 0, progress: null }
      const rate = Math.abs(animation.playbackRate) || 1
      const endless = timing.endTime === Infinity
      const whole = endless ? timing.delay + timing.duration : timing.endTime
      const idle = animation.playState === 'idle'
      const followed = [...animations].some(([other, { target: its, start: from }]) => other !== animation && its === target && from > start && from >= last - 40)
      const cut = idle && !endless && drawn(target) && !followed && last - start < whole / rate - 40
      if (keys.some((each) => LAYOUT.test(each))) own.push(target)
      const inner = animation.effect ? animation.effect.getKeyframes().map((each) => each.computedOffset).filter((each) => each > 0 && each < 1) : []
      return {
        name: animation.animationName || animation.transitionProperty || animation.id || keys.join(', '),
        target: nameOf(target) + (animation.effect && animation.effect.pseudoElement || ''),
        start, end: idle ? last : start + whole / rate, endless,
        state: cut ? 'cut' : idle ? 'finished' : animation.playState,
        progress: timing.progress,
        peaks: unique(inner).map((each) => start + (timing.delay + each * timing.duration) / rate),
        smooth: keys.every((each) => SMOOTH.test(each)),
        replays: !idle && !!animation.effect && drawn(target),
      }
    })
    const moving = [...scripts].filter(([, { count }]) => count >= ${SCRIPT_FRAMES})
    for (const [element] of moving) own.push(element)
    // What moves itself through the layout is the movement, not something it pushed.
    const itself = (element) => own.some((each) => each !== document.body && each !== document.documentElement && each.contains(element))
    const pushed = new Map()
    for (const { element, at, from, to } of shifts) {
      if (itself(element)) continue
      const known = pushed.get(element)
      if (!known) pushed.set(element, { from, to, start: at, end: at, times: 1 })
      else Object.assign(known, { to, end: at, times: known.times + 1 })
    }
    const far = ({ from, to }) => [Math.round(to.x - from.x), Math.round(to.y - from.y)]
    const within = (element, by) => [...pushed].some(([other, its]) => other !== element && other.contains(element) && String(far(its)) === String(by))
    return {
      zero: zero() ?? frames[0] ?? armed, now, origin: performance.timeOrigin, frames, long, area,
      animations: seen,
      scripts: moving.map(([element, { what, start, end }]) => ({ target: nameOf(element), what, start, end })),
      shifts: [...pushed].filter(([element, its]) => !within(element, far(its))).map(([element, its]) => ({ target: nameOf(element, true), dx: far(its)[0], dy: far(its)[1], start: its.start, end: its.end, times: its.times })),
    }
  }
  const stop = () => {
    if (stopped) return
    stopped = true
    mutations.disconnect()
    window.removeEventListener('scroll', onScroll, { capture: true })
    for (const each of INPUTS) window.removeEventListener(each, onInput, { capture: true })
    endLong()
    endShifts()
  }

  // Copies on a clock of ours: an animation moved back and forth by itself would tell the page of its end once more.
  let copies = [], held = [], filled = []
  const hold = () => {
    held = document.getAnimations().filter((each) => each.playState === 'running')
    held.forEach((each) => each.pause())
    copies = [...animations].map(([animation, { target, start }]) => {
      const { effect } = animation
      // Made anew from the keyframes: Chromium's copy of the effect keeps the tie to the page's animation events.
      const copy = target.animate(effect.getKeyframes(), { ...effect.getTiming(), composite: effect.composite, pseudoElement: effect.pseudoElement })
      copy.pause()
      return { copy, target, start: animation.startTime ?? start, rate: animation.playbackRate || 1 }
    })
    // An ended one that keeps its last frame would show it at the moments before its copy begins.
    filled = [...animations.keys()].map(({ effect }) => ({ effect, fill: effect.getTiming().fill })).filter(({ fill }) => fill === 'forwards' || fill === 'both')
    filled.forEach(({ effect }) => effect.updateTiming({ fill: 'none' }))
  }
  const at = (time) => copies.forEach(({ copy, target, start, rate }) => {
    // One that comes later would show its first frame over the one that runs now.
    if (time < start && copies.some((other) => other.target === target && other.start < start && other.start <= time)) return copy.cancel()
    copy.pause()
    copy.currentTime = (time - start) * rate
  })
  const release = () => {
    copies.forEach(({ copy }) => copy.cancel())
    filled.forEach(({ effect, fill }) => effect.updateTiming({ fill }))
    held.forEach((each) => each.play())
    copies = held = filled = []
  }

  window[${KEY}] = {
    stop, hold, at, release,
    watch: (element) => { if (element.ownerDocument === document) { watched = element; measure() } },
    /** What was seen once \`ms\` have passed since the movement began, or since now when none has. */
    finish: (ms) => new Promise((done) => {
      const asked = performance.now()
      const look = () => (performance.now() - (zero() ?? asked) >= ms ? done(result()) : setTimeout(look, 20))
      look()
    }),
  }
})()
//# sourceURL=even-keel-motion.js`

/** A function for the page, made of text for the same reason. */
export const WATCH = new Function('element', `window[${KEY}].watch(element)`) as (element: unknown) => void
export const finish = (ms: number) => `window[${KEY}] ? window[${KEY}].finish(${ms}) : null`
export const STOP = `void (window[${KEY}] && window[${KEY}].stop())`
export const HOLD = `window[${KEY}].hold()`
/** Two frames later the page is drawn so. */
export const at = (time: number) => `(window[${KEY}].at(${time}), new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))`
export const RELEASE = `window[${KEY}] && window[${KEY}].release()`

/** Resolves when no animation that has an end is running, at `capMs` at the latest. */
export const calm = (capMs: number) => `Promise.race([
  Promise.allSettled(document.getAnimations().filter((each) => each.playState === 'running' && each.effect && each.effect.getComputedTiming().endTime !== Infinity).map((each) => each.finished)),
  new Promise((done) => setTimeout(done, ${capMs})),
]).then(() => true)`
