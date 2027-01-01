import { join, posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import { moveCommands, OpenCodeUpgrade, openCodeNpmState, personalDatabase, type NpmPlace, type OpenCodeUpgradeOptions } from './upgrade.js'

const PREFIX = '/opt/node'
const MANIFEST = posix.join(PREFIX, 'lib', 'node_modules', 'opencode-ai', 'package.json')

const place = (over: Partial<NpmPlace> = {}): NpmPlace => ({
  env: { npm_config_prefix: PREFIX },
  execPath: '/opt/node/bin/node',
  platform: 'linux',
  container: false,
  writable: () => true,
  read: (file) => (file === MANIFEST ? '{"version":"1.19.6"}' : undefined),
  ...over,
})

describe('what npm of this machine holds', () => {
  it('gives the version of 1.x it installed', () => {
    expect(openCodeNpmState(place())).toEqual({ version: '1.19.6' })
  })

  it.each([
    ['EVEN_KEEL_OPENCODE_BIN is set', { env: { npm_config_prefix: PREFIX, EVEN_KEEL_OPENCODE_BIN: '/x/opencode' } }, 'bin'],
    ['npm did not install it', { read: () => undefined }, 'notNpm'],
    ['npm holds another major', { read: () => '{"version":"2.6.7"}' }, 'notNpm'],
    ['the folder of npm takes no write', { writable: () => false }, 'notWritable'],
    ['it runs in a container', { container: true }, 'notWritable'],
  ] as const)('cannot move by itself when %s', (_what, over, blocker) => {
    expect(openCodeNpmState(place(over))).toEqual({ blocker })
  })
})

it("finds the person's own database outside the account folders", () => {
  expect(personalDatabase({}, '/home/user')).toBe(join('/home/user', '.local', 'share', 'opencode', 'opencode.db'))
  expect(personalDatabase({ XDG_DATA_HOME: '/data' }, '/home/user')).toBe(join('/data', 'opencode', 'opencode.db'))
})

interface Setup {
  /** The version of the machine's own OpenCode; `npm install` of 2 and of 1.x move it. */
  own?: string | null
  fails?: string[]
  /** What the new CLI answers after its install; undefined — the version installed. */
  answers?: string | null
  /** The version a move cut short by a restart began from. */
  begun?: string
}

function setup({ own = '1.19.6', fails = [], answers, begun }: Setup = {}) {
  const ran: string[] = []
  const events: string[] = []
  let version = own
  let busy = 0
  let held = false
  const sleeps: (() => void)[] = []
  let kept = begun
  const options: OpenCodeUpgradeOptions = {
    target: '2.6.7',
    own: () => version,
    npm: () => (version?.startsWith('1.') ? { version } : { blocker: 'notNpm' }),
    turns: {
      hold: () => {
        held = true
        return () => { held = false }
      },
      busy: async () => busy > 0,
    },
    database: async () => { events.push('copy') },
    begun: {
      read: async () => kept,
      write: async (from) => {
        kept = from
        events.push(from === undefined ? 'forget' : `keep ${from}`)
      },
    },
    run: async (command, output) => {
      ran.push(command)
      events.push(command)
      output(`> ${command}\n`)
      if (fails.some((each) => command.startsWith(each))) return false
      if (command === 'npm uninstall -g opencode-ai') version = null
      if (command.startsWith('npm install -g @opencode/cli@')) version = answers === undefined ? '2.6.7' : answers
      if (command.startsWith('npm install -g opencode-ai@')) version = command.split('@')[1]!
      return true
    },
    installed: async () => version,
    otherInstall: () => undefined,
    platform: 'linux',
    onChange: () => {},
    onEnd: async () => {},
    sleep: () => new Promise<void>((resolve) => sleeps.push(resolve)),
    log: () => {},
  }
  const upgrade = new OpenCodeUpgrade(options)
  return {
    upgrade, options, ran, events,
    held: () => held,
    kept: () => kept,
    turns: (count: number) => { busy = count },
    wake: () => sleeps.splice(0).forEach((resolve) => resolve()),
    lose: () => { version = null },
  }
}

const settled = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

describe('the move to OpenCode 2', () => {
  it('is offered with its commands while the machine has 1.x', () => {
    expect(setup().upgrade.view()).toMatchObject({ version: '1.19.6', state: 'ready', commands: moveCommands('2.6.7') })
    expect(moveCommands('2.6.7')).toEqual(['npm uninstall -g opencode-ai', 'npm install -g @opencode/cli@2.6.7'])
  })

  it.each([['2.x', '2.6.7'], ['no OpenCode', null]])('is not offered with %s', (_what, own) => {
    const { upgrade } = setup({ own })
    expect(upgrade.view()).toBeUndefined()
    expect(() => upgrade.start()).toThrow()
  })

  it('copies the database, removes 1.x and installs the checked version', async () => {
    const { upgrade, events, held } = setup()
    upgrade.start()
    await settled()
    expect(events).toEqual(['copy', 'keep 1.19.6', 'npm uninstall -g opencode-ai', 'npm install -g @opencode/cli@2.6.7', 'forget'])
    expect(upgrade.view()).toMatchObject({ state: 'done', version: '2.6.7' })
    expect(upgrade.view()!.output).toContain('npm install -g @opencode/cli@2.6.7')
    expect(held()).toBe(false)
  })

  it('waits for a running turn, taking no new one meanwhile', async () => {
    const { upgrade, events, held, turns, wake } = setup()
    turns(1)
    upgrade.start()
    await settled()
    expect(upgrade.view()).toMatchObject({ state: 'waiting' })
    expect(held()).toBe(true)
    expect(events).toEqual([])
    turns(0)
    wake()
    await settled()
    expect(upgrade.view()).toMatchObject({ state: 'done' })
  })

  it('removes nothing when the database could not be copied', async () => {
    const { upgrade, options, ran, held } = setup()
    options.database = async () => { throw new Error('ENOSPC') }
    upgrade.start()
    await settled()
    expect(ran).toEqual([])
    expect(upgrade.view()).toMatchObject({ state: 'failed', error: { code: 'openCodeMove.copyFailed' } })
    expect(held()).toBe(false)
  })

  it.each([
    ['the install fails', { fails: ['npm install -g @opencode/cli'] }],
    ['the new CLI does not answer as 2.x', { answers: null }],
  ])('puts the previous version back when %s', async (_what, over) => {
    const { upgrade, ran } = setup(over)
    upgrade.start()
    await settled()
    expect(ran.slice(-2)).toEqual(['npm uninstall -g @opencode/cli', 'npm install -g opencode-ai@1.19.6'])
    expect(upgrade.view()).toMatchObject({ state: 'failed', error: { code: 'openCodeMove.restored', params: { version: '1.19.6' } } })
  })

  it('says how to put 1.x back by hand when it could not itself', async () => {
    const { upgrade } = setup({ fails: ['npm install'] })
    upgrade.start()
    await settled()
    expect(upgrade.view()).toMatchObject({ state: 'failed', error: { code: 'openCodeMove.lost', params: { version: '1.19.6' } } })
  })

  it('installs nothing over 1.x it could not remove', async () => {
    const { upgrade, ran } = setup({ fails: ['npm uninstall -g opencode-ai'] })
    upgrade.start()
    await settled()
    expect(ran).toEqual(['npm uninstall -g opencode-ai'])
    expect(upgrade.view()).toMatchObject({ state: 'failed', error: { code: 'openCodeMove.removeFailed' } })
  })

  it('asks to close the OpenCode holding its file on Windows', async () => {
    const { upgrade, options } = setup()
    options.platform = 'win32'
    options.run = async (_command, output) => {
      output('npm error code EBUSY\n')
      return false
    }
    upgrade.start()
    await settled()
    expect(upgrade.view()).toMatchObject({ state: 'failed', error: { code: 'openCodeMove.inUse' } })
  })

  it('finishes a move a restart cut after the removal, without copying the database again', async () => {
    const { upgrade, events, kept, held } = setup({ own: null, begun: '1.19.6' })
    await upgrade.resume()
    expect(upgrade.moving()).toBe(true)
    await settled()
    expect(events).toEqual(['npm uninstall -g opencode-ai', 'npm install -g @opencode/cli@2.6.7', 'forget'])
    expect(upgrade.view()).toMatchObject({ state: 'done', version: '2.6.7' })
    expect(kept()).toBeUndefined()
    expect(held()).toBe(false)
  })

  it('remembers a move that left no OpenCode, so the next start tries again', async () => {
    const { upgrade, kept } = setup({ own: null, begun: '1.19.6', fails: ['npm install'] })
    await upgrade.resume()
    await settled()
    expect(upgrade.view()).toMatchObject({ state: 'failed', error: { code: 'openCodeMove.lost', params: { version: '1.19.6' } }, commands: moveCommands('2.6.7') })
    expect(kept()).toBe('1.19.6')
  })

  it.each([['1.x was not removed yet', '1.19.6'], ['2.x is in already', '2.6.7']])('runs nothing after a restart when %s', async (_what, own) => {
    const { upgrade, ran, kept } = setup({ own, begun: '1.19.6' })
    await upgrade.resume()
    await settled()
    expect(ran).toEqual([])
    expect(kept()).toBeUndefined()
  })

  it('installs nothing at a start with no move begun', async () => {
    const { upgrade, ran } = setup({ own: null })
    await upgrade.resume()
    await settled()
    expect(ran).toEqual([])
    expect(upgrade.view()).toBeUndefined()
  })

  it('refuses a second start, a blocked machine and an install under way', async () => {
    const running = setup()
    running.turns(1)
    running.upgrade.start()
    expect(() => running.upgrade.start()).toThrow()

    const blocked = setup()
    blocked.options.npm = () => ({ blocker: 'notNpm' })
    expect(blocked.upgrade.view()).toMatchObject({ blocker: 'notNpm' })
    expect(() => blocked.upgrade.start()).toThrow()

    const installing = setup()
    installing.options.otherInstall = () => 'Codex'
    expect(() => installing.upgrade.start()).toThrow()
  })
})
