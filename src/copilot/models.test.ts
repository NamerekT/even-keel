import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { modelListOfAcp, readCopilotModels } from './models.js'

describe('Copilot model list through --acp', () => {
  it('reads the available models, ignoring malformed ones', () => {
    const availableModels = [{ modelId: 'auto' }, { modelId: 'gpt-6-luna' }, { modelId: 'auto' }, {}, null]
    expect(modelListOfAcp({ sessionId: 's', models: { currentModelId: 'a', availableModels } })).toEqual({ models: ['auto', 'gpt-6-luna'], complete: true })
    expect(modelListOfAcp({ sessionId: 's', models: { availableModels: [] } }).complete).toBe(false)
    expect(modelListOfAcp(undefined)).toEqual({ models: [], complete: false })
  })

  it('takes a session opened with no models for a plan that runs auto only, as Copilot Free answers', () => {
    expect(modelListOfAcp({ sessionId: 's', modes: {}, configOptions: [] })).toEqual({ models: ['auto'], complete: true })
  })

  it.skipIf(process.platform === 'win32')('asks initialize then session/new and removes the probe session folder', async () => {
    const home = mkdtempSync(join(tmpdir(), 'acp-'))
    const folder = join(home, 'session-state', 'probe-1')
    mkdirSync(folder, { recursive: true })
    const bin = join(home, 'fake.js')
    writeFileSync(bin, `#!/usr/bin/env node
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  const result = method === 'initialize' ? { protocolVersion: 1 } : { sessionId: 'probe-1', models: { availableModels: [{ modelId: 'claude-sonnet-5.5' }] } }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
})
`)
    chmodSync(bin, 0o755)
    const list = await readCopilotModels({ bin, env: process.env, cwd: home, home, timeoutMs: 10_000 })
    expect(list).toEqual({ models: ['claude-sonnet-5.5'], complete: true })
    expect(existsSync(folder)).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('fails on a CLI that exits without answering', async () => {
    const home = mkdtempSync(join(tmpdir(), 'acp-'))
    await expect(readCopilotModels({ bin: 'true', env: process.env, cwd: home, home, timeoutMs: 5000 })).rejects.toThrow(/before listing/)
  })
})
