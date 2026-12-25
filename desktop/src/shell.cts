// The preload that draws the window's own page (assets/shell.html): the strip and the screens without the hub. The page
// itself has no scripts, so everything is here; sandboxed, nothing but `electron` can be required.
import { ipcRenderer } from 'electron'
import type { ShellAsk, ShellState } from './channels.js'
import type { SetupScreen } from './setup-screen.js'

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
  last = state
}

/** Drawn again at every line a command prints: what has not changed stays, with its focus and its place. */
function drawSetup(setup: SetupScreen, before: SetupScreen | null): void {
  const changed = (part: keyof SetupScreen) => JSON.stringify(setup[part]) !== JSON.stringify(before?.[part])
  at('setup-title').textContent = setup.title
  at('setup-hint').textContent = setup.hint
  at('setup-hint').hidden = setup.hint === null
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
    button.addEventListener('click', () => ask({ do: 'setup', act }))
    return button
  })
  at('setup-buttons').replaceChildren(...buttons)
  buttons[0]?.focus()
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
