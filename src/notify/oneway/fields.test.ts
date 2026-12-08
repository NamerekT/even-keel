import { describe, expect, it } from 'vitest'
import { onewaySecretOf, storedSecretOf } from './fields.js'

const code = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return (error as { notice: { code: string } }).notice.code
  }
  return 'none'
}

describe('onewaySecretOf', () => {
  it('takes ntfy.sh when the server is left empty and shows the topic\'s address', () => {
    expect(onewaySecretOf('ntfy', { server: '', topic: ' ek-alerts ', token: '' })).toEqual({
      secret: { server: 'https://ntfy.sh', topic: 'ek-alerts', token: '' },
      address: 'ntfy.sh/ek-alerts',
    })
  })

  it('keeps an own server\'s path without its trailing slash, and the token', () => {
    expect(onewaySecretOf('ntfy', { server: 'http://ntfy.example.com:8080/push/', topic: 'x_1', token: ' tk_abc ' })).toEqual({
      secret: { server: 'http://ntfy.example.com:8080/push', topic: 'x_1', token: 'tk_abc' },
      address: 'ntfy.example.com:8080/push/x_1',
    })
  })

  it('refuses an ntfy server that is no web address and a topic ntfy does not take', () => {
    expect(code(() => onewaySecretOf('ntfy', { server: 'ftp://ntfy.example.com', topic: 'a' }))).toBe('notify.ntfyServer')
    expect(code(() => onewaySecretOf('ntfy', { topic: 'has space' }))).toBe('notify.ntfyTopic')
    expect(code(() => onewaySecretOf('ntfy', { topic: '' }))).toBe('notify.ntfyTopic')
  })

  it('takes only Discord\'s webhook addresses for Discord and shows none of it', () => {
    const url = 'https://discord.com/api/webhooks/123/abc'
    expect(onewaySecretOf('discord', { url })).toEqual({ secret: { url }, address: '' })
    expect(code(() => onewaySecretOf('discord', { url: 'https://example.com/api/webhooks/1/2' }))).toBe('notify.discordAddress')
    expect(code(() => onewaySecretOf('discord', { url: 'http://discord.com/api/webhooks/1/2' }))).toBe('notify.discordAddress')
  })

  it('takes only Slack\'s hooks for Slack', () => {
    const url = 'https://hooks.slack.com/services/T0/B0/xyz'
    expect(onewaySecretOf('slack', { url })).toEqual({ secret: { url }, address: '' })
    expect(code(() => onewaySecretOf('slack', { url: 'https://example.com/services/T0' }))).toBe('notify.slackAddress')
  })

  it('shows a webhook\'s host only and sends a Slack or Discord address to its own kind', () => {
    expect(onewaySecretOf('webhook', { url: 'http://ha.example.com:8123/api/webhook/secret-id' })).toEqual({
      secret: { url: 'http://ha.example.com:8123/api/webhook/secret-id' },
      address: 'ha.example.com:8123',
    })
    expect(code(() => onewaySecretOf('webhook', { url: 'https://hooks.slack.com/services/T0/B0/xyz' }))).toBe('notify.hookIsKind')
    expect(code(() => onewaySecretOf('webhook', { url: 'https://discord.com/api/webhooks/1/2' }))).toBe('notify.hookIsKind')
    expect(code(() => onewaySecretOf('webhook', { url: 'not an address' }))).toBe('notify.hookAddress')
  })
})

describe('storedSecretOf', () => {
  it('reads a kept secret of the kind\'s shape and nothing else', () => {
    expect(storedSecretOf('ntfy', { server: 'https://ntfy.sh', topic: 't' })).toEqual({ server: 'https://ntfy.sh', topic: 't', token: '' })
    expect(storedSecretOf('slack', { url: 'https://hooks.slack.com/services/x' })).toEqual({ url: 'https://hooks.slack.com/services/x' })
    expect(storedSecretOf('webhook', undefined)).toBeNull()
    expect(storedSecretOf('ntfy', { url: 'https://ntfy.sh' })).toBeNull()
  })
})
