// The preload that draws the window's own page (assets/shell.html): the strip and the screens without the hub. The page
// itself has no scripts, so everything is here; sandboxed, nothing but `electron` can be required.
import { ipcRenderer } from 'electron'
import type { ShellAsk, ShellState } from './channels.js'

type SearchScreen = NonNullable<ShellState['search']>
type HubLine = SearchScreen['hubs'][number]
type WaysScreen = NonNullable<ShellState['ways']>
type SetupScreen = NonNullable<ShellState['setup']>
type SetupAct = SetupScreen['buttons'][number]['act']

const ask = (message: ShellAsk) => ipcRenderer.send('shell:ask', message)
const at = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

let last: ShellState | null = null

function draw(state: ShellState): void {
  const { texts, strip } = state
  const root = document.documentElement
  root.lang = state.language
  root.dataset.theme = strip.dark ? 'dark' : 'light'
  root.style.setProperty('--strip', strip.color)
  root.style.setProperty('--symbol', strip.symbol)
  document.title = state.title
  at('caption').textContent = state.title
  at('menu').setAttribute('aria-label', texts.menu)
  at('update').textContent = state.update
  at('updating').hidden = state.update === null
  at('later').title = texts.updateLater
  at('later').setAttribute('aria-label', texts.updateLater)

  const moved = state.screen !== last?.screen
  if (moved) {
    hideTip()
    // The way back slides in from the other side.
    root.classList.toggle('came-back', last !== null && DEPTH[state.screen] < DEPTH[last.screen])
  }
  for (const screen of ['search', 'ways', 'setup', 'address', 'connecting', 'away']) at(`screen-${screen}`).hidden = state.screen !== screen
  at('address-title').textContent = texts.addressTitle
  at('address-hint').textContent = texts.addressHint
  at('address-hint').hidden = state.failure !== null
  at('failure').textContent = state.failure
  at('connect').textContent = state.trying ? texts.connecting : texts.connect
  at('connect').ariaDisabled = String(state.trying)
  at('anyway').textContent = texts.openAnyway
  at('anyway').hidden = !state.anyway
  for (const back of document.querySelectorAll('.back span')) back.textContent = texts.back
  at('connecting-title').textContent = texts.connecting
  at('connecting-address').textContent = state.address
  at('away-title').textContent = texts.awayTitle
  at('away-address').textContent = state.address
  at('away-hint').textContent = texts.awayHint
  at('retry').textContent = texts.retry
  at('other').textContent = texts.otherAddress

  if (state.search !== null) drawSearch(state.search, moved)
  if (state.ways !== null) drawWays(state.ways)
  if (moved) {
    if (state.screen === 'address') {
      const field = at<HTMLInputElement>('address')
      // What was typed before stays there on a second visit.
      if (state.address !== '') field.value = state.address
      field.focus()
      field.select()
    }
    if (state.screen === 'away') at('retry').focus()
    // From the screen's top: Tab goes on from there.
    if (state.screen === 'ways') at('ways-title').focus()
    if (state.screen === 'search') at(state.search?.hint === null ? 'found-title' : 'none-title').focus()
    document.querySelector('main')!.scrollTop = 0
  }
  if (state.setup !== null) drawSetup(state.setup, last?.setup ?? null)
  last = state
}

/** How far each screen is from the first one. */
const DEPTH: Record<ShellState['screen'], number> = { hub: 0, away: 0, connecting: 0, search: 1, ways: 2, address: 2, setup: 3 }

/** What the person has unfolded of the list. */
const open = { more: false, quiet: false }

