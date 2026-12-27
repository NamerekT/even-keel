import { describe, expect, it, vi } from 'vitest'
import { SignIns, type FolderSignIn, type SignInSession } from './signins.js'

const REFUSED_AT = '2026-12-01T10:00:00.000Z'

function bench(options: { machine?: string } = {}) {
  let now = Date.parse('2026-12-01T10:05:00.000Z')
  const session: SignInSession = { sessionId: 's1', task: 'ABC-1', agent: 'claude', folder: 'work', apiErrorKind: 'auth', apiErrorAt: REFUSED_AT }
  const folder: FolderSignIn = { signedIn: false, signingIn: false }
  const goOn = vi.fn(async (_session: SignInSession, _restart: boolean) => true)
  const login = vi.fn(async (_machine: string | undefined, _agent: string, _account: string, _method?: string) => undefined)
  const waits = new SignIns({
    sessions: () => [session],
    machineOf: () => options.machine,
    folder: (_machine, account) => (account === 'work' ? folder : undefined),
    login,
    goOn,
    changed: () => undefined,
    log: () => undefined,
    now: () => new Date(now),
  })
  const tick = (ms: number) => {
    now += ms
  }
  const at = () => new Date(now).toISOString()
  /** The sign-in runs, then ends signed in. */
  const signIn = () => {
    folder.signingIn = true
    waits.check()
    folder.signingIn = false
    folder.signedIn = true
    waits.check()
  }
  return { waits, session, folder, goOn, login, tick, at, signIn }
}

