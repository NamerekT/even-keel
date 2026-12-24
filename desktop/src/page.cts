// The preload of the hub's page: `window.evenKeelApp` (web/src/desktop/bridge.d.ts). Sandboxed: nothing but `electron` can be
// required, the other imports are types. Every message is checked again by the app (`main.ts`).
import { contextBridge, ipcRenderer } from 'electron'
import type { AppAnswer, EvenKeelApp } from '../../web/src/desktop/bridge.js'
import type { HubPageArgs } from './channels.js'

const PREFIX = '--even-keel-page='
const args = JSON.parse(atob(process.argv.find((each) => each.startsWith(PREFIX))!.slice(PREFIX.length))) as HubPageArgs

// A sign-in of another site can stand in front of the hub: it gets nothing.
if (location.origin === args.hub) {
  const app: EvenKeelApp = {
    version: args.version,
    can: args.can,
    device: args.device,
    notify: (notification) => ipcRenderer.send('page:notify', notification),
    clear: (tags) => ipcRenderer.send('page:clear', tags),
    onAnswer: (listener) => void ipcRenderer.on('page:answer', (_event, answer: AppAnswer) => listener(answer)),
  }
  contextBridge.exposeInMainWorld('evenKeelApp', app)

  window.addEventListener('DOMContentLoaded', () => {
    const tell = () => ipcRenderer.send('page:language', document.documentElement.lang)
    tell()
    new MutationObserver(tell).observe(document.documentElement, { attributeFilter: ['lang'] })
  })
}
