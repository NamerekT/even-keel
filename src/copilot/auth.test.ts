import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { GithubSignIn, GithubUsers } from '../account/github-user.js'
import { CopilotCli } from './cli.js'
import { copilotEnv, writeToken } from './home.js'
import { machineSignedIn } from './machine.js'

vi.mock('./machine.js', () => ({ machineSignedIn: vi.fn() }))
const probe = vi.mocked(machineSignedIn)
const dirs: string[] = []
afterEach(() => {
  probe.mockReset()
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

const signIn = (signedIn: boolean | null, login: string | null = null) => ({ signedIn, login })

function setup(github?: GithubUsers) {
  const dir = mkdtempSync(join(tmpdir(), 'copilot-auth-'))
  dirs.push(dir)
  const home = { key: 'copilot', dir, agent: 'copilot', global: false }
  const cli = new CopilotCli(() => 'copilot', 1000,
    (folder) => copilotEnv({ COPILOT_GITHUB_TOKEN: 'gho_inherited', GH_TOKEN: 'gho_other', GITHUB_TOKEN: 'gho_other' }, folder.dir, '/home/john'), {} as never, github)
  return { cli, home }
}

function github() {
  const idOf = vi.fn(async (signIn: GithubSignIn) => ('token' in signIn ? '101' : signIn.login === 'johndoe' ? '202' : undefined))
  return { users: { idOf } as unknown as GithubUsers, idOf }
}

it("names a token folder's account by the token's GitHub user (EKR-171)", async () => {
  const { users, idOf } = github()
  const { cli, home } = setup(users)
  writeToken(home.dir, 'gho_example')
  expect(await cli.authStatus(home)).toMatchObject({ loggedIn: true, authMethod: 'api_key', account: '101' })
  expect(idOf).toHaveBeenCalledWith({ token: 'gho_example' })
})

it("names the CLI's own sign-in's account by its login, and none for a sign-in of no login", async () => {
  const { users, idOf } = github()
  const { cli, home } = setup(users)
  probe.mockResolvedValueOnce(signIn(true, 'johndoe')).mockResolvedValueOnce(signIn(true)).mockResolvedValueOnce(signIn(true, 'janedoe'))
  expect(await cli.authStatus(home)).toMatchObject({ loggedIn: true, authMethod: 'none', account: '202' })
  expect(await cli.authStatus(home)).not.toHaveProperty('account')
  expect(await cli.authStatus(home)).not.toHaveProperty('account')
  expect(idOf).toHaveBeenCalledTimes(2)
})

it('rechecks the session folder on refresh, with inherited tokens removed (EKR-73)', async () => {
  const { cli, home } = setup()
  probe.mockResolvedValueOnce(signIn(false)).mockResolvedValueOnce(signIn(true))
  expect(await cli.authStatus(home)).toMatchObject({ loggedIn: false, authMethod: 'none' })
  expect(probe.mock.calls[0]).toEqual(['copilot', { COPILOT_HOME: home.dir, COPILOT_AUTO_UPDATE: 'false', EVEN_KEEL_AGENT: 'copilot', COPILOT_SKILLS_DIRS: join('/home/john', '.agents', 'skills') }, home.dir, 1000])
  expect(cli.terminalLogin(home)).toContain('COPILOT_HOME')
  expect(await cli.authStatus(home)).toMatchObject({ loggedIn: true, authMethod: 'none' })
})

it('keeps an own token ahead of the machine sign-in and offers no terminal command', async () => {
  const { cli, home } = setup()
  writeToken(home.dir, 'gho_example')
  expect(await cli.authStatus(home)).toMatchObject({ loggedIn: true, authMethod: 'api_key' })
  expect(probe).not.toHaveBeenCalled()
  expect(cli.terminalLogin(home)).toBeUndefined()
})

it('reports unknown without a signed-in assumption and rechecks after refresh and restart', async () => {
  const { cli, home } = setup()
  for (const signedIn of [null, false, null, true, null]) probe.mockResolvedValueOnce(signIn(signedIn))
  for (const loggedIn of [null, false, null, true]) {
    expect(await cli.authStatus(home)).toMatchObject({ loggedIn, authMethod: 'none' })
  }
  const restarted = new CopilotCli(() => 'copilot', 1000, (folder) => copilotEnv({}, folder.dir), {} as never)
  expect(await restarted.authStatus(home)).toMatchObject({ loggedIn: null })
  expect(probe).toHaveBeenCalledTimes(5)
})