function drawSearch(search: SearchScreen, anew: boolean): void {
  if (anew || search.waiting !== null) open.more = open.quiet = false
  const none = search.hint !== null
  at('boat').hidden = search.waiting === null && !none
  calm(search.waiting === null)
  at('search-waiting').hidden = search.waiting === null
  at('search-waiting').textContent = search.waiting
  at('search-none').hidden = search.waiting !== null || !none
  at('search-found').hidden = search.waiting !== null || none

  at('none-title').textContent = at('found-title').textContent = search.title
  at('none-hint').textContent = search.hint
  for (const again of document.querySelectorAll('.again')) {
    again.classList.toggle('turns', search.looking)
    again.ariaDisabled = String(search.looking)
    again.lastElementChild!.textContent = search.again
  }
  for (const cancel of document.querySelectorAll<HTMLElement>('.cancel')) {
    cancel.textContent = search.cancel
    cancel.hidden = search.cancel === null
  }
  for (const id of ['none-setup', 'found-setup']) at(id).hidden = search.setup === null
  at('found-setup').lastElementChild!.textContent = at('none-setup').querySelector('strong')!.textContent = search.setup
  at('none-setup').querySelector('small')!.textContent = search.setupHint
  at('found-address').textContent = at('none-address').querySelector('strong')!.textContent = search.address
  at('none-address').querySelector('small')!.textContent = search.addressHint
  for (const strip of document.querySelectorAll<HTMLElement>('.docker')) drawStrip(strip, search.strip)

  const { hubs, quiet, shown, folded } = search
  drawLines(at('hubs'), open.more ? hubs : hubs.slice(0, shown))
  at('more').hidden = open.more || hubs.length <= shown
  at('more').lastElementChild!.textContent = search.more
  at('folded').hidden = folded === null || quiet.length === 0
  at('folded').lastElementChild!.textContent = folded
  at('folded').ariaExpanded = String(open.quiet)
  drawLines(at('quiet'), folded === null || open.quiet ? quiet : [])
}

/** The sea of the empty screen is half as fast: the same waves slow down, where a new duration would make them jump. */
function calm(on: boolean): void {
  for (const animation of at('boat').getAnimations({ subtree: true })) {
    if (animation instanceof CSSAnimation && animation.animationName !== 'fade') animation.updatePlaybackRate(on ? 0.5 : 1)
  }
}

function drawStrip(block: HTMLElement, strip: SearchScreen['strip']): void {
  const [text, button] = block.children as unknown as [HTMLElement, HTMLElement]
  block.hidden = strip === null
  block.classList.toggle('docker--bad', strip?.bad === true)
  if (text.textContent !== (strip?.text ?? '')) text.textContent = strip?.text ?? ''
  button.textContent = strip?.button ?? null
  button.hidden = !strip?.button
  button.ariaDisabled = String(strip?.waits === true)
}

/** The hubs come one by one while a person may be on one already: a line stays the same element, with its focus. */
function drawLines(list: HTMLElement, lines: HubLine[]): void {
  const there = new Map([...list.children].map((each) => [(each as HTMLButtonElement).value, each as HTMLButtonElement]))
  const wanted = new Set(lines.map(({ address }) => address))
  for (const [address, line] of there) if (!wanted.has(address)) line.remove()
  lines.forEach((line, index) => {
    const button = there.get(line.address) ?? hubLine()
    if (list.children[index] !== button) list.insertBefore(button, list.children[index] ?? null)
    fillLine(button, line)
  })
}

const PATHS = {
  server: 'M5 4h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM5 13h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2ZM7 7.5h.01M7 16.5h.01',
  box: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  screen: 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 20h8M12 16v4',
  go: 'm9 6 6 6-6 6',
  wait: 'M12 3a9 9 0 1 0 9 9',
}

function icon(name: keyof typeof PATHS): SVGSVGElement {
  const [svg, path] = (['svg', 'path'] as const).map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag)) as [SVGSVGElement, SVGPathElement]
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', PATHS[name])
  svg.append(path)
  return svg
}

function hubLine(): HTMLButtonElement {
  const button = document.createElement('button')
  const [badge, words, end] = [document.createElement('span'), document.createElement('span'), document.createElement('span')]
  button.type = 'button'
  button.className = 'hub'
  badge.className = 'badge'
  end.className = 'end'
  words.append(document.createElement('strong'), document.createElement('small'))
  button.append(badge, words, end)
  button.addEventListener('click', () => {
    hideTip()
    ask({ do: 'open', address: button.value })
  })
  return button
}

const drawn = new WeakMap<HTMLButtonElement, HubLine>()

function fillLine(button: HTMLButtonElement, line: HubLine): void {
  const before = drawn.get(button)
  drawn.set(button, line)
  button.value = line.address
  button.ariaDescription = line.tip.join('. ')
  const [badge, words, end] = button.children as unknown as [HTMLElement, HTMLElement, HTMLElement]
  words.firstElementChild!.textContent = line.name
  words.lastElementChild!.textContent = line.from
  if (before?.icon !== line.icon) badge.replaceChildren(icon(line.icon))
  if (JSON.stringify(before?.end) === JSON.stringify(line.end)) return
  // Drawn only at a change, or the ring would start anew at every find.
  button.ariaBusy = String(line.end.kind === 'wait')
  end.classList.toggle('turns', line.end.kind === 'wait')
  if (line.end.kind !== 'mark') return end.replaceChildren(icon(line.end.kind))
  const mark = document.createElement('span')
  mark.className = line.end.bad ? 'mark mark--bad' : 'mark'
  mark.textContent = line.end.label
  end.replaceChildren(mark)
}

