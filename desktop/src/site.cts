// The preload of every site's page and frame in the app's tabs, there only while the person holds back the window of a
// passkey (`SiteSessions.passkeys`). It gives the site nothing: it only makes the browser's answer about passkeys true
// (docs/desktop/tabs.md, "What a site may do").
import { contextBridge } from 'electron'

type Call = (this: unknown, ...args: unknown[]) => unknown

/**
 * Electron says it can do a quiet request of a passkey (`mediation: 'conditional'`), the hint in the login field, and
 * opens the system's window at once instead. Runs in the site's own world, so it may use nothing from outside itself.
 */
function noQuietPasskeys(): void {
  // Neither is there without HTTPS.
  if (typeof PublicKeyCredential === 'undefined' || typeof CredentialsContainer === 'undefined') return
  const replace = (owner: object, name: string, apply: (native: Call, self: unknown, args: unknown[]) => unknown) => {
    const own = Object.getOwnPropertyDescriptor(owner, name)
    if (typeof own?.value === 'function') Object.defineProperty(owner, name, { ...own, value: new Proxy(own.value as Call, { apply }) })
  }
  replace(PublicKeyCredential, 'isConditionalMediationAvailable', () => Promise.resolve(false))
  replace(PublicKeyCredential, 'getClientCapabilities', async (native, self, args) => ({ ...((await Reflect.apply(native, self, args)) as object), conditionalGet: false }))
  replace(CredentialsContainer.prototype, 'get', (native, self, args) => {
    const asked = args[0] as CredentialRequestOptions | undefined
    if (asked?.mediation !== 'conditional') return Reflect.apply(native, self, args)
    // As in a browser where nobody has picked the hint.
    return new Promise((_given, refuse) => {
      const { signal } = asked
      if (signal?.aborted) return refuse(signal.reason)
      signal?.addEventListener('abort', () => refuse(signal.reason), { once: true })
    })
  })
}

contextBridge.executeInMainWorld({ func: noQuietPasskeys })