describe('SignIns', () => {
  it('shows a card on a refused sign-in, with the folder and the machine of the session', () => {
    const { waits, session } = bench({ machine: 'pc' })
    expect(waits.cards()).toEqual([{ sessionId: 's1', phase: 'out', at: REFUSED_AT, account: 'work', agent: 'claude', machine: 'pc' }])
    session.apiErrorKind = 'limit'
    expect(waits.cards()).toEqual([])
  })

  it('starts the sign-in into the session folder on its machine and continues once it ran and the folder reads signed in', async () => {
    const { waits, goOn, login, signIn, session } = bench({ machine: 'pc' })
    await waits.arm('s1')
    expect(login).toHaveBeenCalledWith('pc', 'claude', 'work')
    expect(waits.cards()[0]).toMatchObject({ phase: 'waiting' })
    signIn()
    expect(goOn).toHaveBeenCalledTimes(1)
    expect(goOn).toHaveBeenCalledWith(session, false)
    expect(waits.cards()[0]).toMatchObject({ phase: 'continued' })
    waits.check()
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('signs in the way the card named (BTN-2601)', async () => {
    const { waits, login } = bench()
    await waits.arm('s1', 'copilot')
    expect(login).toHaveBeenCalledWith(undefined, 'claude', 'work', 'copilot')
  })

  it('does not continue on a folder that reads signed in before any sign-in ran', async () => {
    const { waits, goOn, folder } = bench()
    folder.signedIn = true
    await waits.arm('s1')
    waits.check()
    expect(goOn).not.toHaveBeenCalled()
  })

  it('keeps waiting after a cancelled sign-in, and "Don\'t continue" ends the wait', async () => {
    const { waits, goOn, folder } = bench()
    await waits.arm('s1')
    folder.signingIn = true
    waits.check()
    expect(waits.cards()[0]).toMatchObject({ phase: 'waiting', signingIn: true })
    folder.signingIn = false
    waits.check()
    expect(goOn).not.toHaveBeenCalled()
    expect(waits.cards()[0]).toMatchObject({ phase: 'waiting' })
    waits.cancel('s1')
    expect(waits.cards()[0]).toMatchObject({ phase: 'out' })
  })

  it('restarts the session once when its process refuses again, and gives up on a third refusal', async () => {
    const { waits, goOn, signIn, session, tick, at } = bench()
    await waits.arm('s1')
    signIn()
    tick(5_000)
    const again = at()
    session.apiErrorAt = again
    waits.check()
    expect(goOn).toHaveBeenLastCalledWith(session, true)
    // The card moves to the newest refusal: the one it stood on is an old line now.
    expect(waits.cards()[0]).toMatchObject({ phase: 'restarted', at: again })
    tick(5_000)
    session.apiErrorAt = at()
    waits.check()
    waits.check()
    expect(goOn).toHaveBeenCalledTimes(2)
    expect(waits.cards()[0]).toMatchObject({ phase: 'failed' })
  })

  it('takes a refusal after the session answered for a new one, with a card to sign in again', async () => {
    const { waits, goOn, signIn, session, tick, at } = bench()
    await waits.arm('s1')
    signIn()
    session.apiErrorKind = null
    waits.check()
    expect(waits.cards()).toEqual([{ sessionId: 's1', phase: 'continued', at: REFUSED_AT, account: 'work', agent: 'claude' }])
    tick(60_000)
    session.apiErrorKind = 'auth'
    session.apiErrorAt = at()
    waits.check()
    expect(goOn).toHaveBeenCalledTimes(1)
    expect(waits.cards()[0]).toMatchObject({ phase: 'out' })
  })

  it('fails the card when the continue does not reach the session', async () => {
    const { waits, goOn, signIn } = bench()
    goOn.mockResolvedValueOnce(false)
    await waits.arm('s1')
    signIn()
    await vi.waitFor(() => expect(waits.cards()[0]).toMatchObject({ phase: 'failed' }))
  })

  it('refuses to arm a session that is not on a refused sign-in', async () => {
    const { waits, session, login } = bench()
    session.apiErrorKind = 'limit'
    await expect(waits.arm('s1')).rejects.toMatchObject({ notice: { code: 'signIn.notOut' } })
    expect(login).not.toHaveBeenCalled()
  })

  it.each(['token', 'key'] as const)('starts no browser sign-in into a folder on a %s, and continues once that is replaced there', async (way) => {
    const { waits, folder, login, goOn, session } = bench({ machine: 'pc' })
    folder.way = way
    folder.signedIn = true
    expect(waits.cards()[0]).toMatchObject({ phase: 'out', way })
    await waits.arm('s1')
    waits.check()
    expect(login).not.toHaveBeenCalled()
    expect(goOn).not.toHaveBeenCalled()
    expect(waits.cards()[0]).toMatchObject({ phase: 'waiting', way })
    waits.replaced(undefined, 'work')
    waits.replaced('pc', 'spare')
    expect(goOn).not.toHaveBeenCalled()
    waits.replaced('pc', 'work')
    waits.replaced('pc', 'work')
    expect(goOn).toHaveBeenCalledTimes(1)
    expect(goOn).toHaveBeenCalledWith(session, false)
    expect(waits.cards()[0]).toMatchObject({ phase: 'continued' })
  })

  it('sends nothing on a replacement no card was pressed for', () => {
    const { waits, folder, goOn } = bench()
    folder.way = 'key'
    waits.replaced(undefined, 'work')
    expect(goOn).not.toHaveBeenCalled()
  })

  it('refuses to arm a folder whose key is not replaced from Even Keel', async () => {
    const { waits, folder, login } = bench()
    folder.way = 'outside'
    await expect(waits.arm('s1')).rejects.toMatchObject({ notice: { code: 'account.keyNotHeld' } })
    expect(login).not.toHaveBeenCalled()
    expect(waits.cards()[0]).toMatchObject({ phase: 'out', way: 'outside' })
  })

  it('forgets the wait of a session no longer shown', async () => {
    const sessions: SignInSession[] = [{ sessionId: 's1', task: 'chat-1', agent: 'claude', folder: 'work', apiErrorKind: 'auth', apiErrorAt: REFUSED_AT }]
    const waits = new SignIns({
      sessions: () => sessions,
      machineOf: () => undefined,
      folder: () => ({ signedIn: false, signingIn: false }),
      login: async () => undefined,
      goOn: async () => true,
      changed: () => undefined,
      log: () => undefined,
      now: () => new Date(),
    })
    await waits.arm('s1')
    sessions.length = 0
    waits.check()
    sessions.push({ sessionId: 's1', task: 'chat-1', agent: 'claude', folder: 'work', apiErrorKind: 'auth', apiErrorAt: REFUSED_AT })
    expect(waits.cards()[0]).toMatchObject({ phase: 'out' })
  })
})