function drawWays({ title, here, docker }: WaysScreen): void {
  at('ways-title').textContent = title
  for (const [id, way] of [['way-here', here], ['way-docker', docker]] as const) {
    const [, label, hint, note] = at(id).children as unknown as HTMLElement[]
    label!.textContent = way.label
    hint!.textContent = way.hint
    note!.textContent = way.note
    note!.classList.toggle('note-of-way--warn', way.warn)
    at(id).ariaDisabled = String(!way.on)
  }
}

// The tip of a hub's line, by the page's rules (docs/design/tips.md): after a rest of the pointer, at once by the keyboard
// or right after another tip; above the line and at its right, so that no name is under it.
const REST_MS = 700
const WARM_MS = 300
let tipOf: Element | null = null
let tipTimer: NodeJS.Timeout | undefined
let tipClosed = 0

function hideTip(): void {
  clearTimeout(tipTimer)
  if (!at('tip').hidden) tipClosed = Date.now()
  at('tip').hidden = true
  tipOf = null
}

function showTip(anchor: HTMLButtonElement): void {
  const line = drawn.get(anchor)
  if (line === undefined || !anchor.isConnected) return
  const tip = at('tip')
  tip.replaceChildren(
    ...line.tip.map((text) => {
      const part = document.createElement('span')
      part.textContent = text
      return part
    }),
  )
  tip.hidden = false
  const place = anchor.getBoundingClientRect()
  tip.style.left = `${Math.max(8, place.right - tip.offsetWidth)}px`
  tip.style.top = `${Math.max(4, place.top - tip.offsetHeight - 6)}px`
}

function followTips(): void {
  const main = document.querySelector('main')!
  const lineOf = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLButtonElement>('#hubs .hub, #quiet .hub') ?? null
  main.addEventListener('pointerover', ({ target, pointerType }) => {
    const line = lineOf(target)
    if (pointerType === 'touch' || line === tipOf) return
    hideTip()
    tipOf = line
    if (line !== null) tipTimer = setTimeout(() => showTip(line), Date.now() - tipClosed < WARM_MS ? 0 : REST_MS)
  })
  main.addEventListener('pointerleave', hideTip)
  main.addEventListener('scroll', hideTip)
  window.addEventListener('resize', hideTip)
  main.addEventListener('focusin', ({ target }) => {
    const line = lineOf(target)
    if (line?.matches(':focus-visible')) showTip(line)
  })
  main.addEventListener('focusout', hideTip)
  main.addEventListener('keydown', ({ key }) => key === 'Escape' && hideTip())
}

/** A press on the setup's screen, to the way that has drawn it. */
const press = (act: SetupAct) => ask({ do: last?.way ?? 'setup', act } as ShellAsk)

/** Drawn again at every line a command prints: what has not changed stays, with its focus and its place. */
function drawSetup(setup: SetupScreen, before: SetupScreen | null): void {
  const changed = (part: keyof SetupScreen) => JSON.stringify(setup[part]) !== JSON.stringify(before?.[part])
  at('setup-title').textContent = setup.title
  at('setup-hint').textContent = setup.hint
  at('setup-hint').hidden = setup.hint === null
  at('setup-path').textContent = setup.path
  at('setup-path').hidden = setup.path === null
  if (changed('form')) drawForm(setup.form, before?.form ?? null)
  if (changed('steps')) {
    at('setup-steps').replaceChildren(
      ...setup.steps.map(({ label, state }) => {
        const step = document.createElement('li')
        step.className = `step step--${state}`
        if (state === 'now') step.ariaCurrent = 'step'
        step.textContent = label
        return step
      }),
    )
  }
  at('setup-steps').hidden = setup.steps.length === 0
  if (changed('failure')) at('setup-failure').textContent = setup.failure
  at('setup-failure').hidden = setup.failure === null
  at('setup-output-label').textContent = setup.outputLabel
  at('setup-output').hidden = setup.output === ''
  if (changed('output')) {
    const text = at('setup-output-text')
    text.textContent = setup.output
    text.scrollTop = text.scrollHeight
  }
  if (!changed('buttons')) return
  const buttons = setup.buttons.map(({ label, act }, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = index === 0 ? 'button button--primary' : 'button'
    button.textContent = label
    button.addEventListener('click', () => press(act))
    return button
  })
  at('setup-buttons').replaceChildren(...buttons)
  buttons[0]?.focus()
}

