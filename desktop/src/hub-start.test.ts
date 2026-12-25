import { expect, it } from 'vitest'
import { startHub } from './hub-start.js'

const ADDRESS = 'http://localhost:4807'

function docker(output = '', page = true) {
  const commands: string[] = []
  const start = (project: string) =>
    startHub(
      {
        run: async (args) => {
          commands.push(args.join(' '))
          return { code: output === '' ? 0 : 1, output, stdout: '' }
        },
        answers: async () => page,
      },
      { name: 'keel-even-keel-1', project },
      ADDRESS,
    )
  return { start, commands }
}

it('starts the whole Compose project, and a container without one by its name', async () => {
  const { start, commands } = docker()
  expect(await start('keel')).toBeNull()
  expect(await start('')).toBeNull()
  expect(commands).toEqual(['compose -p keel start', 'start keel-even-keel-1'])
})

it('says why it did not start', async () => {
  // As Docker Desktop 4.99 on Windows prints it.
  const taken = ` Container keel-machine-1 Started \nError response from daemon: ports are not available: exposing port TCP 127.0.0.1:4807 -> 127.0.0.1:0: listen tcp4 127.0.0.1:4807: bind: Only one usage of each socket address (protocol/network address/port) is normally permitted.\n`
  expect(await docker(taken).start('keel')).toEqual({ why: 'port' })
  expect(await docker('failed to connect to the docker API at npipe:////./pipe/docker_engine').start('keel')).toEqual({ why: 'docker' })
  expect(await docker(' Container keel-even-keel-1 Starting \nError response from daemon: no such image\n').start('keel')).toEqual({ why: 'start', told: 'Error response from daemon: no such image' })
  expect(await docker('', false).start('keel')).toEqual({ why: 'page' })
})
