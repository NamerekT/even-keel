/** `home.ts`' `USER_XDG`, repeated: the plugin imports nothing of the service. */
const USER_XDG = 'EVEN_KEEL_USER_XDG'

/**
 * OpenCode loads this module inside its process. Only the plugin factory may be exported. Its `shell.env` hook gives
 * every command of the session (`bash`, `!`, a terminal) the user's XDG folders back from `EVEN_KEEL_USER_XDG`
 * (`openCodeEnv`), so git, `gh` and the rest read the user's config, not the account's (BTN-1858). A folder the user
 * had not set is dropped from the command's environment: OpenCode's spawn leaves out a name whose value is undefined.
 */
export const server = async () => ({
  async 'shell.env'(_input: { cwd: string }, output: { env: Record<string, string | undefined> }): Promise<void> {
    const text = process.env[USER_XDG]
    if (text === undefined || text === '') return
    let saved: unknown
    try {
      saved = JSON.parse(text)
    } catch {
      return
    }
    if (typeof saved !== 'object' || saved === null) return
    for (const [name, value] of Object.entries(saved)) output.env[name] = typeof value === 'string' ? value : undefined
    output.env[USER_XDG] = undefined
  },
})
