// The preload that draws the window's own page (assets/shell.html): the strip and the screens without the hub. The page
// itself has no scripts, so everything is here; sandboxed, nothing but `electron` can be required.
import { ipcRenderer } from 'electron'
import type { ShellAsk, ShellState } from './channels.js'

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

  for (const screen of ['start', 'setup', 'address', 'connecting', 'away']) at(`screen-${screen}`).hidden = state.screen !== screen
  at('address-title').textContent = texts.addressTitle
  at('address-hint').textContent = texts.addressHint
  at('address-label').textContent = texts.addressLabel
  at('failure').textContent = state.failure
  at('failure').hidden = state.failure === null
  at('connect').textContent = texts.connect
  at('anyway').textContent = texts.openAnyway
  at('anyway').hidden = !state.anyway
  at('cancel').textContent = state.cancel
  at('cancel').hidden = state.cancel === null
  at('address-install').textContent = state.start.install
  at('address-install').hidden = !state.install
  at('start-title').textContent = state.start.startTitle
  at('start-hint').textContent = state.start.startHint
  at('start-connect').textContent = state.start.connect
  at('start-connect-hint').textContent = state.start.connectHint
  at('start-install').textContent = state.start.install
  at('start-install-hint').textContent = state.start.installHint
  at('start-docker').textContent = state.start.docker
  at('start-docker-hint').textContent = state.start.dockerHint
  at('address-docker').textContent = state.start.docker
  at('address-docker').hidden = !state.install
  at('connecting-title').textContent = texts.connecting
  at('connecting-address').textContent = state.address
  at('away-title').textContent = texts.awayTitle
  at('away-address').textContent = state.address
  at('away-hint').textContent = texts.awayHint
  at('retry').textContent = texts.retry
  at('other').textContent = texts.otherAddress

  if (state.screen !== last?.screen) {
    if (state.screen === 'address') {
      const field = at<HTMLInputElement>('address')
      field.value = state.address
      field.focus()
      field.select()
    }
    if (state.screen === 'away') at('retry').focus()
    if (state.screen === 'start') at('to-address').focus()
  }
  if (state.setup !== null) drawSetup(state.setup, last?.setup ?? null)
  for (const screen of ['start', 'address']) drawFound(at(`${screen}-found`), state.found)
  last = state
}

/** The hubs come one by one while a person may be on one already: a line stays the same element, with its focus. */
function drawFound(block: HTMLElement, found: ShellState['found']): void {
  block.hidden = found === null
  if (found === null) return
  const [title, list, note] = block.children as unknown as [HTMLElement, HTMLElement, HTMLElement]
  title.textContent = found.title
  title.hidden = found.hubs.length === 0
  while (list.children.length > found.hubs.length) list.lastElementChild!.remove()
  found.hubs.forEach(({ address, source, mark, silent }, index) => {
    const button = (list.children[index] as HTMLButtonElement | undefined) ?? list.appendChild(hubButton())
    const [name, state, from] = button.children
    button.value = address
    name!.textContent = address
    state!.textContent = mark
    state!.className = silent ? 'hub-mark hub-mark--silent' : 'hub-mark'
    from!.textContent = source
  })
  note.textContent = found.note
  note.hidden = found.note === null
}

function hubButton(): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'choice hub'
  button.append(document.createElement('strong'), document.createElement('span'), document.createElement('span'))
  button.addEventListener('click', () => ask({ do: 'connect', address: button.value, anyway: false }))
  return button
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

window.addEventListener('DOMContentLoaded', () => {
  const connect = (anyway: boolean) => ask({ do: 'connect', address: at<HTMLInputElement>('address').value, anyway })
  at('form').addEventListener('submit', (event) => {
    event.preventDefault()
    connect(false)
  })
  at('anyway').addEventListener('click', () => connect(true))
  at('cancel').addEventListener('click', () => ask({ do: 'cancel' }))
  at('to-address').addEventListener('click', () => ask({ do: 'address' }))
  for (const id of ['to-setup', 'address-install']) at(id).addEventListener('click', () => ask({ do: 'setup', act: 'begin' }))
  for (const id of ['to-docker', 'address-docker']) at(id).addEventListener('click', () => ask({ do: 'docker', act: 'begin' }))
  at('setup-fewer').addEventListener('click', () => press('fewer'))
  at('setup-more').addEventListener('click', () => press('more'))
  at('setup-folder-change').addEventListener('click', () => press('folder'))
  at('setup-output').addEventListener('toggle', () => {
    const text = at('setup-output-text')
    text.scrollTop = text.scrollHeight
  })
  at('retry').addEventListener('click', () => ask({ do: 'retry' }))
  at('other').addEventListener('click', () => ask({ do: 'address' }))
  at('update').addEventListener('click', () => ask({ do: 'update' }))
  at('later').addEventListener('click', () => ask({ do: 'later' }))
  at('menu').addEventListener('click', () => {
    const { left, bottom } = at('menu').getBoundingClientRect()
    ask({ do: 'menu', x: Math.round(left), y: Math.round(bottom) })
  })
  ipcRenderer.on('shell:state', (_event, state: ShellState) => draw(state))
  ask({ do: 'ready' })
})
