/**
 * `npm run desktop -- <hub address>`: the desktop app from the sources over any hub (docs/desktop.md, "From the
 * sources"). It has settings and sign-ins of its own, apart from an installed app's. Without an address — the last one.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(import.meta.dirname, '..', 'desktop')
const address = process.argv[2]

function run(command: string): void {
  // One string through a shell: `npm` and `npx` are .cmd files on Windows.
  const { status } = spawnSync(command, { cwd: folder, stdio: 'inherit', shell: true })
  if (status !== 0) process.exit(status ?? 1)
}

if (!existsSync(join(folder, 'node_modules', 'electron'))) run('npm ci')
if (!existsSync(join(folder, 'node_modules', 'electron', 'path.txt'))) run('npx install-electron')
run('npm run build')

const env = { ...process.env }
// A terminal of an Electron editor hands it down, and Electron then starts as plain Node.js.
delete env.ELECTRON_RUN_AS_NODE
const electron = createRequire(join(folder, 'package.json'))('electron') as string
const hub = address === undefined ? [] : [`--hub=${/^https?:\/\//.test(address) ? address : `http://${address}`}`]
spawn(electron, ['.', ...hub], { cwd: folder, stdio: 'inherit', env }).on('exit', (code) => process.exit(code ?? 0))