/** The controls stay the same elements while a person presses them, and keep the focus. */
function drawForm(form: SetupScreen['form'], before: SetupScreen['form']): void {
  at('setup-form').hidden = form === null
  if (form === null) return
  if (before === null) {
    at('setup-choices').replaceChildren(
      ...form.choices.map(({ act }) => {
        const label = document.createElement('label')
        label.className = 'choice choice--radio'
        const radio = document.createElement('input')
        radio.type = 'radio'
        radio.name = 'setup-choice'
        radio.addEventListener('change', () => press(act))
        label.append(radio, document.createElement('strong'), document.createElement('span'))
        return label
      }),
    )
  }
  form.choices.forEach(({ label, hint, on }, index) => {
    const [radio, name, text] = at('setup-choices').children[index]!.children
    ;(radio as HTMLInputElement).checked = on
    name!.textContent = label
    text!.textContent = hint
  })
  const { count, folder, notes } = form
  at('setup-count').hidden = count === null
  if (count !== null) {
    at('setup-count-label').textContent = count.label
    at('setup-count-hint').textContent = count.hint
    at('setup-count-value').textContent = String(count.value)
    for (const [id, able, label] of [['setup-fewer', count.less, count.lessLabel], ['setup-more', count.more, count.moreLabel]] as const) {
      at(id).ariaDisabled = String(!able)
      at(id).ariaLabel = label
    }
  }
  at('setup-folder-label').textContent = folder.label
  at('setup-folder-path').textContent = folder.path
  at('setup-folder-hint').textContent = folder.hint
  at('setup-folder-change').textContent = folder.change
  at('setup-notes').textContent = notes.join(' ')
  at('setup-notes').hidden = notes.length === 0
}

const redraw = () => last?.search && drawSearch(last.search, false)

window.addEventListener('DOMContentLoaded', () => {
  const connect = (anyway: boolean) => {
    if (last?.trying !== true) ask({ do: 'connect', address: at<HTMLInputElement>('address').value, anyway })
  }
  at('form').addEventListener('submit', (event) => {
    event.preventDefault()
    connect(false)
  })
  at('anyway').addEventListener('click', () => connect(true))
  /** A press on each of them; one that waits or cannot be used keeps its focus and does nothing. */
  const pressed = (selector: string, message: ShellAsk) => {
    for (const each of document.querySelectorAll(selector)) each.addEventListener('click', () => each.ariaDisabled !== 'true' && ask(message))
  }
  pressed('.cancel', { do: 'cancel' })
  pressed('.back', { do: 'back' })
  pressed('.again', { do: 'again' })
  pressed('.docker button', { do: 'startDocker' })
  pressed('#none-setup, #found-setup', { do: 'ways' })
  pressed('#none-address, #found-address', { do: 'address' })
  pressed('#way-here', { do: 'setup', act: 'begin' })
  pressed('#way-docker', { do: 'docker', act: 'begin' })
  at('more').addEventListener('click', () => {
    open.more = true
    redraw()
    // The button is gone: the keyboard goes on from the first line it has shown.
    ;(at('hubs').children[last?.search?.shown ?? 0] as HTMLElement | undefined)?.focus()
  })
  at('folded').addEventListener('click', () => {
    open.quiet = !open.quiet
    redraw()
  })
  followTips()
  at('setup-fewer').addEventListener('click', () => press('fewer'))
  at('setup-more').addEventListener('click', () => press('more'))
  at('setup-folder-change').addEventListener('click', () => press('folder'))
  at('setup-output').addEventListener('toggle', () => {
    const text = at('setup-output-text')
    text.scrollTop = text.scrollHeight
  })
  at('retry').addEventListener('click', () => ask({ do: 'retry' }))
  at('other').addEventListener('click', () => ask({ do: 'choose' }))
  at('update').addEventListener('click', () => ask({ do: 'update' }))
  at('later').addEventListener('click', () => ask({ do: 'later' }))
  at('menu').addEventListener('click', () => {
    const { left, bottom } = at('menu').getBoundingClientRect()
    ask({ do: 'menu', x: Math.round(left), y: Math.round(bottom) })
  })
  ipcRenderer.on('shell:state', (_event, state: ShellState) => draw(state))
  ask({ do: 'ready' })
})
