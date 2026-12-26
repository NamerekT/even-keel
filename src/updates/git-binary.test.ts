import { execFile } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { directGitPath, gitLaunch } from './git-binary.js'

const ROOT = 'C:\\Tools\\Git'
const WRAPPER = `${ROOT}\\cmd\\git.exe`
const REAL = `${ROOT}\\mingw64\\bin\\git.exe`
const MARK = `${ROOT}\\git-bash.exe`
const PATH = `C:\\Windows\\System32;${ROOT}\\cmd`

const disk = (...files: string[]) => {
  const present = new Set(files)
  return { present, exists: (file: string) => present.has(file) }
}

const launch = (env: NodeJS.ProcessEnv, exists: (file: string) => boolean) => gitLaunch(env, 'win32', exists)

describe('gitLaunch', () => {
  it('takes the real git.exe behind the wrapper of Git for Windows', () => {
    expect(launch({ PATH }, disk(WRAPPER, REAL, MARK).exists).command).toBe(REAL)
  })

  it('knows the wrapper in bin, the ARM64 folder and a quoted PATH entry', () => {
    const arm = `${ROOT}\\clangarm64\\bin\\git.exe`
    expect(launch({ Path: `"${ROOT}\\bin"` }, disk(`${ROOT}\\bin\\git.exe`, arm, MARK).exists).command).toBe(arm)
  })

  it('takes a real git.exe that PATH leads to already', () => {
    expect(launch({ PATH: `${ROOT}\\mingw64\\bin` }, disk(REAL, MARK).exists).command).toBe(REAL)
  })

  it('leaves `git` for an install it does not know', () => {
    const shim = 'C:\\Users\\john\\scoop\\shims\\git.exe'
    expect(launch({ PATH: `C:\\Users\\john\\scoop\\shims;${PATH}` }, disk(shim, WRAPPER, REAL, MARK).exists).command).toBe('git')
    // MinGit: the same folders, no Git Bash.
    expect(launch({ PATH }, disk(WRAPPER, REAL).exists).command).toBe('git')
    expect(launch({ PATH }, disk(WRAPPER, MARK).exists).command).toBe('git')
    expect(launch({ PATH }, disk().exists).command).toBe('git')
  })

  it('leaves the environment alone for `git` and off Windows', () => {
    const env = { PATH, MSYSTEM: 'MINGW64' }
    expect(launch(env, disk().exists).env).toBe(env)
    expect(gitLaunch(env, 'linux', disk(WRAPPER, REAL, MARK).exists)).toEqual({ command: 'git', env })
  })

  it('drops an inherited MSYSTEM for the real git, in a copy', () => {
    const env = { PATH, Msystem: 'MINGW64', KEPT: '1' }
    expect(launch(env, disk(WRAPPER, REAL, MARK).exists).env).toEqual({ PATH, KEPT: '1' })
    expect(env.Msystem).toBe('MINGW64')
  })

  it('finds a git installed, moved or removed while the process runs', () => {
    const { present, exists } = disk()
    const moved = 'D:\\Git'
    const env = { PATH: `${PATH};${moved}\\cmd` }
    expect(launch(env, exists).command).toBe('git')
    for (const file of [WRAPPER, REAL, MARK]) present.add(file)
    expect(launch(env, exists).command).toBe(REAL)
    present.clear()
    for (const file of [`${moved}\\cmd\\git.exe`, `${moved}\\mingw64\\bin\\git.exe`, `${moved}\\git-bash.exe`]) present.add(file)
    expect(launch(env, exists).command).toBe(`${moved}\\mingw64\\bin\\git.exe`)
    present.clear()
    expect(launch(env, exists).command).toBe('git')
  })

  it.runIf(process.platform === 'win32')('runs a shell alias with an inherited MSYSTEM', async () => {
    const usr = /[\\/]usr[\\/]bin[\\/]?$/i
    const path = (process.env.PATH ?? '').split(';').filter((entry) => !usr.test(entry)).join(';')
    const { command, env } = gitLaunch({ ...process.env, PATH: path, MSYSTEM: 'MINGW64' })
    const out = await new Promise<string>((resolve, reject) =>
      execFile(command, ['-c', 'alias.probe=!echo from-sh', 'probe'], { env, windowsHide: true }, (error, stdout) => (error === null ? resolve(stdout) : reject(error))),
    )
    expect(out.trim()).toBe('from-sh')
  })
})

describe('directGitPath', () => {
  it('puts the real git before the wrapper and keeps the rest', () => {
    expect(directGitPath({ PATH }, 'win32', disk(WRAPPER, REAL, MARK).exists)).toBe(`C:\\Windows\\System32;${ROOT}\\mingw64\\bin;${ROOT}\\cmd`)
  })

  it('says nothing to change where there is no wrapper to pass by', () => {
    expect(directGitPath({ PATH: `${ROOT}\\mingw64\\bin` }, 'win32', disk(REAL, MARK).exists)).toBeNull()
    expect(directGitPath({ PATH }, 'win32', disk().exists)).toBeNull()
    expect(directGitPath({ PATH }, 'linux', disk(WRAPPER, REAL, MARK).exists)).toBeNull()
  })
})
