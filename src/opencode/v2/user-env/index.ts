import { restoreUserXdg } from '../../user-env.js'
import { markLoaded } from '../loaded.js'

interface Context {
  options?: { loaded?: unknown }
  shell: { hook(name: 'create.before', run: (event: { env: Record<string, string | undefined> }) => void): Promise<unknown> }
}

/** `../../user-env-plugin.ts` for OpenCode 2, which loads a folder and calls `setup` of its default export. */
export default {
  id: 'even-keel.user-env',
  async setup(ctx: Context): Promise<void> {
    await ctx.shell.hook('create.before', (event) => restoreUserXdg(event.env))
    await markLoaded(ctx.options)
  },
}
