import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModelList } from '../agent/contract.js'
import { killTree } from '../agent/process.js'

export interface AcpRun {
  bin: string
  env: NodeJS.ProcessEnv
  /** The folder the probe session is opened in, and `COPILOT_HOME`, where its leftovers are removed from. */
  cwd: string
  home: string
  timeoutMs: number
}

/**
 * The list of a `session/new` answer: `models.availableModels[].modelId`. A session opened with no `models` at all is a
 * plan without a choice (Copilot Free, BTN-2856): it runs `auto` only. An empty or malformed list says nothing, so it is
 * not complete.
 */
export function modelListOfAcp(answer: unknown): ModelList {
  const { sessionId, models } = (answer ?? {}) as { sessionId?: unknown; models?: unknown }
  if (typeof sessionId === 'string' && models === undefined) return { models: ['auto'], complete: true }
  const available = (models as { availableModels?: unknown } | null | undefined)?.availableModels
  const ids = Array.isArray(available)
    ? available.map((entry: unknown) => (entry as { modelId?: unknown } | null)?.modelId).filter((id): id is string => typeof id === 'string' && id !== '')
    : []
  const models_ = [...new Set(ids)]
  return { models: models_, complete: models_.length > 0 }
}

/**
 * The models of the account's plan: `copilot --acp` (Agent Client Protocol, JSON lines) answers `session/new` with them
 * and takes no model turn, so no credit is spent. The process is killed once it has answered, and the probe session's
 * folder in `session-state/` goes with it, so the sessions' monitor never meets it (BTN-1957).
 */
export function readCopilotModels({ bin, env, cwd, home, timeoutMs }: AcpRun): Promise<ModelList> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['--acp', '--no-auto-update'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    let buffer = ''
    let settled = false
    const send = (id: number, method: string, params: unknown) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    const finish = (error: Error | null, list?: ModelList, session?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (child.pid !== undefined) void killTree(child.pid)
      const clean = session === undefined ? Promise.resolve() : rm(join(home, 'session-state', session), { recursive: true, force: true })
      void clean.catch(() => {}).then(() => (error === null ? resolve(list!) : reject(error)))
    }
    const timer = setTimeout(() => finish(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs)
    child.on('error', (error) => finish(error))
    child.on('close', (code) => finish(new Error(`exited with ${code} before listing models`)))
    child.stdin.on('error', () => {})
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const line = buffer.slice(0, at).trim()
        buffer = buffer.slice(at + 1)
        const reply = parse(line)
        if (reply === undefined) continue
        if (reply.id === 1) {
          if (reply.error !== undefined) return finish(new Error('initialize was refused'))
          send(2, 'session/new', { cwd, mcpServers: [] })
        } else if (reply.id === 2) {
          // The CLI's own words: they tell Copilot turned off from another failure.
          if (reply.error !== undefined) return finish(new Error(`session/new was refused: ${JSON.stringify(reply.error).slice(0, 300)}`))
          const result = reply.result as { sessionId?: unknown; models?: unknown } | undefined
          return finish(null, modelListOfAcp(result), typeof result?.sessionId === 'string' && /^[\w-]+$/.test(result.sessionId) ? result.sessionId : undefined)
        }
      }
    })
    send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} })
  })
}

function parse(line: string): { id?: unknown; error?: unknown; result?: unknown } | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null ? value : undefined
  } catch {
    return undefined
  }
}
