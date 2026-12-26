import type { ServerDeps } from './server-control.js'

type OptionalKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T]
export type OptionalDeps = Required<Pick<ServerDeps, OptionalKeys<ServerDeps>>>

/**
 * Every optional dependency of the server, as the service passes them: with one left out, the branch behind it never
 * runs in a test and may take requests meant for another route (BTN-2297). A call is written to `calls` as
 * `<dependency>.<method>` and answers nothing. The type check fails on a new optional dependency without a stub here.
 * A test of an absent one passes it as `undefined`.
 */
export function optionalDeps(calls: unknown[][]): OptionalDeps {
  const call = <T>(name: string, answer?: unknown) =>
    ((...args: unknown[]) => {
      calls.push([name, ...args])
      return answer
    }) as T
  const all = <T extends object>(name: string) => new Proxy({} as T, { get: (_target, method) => call(`${name}.${String(method)}`) })
  return {
    access: all('access'),
    cli: all('cli'),
    hulyClient: all('hulyClient'),
    backup: all('backup'),
    // Asked only for a person who does not own the hub: nothing is of any project here.
    places: { task: async () => [], session: async () => [], chat: async () => [], secret: async () => [], consent: async () => [] },
    configConflicts: all('configConflicts'),
    machines: all('machines'),
    machineAccounts: all('machineAccounts'),
    machineRequests: all('machineRequests'),
    pool: all('pool'),
    machinePage: all('machinePage'),
    machineCards: call('machineCards'),
    git: all('git'),
    jobs: all('jobs'),
    demo: all('demo'),
    // Before every command and query: not written down, or it would stand in every test's `calls`.
    catchUp: async () => {},
    stateDb: all('stateDb'),
    builtin: all('builtin'),
    builtinExports: all('builtinExports'),
    builtinImports: all('builtinImports'),
    chats: all('chats'),
    chatMenu: call('chatMenu'),
    dictation: all('dictation'),
    dictationLive: all('dictationLive'),
    dictationSetup: all('dictationSetup'),
    history: all('history'),
    tabs: all('tabs'),
    apps: all('apps'),
    secretUse: call('secretUse', Promise.resolve({ status: 200, body: { value: 'fake-secret' } })),
    mailReceipt: call('mailReceipt', false),
    mailContext: () => null,
    inboxWanted: () => false,
    inbox: call('inbox', false),
    testRun: call('testRun', Promise.resolve(null)),
    unshownPages: call('unshownPages', Promise.resolve([])),
    usual: call('usual'),
    checks: call('checks'),
    leaks: all('leaks'),
    siteOffers: all('siteOffers'),
    notify: all('notify'),
    reports: all('reports'),
    badge: (project, theme, still) => (project === 'p 1' ? `<svg data-theme="${theme}"${still ? ' data-still=""' : ''}/>` : undefined),
  }
}
