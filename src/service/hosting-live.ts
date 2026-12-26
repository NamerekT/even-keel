import { createServer } from 'node:http'
import { ConfigStore } from '../config-store.js'
import { listenOf } from '../config.js'
import { guardToken } from '../guard.js'
import { englishOf, notice, noticeOf } from '../notice/notice.js'
import type { HostingContext } from './hosting.js'

export function applyGuard(ctx: HostingContext): void {
  let next: string | null
  try {
    next = guardToken(process.env, listenOf(process.env).host)
  } catch (error) {
    console.error(`guard: ${englishOf(noticeOf(error))}; the previous token stays`)
    return
  }
  if (next === ctx.token) return
  ctx.token = next
  console.log(next === null ? 'guard: no token now' : 'guard: the token changed, open pages are asked for it again')
  // The devices that came in with the old key go; the passkeys' stay.
  ctx.access.book.keyIs(next).then(
    (count) => count > 0 && console.log(`guard: ${count} device(s) signed in with the old key signed out`),
    (error: unknown) => console.error(`guard: the devices of the old key not signed out: ${englishOf(noticeOf(error))}`),
  )
  ctx.hub.closeAll()
}

export async function rebind(ctx: HostingContext): Promise<void> {
  let next: { host: string; port: number }
  try {
    next = listenOf(process.env)
  } catch (error) {
    ctx.listenError = noticeOf(error)
    console.error(`server: ${englishOf(ctx.listenError)}; staying on http://${ctx.listen.host}:${ctx.listen.port}`)
    return
  }
  if (next.host === ctx.listen.host && next.port === ctx.listen.port) {
    ctx.listenError = null
    return
  }
  const moved = createServer()
  for (const listener of ctx.server.listeners('request')) moved.on('request', listener as (...args: unknown[]) => void)
  try {
    await new Promise<void>((resolve, reject) => {
      moved.once('error', reject)
      moved.listen(next.port, next.host, () => resolve())
    })
  } catch (error) {
    ctx.listenError = notice('server.rebindFailed', { address: `${next.host}:${next.port}`, current: `${ctx.listen.host}:${ctx.listen.port}` }, { detail: (error as Error).message })
    console.error(englishOf(ctx.listenError))
    return
  }
  const old = ctx.server
  ctx.server = moved
  ctx.listen = next
  ctx.listenError = null
  ctx.hub.closeAll()
  old.close()
  old.closeAllConnections()
  console.log(`even-keel listening on http://${ctx.listen.host}:${ctx.listen.port}, moved from the previous address`)
  // A `--bg` daemon gives its sessions the environment it started with, the old `EVEN_KEEL_URL` too (BTN-817).
  for (const home of ctx.homes.list()) if (ctx.agentOf(home).stopDaemon !== undefined) void ctx.daemons.expire(home)
}

export async function wireConfigStore(ctx: HostingContext): Promise<ConfigStore> {
  return await ConfigStore.open({
    db: ctx.db,
    writes: ctx.writes,
    intervalMs: ctx.CONFIG_POLL_MS,
    warn: (message) => console.warn(message),
    refusals: () => ctx.modelNames,
    onChange: (before) => {
      if (before !== ctx.configStore.current) ctx.projectsChanged(before)
      ctx.dispatcher.setUnattended(ctx.configStore.current.unattended)
      ctx.dispatcher.setTrimTools(ctx.configStore.current.trimTools)
      for (const [project, tasks] of ctx.tasksByProject) ctx.dispatcher.setTasks(project, tasks)
      ctx.dispatcher.check()
      ctx.machineLink.browserRules()
      ctx.updates.configChanged()
      void ctx.applyTally()
      void ctx.machineLink.network.apply()
      void ctx.memory.apply()
      ctx.eventLog.settingsSeen(ctx.configStore.raw())
      ctx.hub.broadcastSoon('state', ctx.getState)
    },
  })
}
