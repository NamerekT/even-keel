/**
 * The parameters of the page's sign-in window (BTN-2599): the page reads them (`web/src/signin/target.ts`), and a
 * notification's link is made of them. Not `signIn`, the screen that signs in to Even Keel itself. The window is open
 * while `agent`'s is there.
 */
export const SIGN_IN_PARAMS = { agent: 'signAgent', on: 'signOn', folder: 'signFolder', account: 'signAccount', way: 'signWay', sign: 'signBy' } as const

/** The accounts page with the window on a folder, `on` — the hub's or a machine elsewhere's id. */
export function signInPath(agent: string, folder: string, on = 'hub'): string {
  return `/accounts?${new URLSearchParams({ [SIGN_IN_PARAMS.agent]: agent, [SIGN_IN_PARAMS.on]: on, [SIGN_IN_PARAMS.folder]: folder })}`
}
