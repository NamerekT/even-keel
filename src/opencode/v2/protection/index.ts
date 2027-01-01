import { markLoaded } from '../loaded.js'

interface Evaluation {
  action: string
  resources: readonly string[]
  metadata?: Record<string, unknown>
  effect: string
  message?: string
}
interface Failure {
  status: 'completed' | 'error'
  error?: { message: string; error?: unknown }
}
interface Blocked {
  _tag?: string
  permission: string
  resources: readonly string[]
  reason?: string
}
interface Context {
  options: { bash: string[]; tools: string[]; loaded?: unknown }
  permission: { hook(name: 'evaluate', run: (event: Evaluation) => void): Promise<unknown> }
  tool: { hook(name: 'execute.after', run: (event: Failure) => void): Promise<unknown> }
}

/** OpenCode's own rule for a permission pattern (`util/wildcard.ts` of 2.6.7): a trailing ` *` also matches no argument. */
function matches(value: string, pattern: string): boolean {
  let source = pattern.replaceAll('\\', '/').replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')
  if (source.endsWith(' .*')) source = `${source.slice(0, -3)}( .*)?`
  return new RegExp(`^${source}$`, process.platform === 'win32' ? 'si' : 's').test(value.replaceAll('\\', '/'))
}

const NO_RETRY = 'Do not retry it in another spelling, through another shell or a script. If the task needs it, say so in your answer.'

/**
 * Protection under OpenCode 2. The denies in the config lose to an agent's own allows, which OpenCode appends after
 * them, so `permission.evaluate` refuses the same calls after every rule has been read. A shell call comes as its
 * subcommands. One OpenCode could not take apart (`eval` of a built string) comes whole, with the `reason`: no pattern
 * can be trusted on it, so it is refused, as OpenCode does itself while a deny is in reach. A literal `eval "…"` it takes
 * as an ordinary command, which no pattern sees into: there the push and delete groups are held by the `agent-bridge`
 * plugin, which reads the command's words.
 *
 * Where the config's deny stands, OpenCode refuses before `evaluate` is asked, and the model is told only
 * `Permission denied: shell`: `execute.after` puts the reason into that error.
 */
export default {
  id: 'even-keel.protection',
  async setup(ctx: Context): Promise<void> {
    const { bash, tools } = ctx.options
    const deny = (event: Evaluation, message: string) => {
      event.effect = 'deny'
      event.message = message
    }
    const refusal = (action: string, resources: readonly string[]): string | null => {
      const command = action === 'shell' ? resources.find((resource) => bash.some((pattern) => matches(resource, pattern))) : undefined
      if (command !== undefined) return `Even Keel's Protection of this project refuses the command: ${command}\n${NO_RETRY}`
      return tools.some((pattern) => matches(action, pattern)) ? `Even Keel's Protection of this project refuses the tool ${action}\n${NO_RETRY}` : null
    }
    await ctx.permission.hook('evaluate', (event) => {
      if (event.action === 'shell' && bash.length > 0 && typeof event.metadata?.reason === 'string') {
        return deny(event, `Even Keel's Protection cannot check this command (${event.metadata.reason}). Rewrite it without eval or other dynamic execution.`)
      }
      const message = refusal(event.action, event.resources)
      if (message !== null) deny(event, message)
    })
    await ctx.tool.hook('execute.after', (event) => {
      const blocked = event.status === 'error' ? (event.error?.error as Blocked | undefined) : undefined
      if (blocked?._tag !== 'Permission.BlockedError' || blocked.reason !== undefined) return
      const message = refusal(blocked.permission, blocked.resources)
      // The model is shown the message of the error inside, which is its `reason` when it has one.
      if (message !== null) blocked.reason = event.error!.message = message
    })
    await markLoaded(ctx.options)
  },
}
