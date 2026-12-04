import { describe, expect, it } from 'vitest'
import { cloudOf } from './cloud.js'
import { BedrockAccounts, bedrockKeyAccount, cloudMarkOf, type CloudMarkSources } from './cloud-account.js'

const LONG_KEY = `ABSK${Buffer.from('BedrockAPIKey-abcd-at-123456789012:fake-secret').toString('base64')}`

const sources = (over: Partial<CloudMarkSources> = {}): CloudMarkSources => ({
  serviceEnv: {},
  bedrockAccount: () => '210987654321',
  profileRegion: () => null,
  ...over,
})

const markOf = (env: Record<string, string>, over: Partial<CloudMarkSources> = {}) => cloudMarkOf(cloudOf(env)!, env, sources(over))

describe("a cloud folder's account mark (EKR-172)", () => {
  it('names a Bedrock folder by its AWS account and region, the region in the CLI\'s order', () => {
    expect(markOf({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'eu-west-1' })).toEqual({ cloud: 'bedrock', account: 'bedrock:210987654321:eu-west-1' })
    expect(markOf({ CLAUDE_CODE_USE_BEDROCK: '1' }, { serviceEnv: { AWS_DEFAULT_REGION: 'eu-north-1' } }).account).toBe('bedrock:210987654321:eu-north-1')
    const profileRegion = (profile: string) => (profile === 'work' ? 'us-west-2' : null)
    expect(markOf({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'work' }, { profileRegion }).account).toBe('bedrock:210987654321:us-west-2')
    expect(markOf({ CLAUDE_CODE_USE_BEDROCK: '1' }).account).toBe('bedrock:210987654321:us-east-1')
  })

  it('leaves a Bedrock folder whose account is not known without a mark', () => {
    expect(markOf({ CLAUDE_CODE_USE_BEDROCK: '1' }, { bedrockAccount: () => null })).toEqual({ cloud: 'bedrock' })
  })

  it('names a Vertex folder by its project and region, the service\'s own when the folder sets none', () => {
    expect(markOf({ CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'demo-project', CLOUD_ML_REGION: 'global' })).toEqual({
      cloud: 'vertex',
      account: 'vertex:demo-project:global',
    })
    expect(markOf({ CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'demo-project' }).account).toBe('vertex:demo-project:us-east5')
    expect(markOf({ CLAUDE_CODE_USE_VERTEX: '1' }, { serviceEnv: { ANTHROPIC_VERTEX_PROJECT_ID: 'demo-project' } }).account).toBe('vertex:demo-project:us-east5')
    expect(markOf({ CLAUDE_CODE_USE_VERTEX: '1' })).toEqual({ cloud: 'vertex' })
  })

  it('names a Foundry folder by its resource, the same by its name or its address', () => {
    const byName = markOf({ CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: 'Demo-Resource' })
    const byAddress = markOf({ CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_BASE_URL: 'https://demo-resource.services.ai.azure.com/anthropic' })
    expect(byName).toEqual({ cloud: 'foundry', account: 'foundry:demo-resource' })
    expect(byAddress).toEqual(byName)
  })
})

describe('the AWS account of Bedrock credentials (EKR-172)', () => {
  it('reads a long-term API key\'s account from the key itself, none from a short-term one', () => {
    expect(bedrockKeyAccount(LONG_KEY)).toBe('123456789012')
    expect(bedrockKeyAccount('bedrock-api-key-ZmFrZQ==')).toBeNull()
    expect(bedrockKeyAccount('ABSKbm90LWEta2V5')).toBeNull()
  })

  it('asks STS once in the background with the folder\'s credentials over the service\'s, and answers the account after', async () => {
    const asked: NodeJS.ProcessEnv[] = []
    let answer: (account: string | null) => void = () => {}
    const accounts = new BedrockAccounts({ PATH: '/bin', AWS_PROFILE: 'service' }, (env) => {
      asked.push(env)
      return new Promise((resolve) => (answer = resolve))
    })
    const env = { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'work' }
    expect(accounts.of(env, 'eu-west-1')).toBeNull()
    expect(accounts.of(env, 'eu-west-1')).toBeNull()
    expect(asked).toEqual([{ PATH: '/bin', AWS_PROFILE: 'work', AWS_REGION: 'eu-west-1', AWS_PAGER: '' }])
    answer('210987654321')
    await new Promise((resolve) => setImmediate(resolve))
    expect(accounts.of(env, 'eu-west-1')).toBe('210987654321')
    expect(asked).toHaveLength(1)
  })

  it('never asks STS for a folder of an API key', () => {
    const accounts = new BedrockAccounts({}, () => Promise.reject(new Error('not to be asked')))
    expect(accounts.of({ AWS_BEARER_TOKEN_BEDROCK: LONG_KEY }, 'us-east-1')).toBe('123456789012')
  })

  it('asks again once the account read is old, and keeps it through a failed read', async () => {
    let now = 0
    const answers: Array<string | null> = ['210987654321', null, null]
    const accounts = new BedrockAccounts({}, () => Promise.resolve(answers.shift() ?? null), () => now)
    const settle = () => new Promise((resolve) => setImmediate(resolve))
    accounts.of({}, 'us-east-1')
    await settle()
    now += 7 * 60 * 60_000
    expect(accounts.of({}, 'us-east-1')).toBe('210987654321')
    await settle()
    expect(accounts.of({}, 'us-east-1')).toBe('210987654321')
    expect(answers).toHaveLength(1)
  })
})
