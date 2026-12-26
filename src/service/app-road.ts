import type { AppAnswer, AppAsk, AppMove, AppRules } from '../browser/app-call.js'
import { asksOf } from '../browser/asks.js'
import type { ConsentAnswer, ConsentCard } from '../browser/consents.js'
import type { BrowserRoadDeps } from '../browser/road.js'
import { DEFAULT_RISKY } from '../browser/risky.js'
import { secretAnswerOf } from '../browser/secret-answer.js'
import { listenOf } from '../config.js'
import { machinesPortOf } from '../link/address.js'
import type { MachineEnd } from '../link/machine.js'
import type { McpAnswer, McpRequest } from '../link/protocol.js'
import { mintRunKey } from '../secret-requests/run-key.js'
import { useSecret, type SecretUseDeps } from '../secret-requests/use.js'
import { appKey, Apps, type AppsDeps } from './apps.js'
import type { ServiceContext } from '../service.js'
import { keelUrls } from './machine-packages.js'

/** The path of a call to a tab in the desktop app, beside the gateway's own (BTN-2365, `docs/browser/app.md`). */
const APP_PATH = /^\/browser-app\/([^/]+)$/

/** The project whose session's call the path carries; `undefined` — it is another path. */
export const appProjectOf = (pathname: string): string | undefined => {
  const found = APP_PATH.exec(pathname)?.[1]
  return found === undefined ? undefined : decodeURIComponent(found)
}

/** The machine's end: its calls go to the hub by the road of the gateway, which knows the machine and its projects. */
export function appsOverLink(end: Pick<MachineEnd, 'mcp'>): BrowserRoadDeps['app'] {
  return async (ask) => {
    const answer = await end.mcp({
      path: `/browser-app/${encodeURIComponent(ask.scope.project ?? '')}`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ask),
    })
    if (answer === undefined || answer.status >= 500) return undefined
    return answer.status === 200 ? (JSON.parse(answer.body) as AppAnswer) : { at: 'machine', why: 'away', tabs: [] }
  }
}

/** The hub's end of `appsOverLink`: the project of the path is the one the machine was let into. */
export async function answerOfApps(apps: Pick<Apps, 'call' | 'move'>, machine: string, project: string, { body }: McpRequest): Promise<McpAnswer> {
  const refused = (status: number): McpAnswer => ({ status, headers: {}, body: '' })
  let ask: AppAsk | AppMove
  try {
    ask = JSON.parse(body ?? '') as AppAsk | AppMove
  } catch {
    return refused(400)
  }
  if (ask?.scope?.project !== project) return refused(403)
  const answer = await ('left' in ask ? apps.move(machine, ask) : apps.call(machine, ask))
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(answer) }
}

type AppsContext = Pick<ServiceContext, 'access' | 'configStore' | 'dispatcher' | 'keptSecrets' | 'listen' | 'runKeySecret' | 'stateChanged'>

export function wireApps(ctx: AppsContext, used: SecretUseDeps['used'], works: AppsDeps['works'], log: (line: string) => void, downloads: AppsDeps['downloads']): Apps {
  return new Apps({
    rulesOf: (project): AppRules => {
      const config = ctx.configStore.current
      return {
        rules: config.settings[project]?.browser ?? { own: [], allowed: [] },
        asks: asksOf(config),
        askForeign: config.browserAskForeign === true,
        risky: config.browserRisky ?? DEFAULT_RISKY,
        unattended: ctx.dispatcher.state.unattended,
        closed: keelUrls(config, [ctx.listen.port, listenOf(process.env).port, machinesPortOf(process.env)]),
      }
    },
    // Without a device it is the owner key or this machine: the hub's owner.
    may: async (device, project) => device === undefined || ctx.access.book.mayWork(device, project),
    same: (device, viewer) => {
      const { book } = ctx.access
      const person = book.personOf(device)
      return person !== undefined && person === book.personOf(viewer)
    },
    works,
    secret: async ({ project, task, chat, name, origin }) => {
      const { status, body } = await useSecret({ secret: ctx.runKeySecret, kept: ctx.keptSecrets, used }, { key: mintRunKey(ctx.runKeySecret, { project, task, chat }), name, origin })
      return secretAnswerOf(status, body, origin)
    },
    changed: () => ctx.stateChanged(),
    downloads,
    log,
  })
}

const APP = appKey('')

/** The apps' cards beside the machines'. */
export const appCards = (apps: Pick<Apps, 'cards'>): Array<[string, ConsentCard[]]> => apps.cards().map(([app, cards]) => [appKey(app), cards])

/** Answers a card of `appCards`; `false` — the key is a machine's. */
export function answerApp(apps: Pick<Apps, 'answer'>, key: string, id: string, answer: ConsentAnswer): boolean {
  if (!key.startsWith(APP)) return false
  apps.answer(key.slice(APP.length), id, answer)
  return true
}
