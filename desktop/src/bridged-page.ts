import type { WebContents } from 'electron'
import type { BridgedPage } from '../../src/browser/bridge.js'

type Params = Record<string, unknown>

export interface PageHooks {
  /** Before the browser gets a command of the agent's code; `session` — none for that of the page itself. */
  before?(method: string, params: Params, session?: string): Promise<void> | void
  after?(method: string, params: Params, session?: string): void
  close(): void
}

/** A page of the app as the bridge takes it: through its own debugger, which knows no other page. */
export function bridgedPage(contents: WebContents, hooks: PageHooks): BridgedPage {
  const { debugger: way } = contents
  way.attach('1.3')
  // A step's focus and its keys must not need the system's focus: that one stays where the person types.
  void way.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
  return {
    send: async (method, params = {}, session) => {
      const waits = hooks.before?.(method, params, session)
      if (waits !== undefined) await waits
      // Let go in the very turn it is announced, a frame of another site stays held for ever, and its page never loads.
      if (method === 'Runtime.runIfWaitingForDebugger') await new Promise(setImmediate)
      try {
        return (await way.sendCommand(method, params, session)) as unknown
      } finally {
        hooks.after?.(method, params, session)
      }
    },
    listen: (on) => void way.on('message', (_event, method: string, params: Params, session: string) => on(method, params, session === '' ? undefined : session)),
    close: hooks.close,
  }
}
