/** Wrong owner keys one address may offer in `KEY_TRIES_MS`. */
export const ADDRESS_KEY_TRIES = 10
/** Wrong owner keys from every address together in `KEY_TRIES_MS`: new addresses do not buy a fresh window. */
export const HUB_KEY_TRIES = 50
export const KEY_TRIES_MS = 15 * 60_000
const KEPT = 1000

interface Window {
  start: number
  count: number
}

/**
 * The owner key's wrong tries (BTN-1853, `docs/web/sign-in.md`): the sign-in form, `?token=` and `Authorization: Bearer`
 * share it. Only a wrong key counts; past either limit the key is refused, right or wrong, until that window ends, while
 * passkeys and devices signed in already go on. Held in memory: a restart starts afresh.
 */
export class KeyTries {
  private readonly addresses = new Map<string, Window>()
  private hub: Window | undefined
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(options: { now?: () => number; log?: (line: string) => void } = {}) {
    this.now = options.now ?? Date.now
    this.log = options.log ?? ((line) => console.warn(line))
  }

  /** Milliseconds until this address may offer the key again; `0` — now. */
  wait(address: string): number {
    const now = this.now()
    return Math.max(waitOf(this.addresses.get(address), ADDRESS_KEY_TRIES, now), waitOf(this.hub, HUB_KEY_TRIES, now))
  }

  /** A wrong key from this address. */
  failed(address: string): void {
    const now = this.now()
    if (this.addresses.size > KEPT) {
      for (const [each, window] of this.addresses) if (!live(window, now)) this.addresses.delete(each)
    }
    const own = counted(this.addresses.get(address), now)
    this.addresses.set(address, own)
    this.hub = counted(this.hub, now)
    const minutes = KEY_TRIES_MS / 60_000
    if (own.count === ADDRESS_KEY_TRIES) {
      this.log(`access: ${own.count} wrong owner keys from ${printable(address)} in ${minutes} min; the key is refused from it for the rest of that time`)
    }
    if (this.hub.count === HUB_KEY_TRIES) {
      this.log(`access: ${this.hub.count} wrong owner keys from every address together in ${minutes} min, the last from ${printable(address)}; the key is refused from all for the rest of that time`)
    }
  }
}

function live(window: Window | undefined, now: number): window is Window {
  return window !== undefined && now - window.start < KEY_TRIES_MS
}

function counted(window: Window | undefined, now: number): Window {
  if (!live(window, now)) return { start: now, count: 1 }
  window.count++
  return window
}

function waitOf(window: Window | undefined, limit: number, now: number): number {
  return live(window, now) && window.count >= limit ? window.start + KEY_TRIES_MS - now : 0
}

/** An address a proxy's header brought may hold anything: the log gets only what an address is made of. */
function printable(address: string): string {
  return address.slice(0, 64).replace(/[^0-9A-Za-z:.%_-]/g, '?')
}
