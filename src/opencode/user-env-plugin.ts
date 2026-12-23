import { restoreUserXdg } from './user-env.js'

/**
 * OpenCode 1.x loads this module inside its process. Only the plugin factory may be exported. Its `shell.env` hook gives
 * every command of the session (`bash`, `!`, a terminal) the user's XDG folders back, so git, `gh` and the rest read
 * the user's config, not the account's (BTN-1858).
 */
export const server = async () => ({
  async 'shell.env'(_input: { cwd: string }, output: { env: Record<string, string | undefined> }): Promise<void> {
    restoreUserXdg(output.env)
  },
})
