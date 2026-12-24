import { markLoaded } from '../loaded.js'

interface Evaluation {
  action: string
  resources: readonly string[]
  metadata?: Record<string, unknown>
  effect: string
  message?: string
}
interface Context {
  options: { bash: string[]; tools: string[]; loaded?: unknown }
  permission: { hook(name: 'evaluate', run: (event: Evaluation) => void): Promise<unknown> }
}

/** OpenCode's own rule for a permission pattern (`util/wildcard.ts` of 2.6.7): a trailing ` *` also matches no argument. */
function matches(value: string, pattern: string): boolean {
  let source = pattern.replaceAll('\\', '/').replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')
  if (source.endsWith(' .*')) source = `${source.slice(0, -3)}( .*)?`
  return new RegExp(`^${source}$`, process.platform === 'win32' ? 'si' : 's').test(value.replaceAll('\\', '/'))
}

/**
 * Protection under OpenCode 2. The denies in the config lose to an agent's own allows, which OpenCode appends after
 * them, so this hook refuses the same calls after every rule has been read. A shell call comes as its subcommands. One
 * OpenCode could not take apart (`eval`) comes whole, with the `reason`: no pattern can be trusted on it, so it is
 * refused, as OpenCode does itself while a deny is in reach.
 */
export default {
  id: 'even-keel.protection',
  async setup(ctx: Context): Promise<void> {
    const { bash, tools } = ctx.options
    const deny = (event: Evaluation, message: string) => {
      event.effect = 'deny'
      event.message = message
    }
    await ctx.permission.hook('evaluate', (event) => {
      if (event.action === 'shell' && bash.length > 0) {
        if (typeof event.metadata?.reason === 'string') {
          return deny(event, `Even Keel's Protection cannot check this command (${event.metadata.reason}). Rewrite it without eval or other dynamic execution.`)
        }
        const command = event.resources.find((resource) => bash.some((pattern) => matches(resource, pattern)))
        if (command !== undefined) return deny(event, `Even Keel's Protection of this project refuses the command: ${command}`)
      }
      if (tools.some((pattern) => matches(event.action, pattern))) deny(event, `Even Keel's Protection of this project refuses the tool ${event.action}`)
    })
    await markLoaded(ctx.options)
  },
}
