import { describe, expect, it, vi } from 'vitest'
import { SignIns, type FolderSignIn, type SignInSession } from './signins.js'

const REFUSED_AT = '2026-12-01T10:00:00.000Z'

function bench(options: { machine?: string } = {}) {
  let now = Date.parse('2026-12-01T10:05:00.000Z')
  const session: SignInSession = { sessionId: 's1', task: 'ABC-1', agent: 'claude', folder: 'work', apiErrorKind: 'auth', apiErrorAt: REFUSED_AT }
  const folder: FolderSignIn = { signedIn: false, signingIn: false }
  const goOn = vi.fn(async (_session: SignInSession, _restart: boolean) => true)
  const waits = new SignIns({
    sessions: () => [session],
    machineOf: () => options.machine,
    folder: (_machine, account) => (account === 'work' ? folder : undefined),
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
  return { waits, session, folder, goOn, tick, at, signIn }
}

describe('SignIns', () => {
  it('shows a card on a refused sign-in, with the folder and the machine of the session', () => {
    const { waits, session } = bench({ machine: 'pc' })
    expect(waits.cards()).toEqual([{ sessionId: 's1', phase: 'out', at: REFUSED_AT, account: 'work', agent: 'claude', machine: 'pc' }])
    session.apiErrorKind = 'limit'
    expect(waits.cards()).toEqual([])
  })

  it('waits after the press and continues once a sign-in into the folder ran and it reads signed in', () => {
    const { waits, goOn, signIn, session } = bench({ machine: 'pc' })
    waits.arm('s1')
    expect(waits.cards()[0]).toMatchObject({ phase: 'waiting' })
    signIn()
    expect(goOn).toHaveBeenCalledTimes(1)
    expect(goOn).toHaveBeenCalledWith(session, false)
    expect(waits.cards()[0]).toMatchObject({ phase: 'continued' })
    waits.check()
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('does not continue on a folder that reads signed in before any sign-in ran', () => {
    const { waits, goOn, folder } = bench()
    folder.signedIn = true
    waits.arm('s1')
    waits.check()
    expect(goOn).not.toHaveBeenCalled()
  })

  it('does not continue a folder on a token after a full sign-in into it was cancelled, and does after one that passed (BTN-2599)', () => {
    const { waits, goOn, folder } = bench()
    folder.way = 'token'
    folder.signedIn = true
    waits.arm('s1')
    folder.signingIn = true
    waits.check()
    folder.signingIn = false
    waits.check()
    expect(goOn).not.toHaveBeenCalled()
    folder.signingIn = true
    waits.check()
    folder.signingIn = false
    delete folder.way
    waits.check()
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('continues once a long token is put into a subscription folder, which runs no sign-in (BTN-2599)', () => {
    const { waits, goOn, folder, session } = bench({ machine: 'pc' })
    waits.arm('s1')
    folder.way = 'token'
    folder.signedIn = true
    waits.check()
    expect(goOn).toHaveBeenCalledWith(session, false)
  })

  it('continues once a token issued in the place of a refused one is kept, not on a cancelled run (BTN-2562)', () => {
    const { waits, goOn, folder, session, signIn } = bench()
    folder.way = 'token'
    waits.arm('s1')
    folder.signingIn = true
    waits.check()
    folder.signingIn = false
    waits.check()
    expect(goOn).not.toHaveBeenCalled()
    signIn()
    expect(goOn).toHaveBeenCalledWith(session, false)
  })

  it('keeps waiting after a cancelled sign-in, and "Don\'t continue" ends the wait', () => {
    const { waits, goOn, folder } = bench()
    waits.arm('s1')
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

  it('restarts the session once when its process refuses again, and gives up on a third refusal', () => {
    const { waits, goOn, signIn, session, tick, at } = bench()
    waits.arm('s1')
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

  it.each(['codex', 'copilot', 'opencode'])('sends %s no second continue: its every turn is a process of its own (BTN-2719)', (agent) => {
    const { waits, goOn, signIn, session, tick, at } = bench()
    session.agent = agent
    waits.arm('s1')
    signIn()
    tick(5_000)
    session.apiErrorAt = at()
    waits.check()
    expect(goOn).toHaveBeenCalledTimes(1)
    expect(waits.cards()[0]).toMatchObject({ phase: 'out' })
  })

  it('takes a refusal after the session answered for a new one, with a card to sign in again', () => {
    const { waits, goOn, signIn, session, tick, at } = bench()
    waits.arm('s1')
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
    waits.arm('s1')
    signIn()
    await vi.waitFor(() => expect(waits.cards()[0]).toMatchObject({ phase: 'failed' }))
  })

  it('refuses to arm a session that is not on a refused sign-in', () => {
    const { waits, session } = bench()
    session.apiErrorKind = 'limit'
    expect(() => waits.arm('s1')).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'signIn.notOut' }) }))
  })

  it.each(['token', 'key'] as const)('continues a folder on a %s once that is replaced there', (way) => {
    const { waits, folder, goOn, session } = bench({ machine: 'pc' })
    folder.way = way
    folder.signedIn = true
    expect(waits.cards()[0]).toMatchObject({ phase: 'out', way })
    waits.arm('s1')
    waits.check()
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

  it('refuses to arm a folder whose key is not replaced from Even Keel', () => {
    const { waits, folder } = bench()
    folder.way = 'outside'
    expect(() => waits.arm('s1')).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'account.keyNotHeld' }) }))
    expect(waits.cards()[0]).toMatchObject({ phase: 'out', way: 'outside' })
  })

  it('forgets the wait of a session no longer shown', () => {
    const sessions: SignInSession[] = [{ sessionId: 's1', task: 'chat-1', agent: 'claude', folder: 'work', apiErrorKind: 'auth', apiErrorAt: REFUSED_AT }]
    const waits = new SignIns({
      sessions: () => sessions,
      machineOf: () => undefined,
      folder: () => ({ signedIn: false, signingIn: false }),
      goOn: async () => true,
      changed: () => undefined,
      log: () => undefined,
      now: () => new Date(),
    })
    waits.arm('s1')
    sessions.length = 0
    waits.check()
    sessions.push({ sessionId: 's1', task: 'chat-1', agent: 'claude', folder: 'work', apiErrorKind: 'auth', apiErrorAt: REFUSED_AT })
    expect(waits.cards()[0]).toMatchObject({ phase: 'out' })
  })
})
