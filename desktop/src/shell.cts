// The preload that draws the window's own page (assets/shell.html): the strip and the screens without the hub. The page
// itself has no scripts, so everything is here; sandboxed, nothing but `electron` can be required.
import { ipcRenderer } from 'electron'
import type { ShellAsk, ShellState } from './channels.js'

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

  for (const screen of ['address', 'connecting', 'away']) at(`screen-${screen}`).hidden = state.screen !== screen
  at('address-title').textContent = texts.addressTitle
  at('address-hint').textContent = texts.addressHint
  at('address-label').textContent = texts.addressLabel
  at('failure').textContent = state.failure
  at('failure').hidden = state.failure === null
  at('connect').textContent = texts.connect
  at('anyway').textContent = texts.openAnyway
  at('anyway').hidden = !state.anyway
  at('cancel').textContent = texts.cancel
  at('cancel').hidden = !state.cancel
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
  }
  last = state
}

window.addEventListener('DOMContentLoaded', () => {
  const connect = (anyway: boolean) => ask({ do: 'connect', address: at<HTMLInputElement>('address').value, anyway })
  at('form').addEventListener('submit', (event) => {
    event.preventDefault()
    connect(false)
  })
  at('anyway').addEventListener('click', () => connect(true))
  at('cancel').addEventListener('click', () => ask({ do: 'cancel' }))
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
