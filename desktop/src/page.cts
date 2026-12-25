// The preload of the hub's page: `window.evenKeelApp` (web/src/desktop/bridge.d.ts). Sandboxed: nothing but `electron` can be
// required, the other imports are types. Every message is checked again by the app (`main.ts`).
import { contextBridge, ipcRenderer } from 'electron'
import type { AppAnswer, AppTabNews, EvenKeelApp } from '../../web/src/desktop/bridge.js'
import type { AgentAsk, HubPageArgs, TabsAsk } from './channels.js'

const PREFIX = '--even-keel-page='
const args = JSON.parse(atob(process.argv.find((each) => each.startsWith(PREFIX))!.slice(PREFIX.length))) as HubPageArgs

// A sign-in of another site can stand in front of the hub: it gets nothing.
if (location.origin === args.hub) {
  const tabs = (ask: TabsAsk) => ipcRenderer.send('page:tabs', ask)
  const agent = (ask: AgentAsk) => ipcRenderer.send('page:agent', ask)
  const app: EvenKeelApp = {
    version: args.version,
    can: args.can,
    device: args.device,
    notify: (notification) => ipcRenderer.send('page:notify', notification),
    clear: (tags) => ipcRenderer.send('page:clear', tags),
    onAnswer: (listener) => void ipcRenderer.on('page:answer', (_event, answer: AppAnswer) => listener(answer)),
    tabs: {
      open: (tab) => tabs({ do: 'open', tab }),
      input: (id, input) => tabs({ do: 'input', id, input }),
      place: (id, box) => tabs({ do: 'place', id, box }),
      cover: (cover) => tabs({ do: 'cover', cover }),
      draw: (id, marks, under) => tabs({ do: 'draw', id, marks, under }),
      close: (id) => tabs({ do: 'close', id }),
      save: (id, file) => tabs({ do: 'save', id, file }),
      signOut: (project) => ipcRenderer.invoke('page:tabs-sign-out', project),
      onNews: (listener) => void ipcRenderer.on('page:tabs-news', (_event, id: string, news: AppTabNews) => listener(id, news)),
    },
    agentTabs: {
      id: args.app,
      chats: (chats) => agent({ do: 'chats', chats }),
      onList: (listener) => {
        ipcRenderer.on('page:agent-list', (_event, ids: string[]) => listener(ids))
        agent({ do: 'list' })
      },
    },
    theme: (choice) => ipcRenderer.send('page:theme', choice),
  }
  contextBridge.exposeInMainWorld('evenKeelApp', app)

  window.addEventListener('DOMContentLoaded', () => {
    const tell = () => ipcRenderer.send('page:language', document.documentElement.lang)
    tell()
    new MutationObserver(tell).observe(document.documentElement, { attributeFilter: ['lang'] })
  })
}
