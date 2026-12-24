/** `home.ts`' `USER_XDG`, repeated: the plugins import nothing of the service. */
const USER_XDG = 'EVEN_KEEL_USER_XDG'

/**
 * Gives a session command's environment the user's XDG folders back from `EVEN_KEEL_USER_XDG` (`openCodeEnv`), for the
 * `user-env` plugin of both OpenCode versions. A folder the user had not set is dropped from the environment:
 * OpenCode's spawn leaves out a name whose value is undefined.
 */
export function restoreUserXdg(env: Record<string, string | undefined>): void {
  const text = process.env[USER_XDG]
  if (text === undefined || text === '') return
  let saved: unknown
  try {
    saved = JSON.parse(text)
  } catch {
    return
  }
  if (typeof saved !== 'object' || saved === null) return
  for (const [name, value] of Object.entries(saved)) env[name] = typeof value === 'string' ? value : undefined
  env[USER_XDG] = undefined
}
