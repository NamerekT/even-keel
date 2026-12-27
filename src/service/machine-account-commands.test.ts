import { describe, expect, it, vi } from 'vitest'
import type { AccountEntry, AccountView } from '../account/model.js'
import { NoticeError } from '../notice/notice.js'
import { machineAccountCommands, type MachineAccountDeps } from './machine-account-commands.js'

const entry = (key: string, email: string | null, patch: Partial<AccountEntry> = {}) =>
  ({ key, agent: 'claude', name: null, status: { loggedIn: true, email }, needsLogin: false, ...patch }) as unknown as AccountEntry

const view = (accounts: AccountEntry[], active = ''): AccountView => ({ accounts, active, login: null, loginBlock: null, apps: [], pool: [], missing: [] }) as unknown as AccountView

function setup(patch: Partial<MachineAccountDeps> = {}) {
  const machine = {
    remove: vi.fn(async () => {}), keep: vi.fn(), switchApp: vi.fn(async () => {}), rename: vi.fn(),
    addApiKey: vi.fn(async () => {}), replaceApiKey: vi.fn(async () => {}), readApiKey: vi.fn(async () => ''),
  }
  const hub = { rename: vi.fn(), switchTo: vi.fn() }
  const deps: MachineAccountDeps = {
    online: () => true,
    control: async () => machine,
    panel: () => view([entry('work', 'john@example.com'), entry('key-1', null, { apiKey: true, keyReplaceable: true, agent: 'codex' }), entry('only-here', 'jane@example.com')]),
    name: () => 'Example laptop',
    hubView: () => view([entry('hub-token', 'john@example.com', { longToken: {} as never }), entry('hub-work', 'JOHN@example.com')], 'hub-token'),
    hub,
    hubKey: () => undefined,
    machines: () => ['laptop'],
    links: memoryLinks(),
    hubAccounts: () => ({ 'hub-work': { agent: 'claude', account: 'u-1', email: 'john@example.com' } }),
    identity: () => undefined,
    linked: () => {},
    log: () => {},
    replaced: vi.fn(),
    ...patch,
  }
  return { commands: machineAccountCommands(deps), machine, hub, links: deps.links, replaced: deps.replaced }
}

function memoryLinks(): MachineAccountDeps['links'] {
  const links: Record<string, Record<string, string>> = {}
  return {
    of: (machine) => ({ ...links[machine] }),
    hubOf: (machine, folder) => Object.entries(links[machine] ?? {}).find(([, there]) => there === folder)?.[0],
    link: async (machine, key, folder) => {
      links[machine] = { ...Object.fromEntries(Object.entries(links[machine] ?? {}).filter(([hub, there]) => hub !== key && there !== folder)), [key]: folder }
    },
    unlink: async (machine, folder) => {
      links[machine] = Object.fromEntries(Object.entries(links[machine] ?? {}).filter(([, there]) => there !== folder))
    },
    outgrownOf: () => undefined,
  }
}

const codeOf = async (run: Promise<unknown>) => {
  try {
    await run
  } catch (error) {
    return error instanceof NoticeError ? error.notice.code : String(error)
  }
  return null
}

describe('machineAccountCommands', () => {
  it("removes the machine's folder there: the machine waits for its sessions itself", async () => {
    const { commands, machine } = setup()
    await commands.remove('laptop', 'work')
    expect(machine.remove).toHaveBeenCalledWith('work')
    await commands.keep('laptop', 'work')
    expect(machine.keep).toHaveBeenCalledWith('work')
  })

  it('refuses every command while the machine is off the link, before anything is sent', async () => {
    const { commands, machine, hub } = setup({ online: () => false })
    expect(await codeOf(commands.remove('laptop', 'work'))).toBe('machines.accountsOffline')
    expect(await codeOf(commands.rename('laptop', 'work', 'Work'))).toBe('machines.accountsOffline')
    expect(await codeOf(commands.switchTo('laptop', 'work'))).toBe('machines.accountsOffline')
    expect(machine.remove).not.toHaveBeenCalled()
    expect(hub.rename).not.toHaveBeenCalled()
  })

  it("points the machine's VS Code at its folder", async () => {
    const { commands, machine } = setup()
    await commands.app('laptop', 'vscode', 'work')
    expect(machine.switchApp).toHaveBeenCalledWith('vscode', 'work')
  })

  it("renames an account with an e-mail the hub has as the hub's folder, so every machine shows the name", async () => {
    const { commands, machine, hub } = setup()
    await commands.rename('laptop', 'work', 'Work')
    expect(hub.rename).toHaveBeenCalledWith('hub-work', 'Work')
    expect(machine.rename).not.toHaveBeenCalled()
  })

  it("renames a key folder, or an account the hub lacks, only in the machine's folder", async () => {
    const { commands, machine, hub } = setup()
    await commands.rename('laptop', 'key-1', 'Key')
    await commands.rename('laptop', 'only-here', 'Jane')
    expect(machine.rename.mock.calls).toEqual([['key-1', 'Key'], ['only-here', 'Jane']])
    expect(hub.rename).not.toHaveBeenCalled()
  })

  it("makes the hub's folder of the same account Even Keel's, the level every machine maps to its own folder", async () => {
    const { commands, hub } = setup()
    await commands.switchTo('laptop', 'work')
    expect(hub.switchTo).toHaveBeenCalledWith('hub-work')
  })

  it('refuses Even Keel for an account the hub has no folder of', async () => {
    const { commands, hub } = setup()
    expect(await codeOf(commands.switchTo('laptop', 'only-here'))).toBe('machines.accountNotOnHub')
    expect(await codeOf(commands.switchTo('laptop', 'key-1'))).toBe('machines.accountNotOnHub')
    expect(hub.switchTo).not.toHaveBeenCalled()
  })

  describe("the hub's own account through the link to its own machine (BTN-2014)", () => {
    const refusing = (code: string) => async () => {
      throw new NoticeError({ code, params: { key: 'hub-work' } } as never)
    }

    it('answers the route with the refusal of the hub\'s switch, never leaving it unhandled', async () => {
      const hub = { rename: vi.fn(), switchTo: vi.fn(refusing('account.needsLogin')) }
      const { commands } = setup({ hub })
      expect(await codeOf(commands.switchTo('laptop', 'work'))).toBe('account.needsLogin')
    })

    it("does nothing for an account whose hub folder already has Even Keel's account", async () => {
      const { commands, hub } = setup({ hubView: () => view([entry('hub-work', 'john@example.com')], 'hub-work') })
      await commands.switchTo('laptop', 'work')
      expect(hub.switchTo).not.toHaveBeenCalled()
    })

    it('takes the hub\'s "already active" as done when its view lagged behind', async () => {
      const hub = { rename: vi.fn(), switchTo: vi.fn(refusing('account.alreadyActive')) }
      const { commands } = setup({ hub })
      expect(await codeOf(commands.switchTo('laptop', 'work'))).toBeNull()
    })

    it("answers the route with the refusal of the hub's rename", async () => {
      const hub = { rename: vi.fn(refusing('account.unknown')), switchTo: vi.fn() }
      const { commands } = setup({ hub })
      expect(await codeOf(commands.rename('laptop', 'work', 'Work'))).toBe('account.unknown')
    })
  })

  it("refuses a folder the machine's panel does not list", async () => {
    const { commands } = setup()
    expect(await codeOf(commands.rename('laptop', 'missing', 'X'))).toBe('account.unknown')
    expect(await codeOf(commands.key('laptop', { agent: 'claude', key: 'sk-ant-api03-fake', name: '', folder: 'missing' }))).toBe('account.unknown')
  })

  describe('an API key for the machine (BTN-1684)', () => {
    const KEY = 'sk-ant-api03-fake-fake-fake-fake-fake'

    it('adds a new key folder there, the key in the command alone and never in the log', async () => {
      const lines: string[] = []
      const { commands, machine } = setup({ log: (line) => void lines.push(line) })
      await commands.key('laptop', { agent: 'opencode', key: 'sk-or-v1-fake-fake-fake-fake', name: 'Router' })
      expect(machine.addApiKey).toHaveBeenCalledWith('Router', 'sk-or-v1-fake-fake-fake-fake', 'opencode')
      expect(lines.join(' ')).toContain('laptop')
      expect(lines.join(' ')).not.toContain('sk-or-v1')
    })

    it("passes OpenCode Go's provider on, as the hub's own key way does (BTN-1999)", async () => {
      const { commands, machine } = setup()
      await commands.key('laptop', { agent: 'opencode', key: 'sk-fake-go-key', name: 'Go', provider: 'opencode-go' })
      expect(machine.addApiKey).toHaveBeenCalledWith('Go', 'sk-fake-go-key', 'opencode', 'opencode-go')
    })

    it('puts the key into a folder that keeps one of its own, under its agent', async () => {
      const { commands, machine, replaced } = setup()
      await commands.key('laptop', { agent: 'codex', key: KEY, name: '', folder: 'key-1' })
      expect(machine.replaceApiKey).toHaveBeenCalledWith('key-1', KEY)
      expect(machine.addApiKey).not.toHaveBeenCalled()
      expect(replaced).toHaveBeenCalledWith('laptop', 'key-1')
    })

    it('puts a new token or key in the place of a folder\'s own, and tells of it only once the machine took it (BTN-2600)', async () => {
      const { commands, machine, replaced } = setup()
      machine.replaceApiKey.mockRejectedValueOnce(new Error('refused'))
      await expect(commands.replaceKey('laptop', 'work', KEY)).rejects.toThrow('refused')
      expect(replaced).not.toHaveBeenCalled()
      await commands.replaceKey('laptop', 'work', KEY)
      expect(machine.replaceApiKey).toHaveBeenLastCalledWith('work', KEY)
      expect(machine.addApiKey).not.toHaveBeenCalled()
      expect(replaced).toHaveBeenCalledWith('laptop', 'work')
    })

    it("makes a folder that keeps no key a new key folder of its agent, named after it", async () => {
      const { commands, machine } = setup()
      await commands.key('laptop', { agent: 'codex', key: KEY, name: '', folder: 'work' })
      expect(machine.addApiKey).toHaveBeenCalledWith('work', KEY, 'claude')
      expect(machine.replaceApiKey).not.toHaveBeenCalled()
    })

    it('refuses while the machine is off the link', async () => {
      const { commands, machine } = setup({ online: () => false })
      expect(await codeOf(commands.key('laptop', { agent: 'claude', key: KEY, name: '' }))).toBe('machines.accountsOffline')
      expect(machine.addApiKey).not.toHaveBeenCalled()
    })
  })

  describe('a key from another place (EKR-155)', () => {
    const KEY = 'sk-ant-api03-FAKE0000000000000000000000000000-example'
    const held = (print: string) => ({ heldKey: { kind: 'anthropic' as const, tail: '0d9e', print } })

    it("hands the hub's folder's key to the machine, the key never in the log", async () => {
      const lines: string[] = []
      const { commands, machine } = setup({ hubKey: (account) => (account === 'hub-key' ? KEY : undefined), log: (line) => void lines.push(line) })
      await commands.sharedKey('laptop', { agent: 'claude', from: { account: 'hub-key' }, name: 'Team' })
      expect(machine.addApiKey).toHaveBeenCalledWith('Team', KEY, 'claude')
      expect(lines.join(' ')).toContain('hub-key')
      expect(lines.join(' ')).not.toContain('sk-ant')
    })

    it("reads another machine's key through the link and names the new folder after its folder when the name is blank", async () => {
      const laptop = { remove: vi.fn(), keep: vi.fn(), switchApp: vi.fn(), rename: vi.fn(), addApiKey: vi.fn(async () => {}), replaceApiKey: vi.fn(), readApiKey: vi.fn() }
      const office = { ...laptop, addApiKey: vi.fn(), readApiKey: vi.fn(async () => KEY) }
      const { commands } = setup({ control: async (machine) => (machine === 'office' ? office : laptop) })
      await commands.sharedKey('laptop', { agent: 'claude', from: { machine: 'office', account: 'anthropic-api' }, name: ' ' })
      expect(office.readApiKey).toHaveBeenCalledWith('anthropic-api')
      expect(laptop.addApiKey).toHaveBeenCalledWith('anthropic-api', KEY, 'claude')
    })

    it('puts the key into a folder that keeps one of its own, as a typed key does', async () => {
      const { commands, machine } = setup({ hubKey: () => KEY })
      await commands.sharedKey('laptop', { agent: 'codex', from: { account: 'hub-key' }, name: '', folder: 'key-1' })
      expect(machine.replaceApiKey).toHaveBeenCalledWith('key-1', KEY)
    })

    it('refuses a hub folder with no key of its own, and a source machine off the link, before the machine gets anything', async () => {
      const { commands, machine } = setup({ hubKey: () => undefined, online: (id) => id !== 'office' })
      expect(await codeOf(commands.sharedKey('laptop', { agent: 'claude', from: { account: 'hub-work' }, name: '' }))).toBe('account.unknown')
      expect(await codeOf(commands.sharedKey('laptop', { agent: 'claude', from: { machine: 'office', account: 'x' }, name: '' }))).toBe('machines.accountsOffline')
      expect(machine.addApiKey).not.toHaveBeenCalled()
    })

    it("renames a key folder tied by its print to the hub's folder there, on the hub", async () => {
      const { commands, machine, hub } = setup({
        panel: () => view([entry('anthropic-team', 'anthropic-team', held('p1'))]),
        hubView: () => view([entry('team', 'team', held('p1'))]),
      })
      await commands.rename('laptop', 'anthropic-team', 'Team')
      expect(hub.rename).toHaveBeenCalledWith('team', 'Team')
      expect(machine.rename).not.toHaveBeenCalled()
    })

    it("does not tie a key folder to a hub folder of its name but another key", async () => {
      const { commands, machine, hub } = setup({
        panel: () => view([entry('api', 'api', held('p1'))]),
        hubView: () => view([entry('api', 'api', held('p2'))]),
      })
      await commands.rename('laptop', 'api', 'Mine')
      expect(machine.rename).toHaveBeenCalledWith('api', 'Mine')
      expect(hub.rename).not.toHaveBeenCalled()
    })

    it('renames the copies of the same key on the other machines on the link when the hub has none', async () => {
      const laptop = { remove: vi.fn(), keep: vi.fn(), switchApp: vi.fn(), rename: vi.fn(), addApiKey: vi.fn(), replaceApiKey: vi.fn(), readApiKey: vi.fn() }
      const office = { ...laptop, rename: vi.fn() }
      const panels: Record<string, AccountView> = {
        laptop: view([entry('ci', 'ci', held('p1'))]),
        office: view([entry('ci-key', 'ci-key', held('p1')), entry('other', 'other', held('p2')), entry('codex-ci', 'codex-ci', { ...held('p1'), agent: 'codex' })]),
        away: view([entry('ci', 'ci', held('p1'))]),
      }
      const { commands, hub } = setup({
        control: async (machine) => (machine === 'office' ? office : laptop),
        panel: (machine) => panels[machine],
        machines: () => ['laptop', 'office', 'away'],
        online: (machine) => machine !== 'away',
        hubView: () => view([]),
      })
      await commands.rename('laptop', 'ci', 'CI')
      expect(laptop.rename).toHaveBeenCalledWith('ci', 'CI')
      expect(office.rename.mock.calls).toEqual([['ci-key', 'CI']])
      expect(hub.rename).not.toHaveBeenCalled()
    })
  })

  describe('a link by hand to a hub folder (EKR-170)', () => {
    it('links a folder of no account known, then the name and Even Keel move by the link, and unlinks it', async () => {
      const linked = vi.fn()
      const { commands, hub, links } = setup({ linked, panel: () => view([entry('bedrock', null)]) })
      await commands.link('laptop', 'bedrock', 'hub-work')
      expect(links.of('laptop')).toEqual({ 'hub-work': 'bedrock' })
      expect(linked).toHaveBeenCalledWith('laptop')
      await commands.rename('laptop', 'bedrock', 'Work')
      expect(hub.rename).toHaveBeenCalledWith('hub-work', 'Work')
      await commands.switchTo('laptop', 'bedrock')
      expect(hub.switchTo).toHaveBeenCalledWith('hub-work')
      await commands.unlink('laptop', 'bedrock')
      expect(links.of('laptop')).toEqual({})
      expect(linked).toHaveBeenCalledTimes(2)
    })

    it('unlinks a folder whose link it outgrew: the mark goes and the page reads the machine anew (EKR-202)', async () => {
      const linked = vi.fn()
      const marks: Record<string, string> = { bedrock: 'hub-work' }
      const links = { ...memoryLinks(), outgrownOf: (_machine: string, folder: string) => marks[folder],
        unlink: vi.fn(async (_machine: string, folder: string) => { delete marks[folder] }) }
      const { commands } = setup({ linked, links, panel: () => view([entry('bedrock', null), entry('other', null)]) })
      await commands.unlink('laptop', 'bedrock')
      expect(marks).toEqual({})
      expect(linked).toHaveBeenCalledWith('laptop')
      await commands.unlink('laptop', 'other')
      expect(links.unlink).toHaveBeenCalledTimes(1)
    })

    it('links while the machine is off the link: its next brief takes it', async () => {
      const { commands, links } = setup({ online: () => false, panel: () => view([entry('bedrock', null)]) })
      await commands.link('laptop', 'bedrock', 'hub-work')
      expect(links.of('laptop')).toEqual({ 'hub-work': 'bedrock' })
    })

    it('refuses a hub folder of another agent, another e-mail or another claude.ai account, and one unknown', async () => {
      const { commands, links } = setup({ identity: (_machine, folder) => (folder === 'other-uuid' ? 'u-2' : undefined),
        panel: () => view([entry('cx', null, { agent: 'codex' }), entry('only-here', 'jane@example.com'), entry('other-uuid', null)]) })
      expect(await codeOf(commands.link('laptop', 'cx', 'hub-work'))).toBe('machines.linkOtherAgent')
      expect(await codeOf(commands.link('laptop', 'only-here', 'hub-work'))).toBe('machines.linkOtherAccount')
      expect(await codeOf(commands.link('laptop', 'other-uuid', 'hub-work'))).toBe('machines.linkOtherAccount')
      expect(await codeOf(commands.link('laptop', 'cx', 'nowhere'))).toBe('account.unknown')
      expect(await codeOf(commands.link('laptop', 'nowhere', 'hub-work'))).toBe('account.unknown')
      expect(links.of('laptop')).toEqual({})
    })
  })
})
