import { describe, expect, it } from 'vitest'
import { providerUrl, Reachability, renewalDue, SteadyHost } from './network.js'

/** `answers`: whether the host answers at a given time; every wait only moves the clock. */
function steadyOf(answers: (now: number) => boolean) {
  let now = 0
  const probes: number[] = []
  const host = new SteadyHost({
    probe: async () => {
      probes.push(now)
      return answers(now)
    },
    now: () => now,
    wait: async (ms) => void (now += ms),
  })
  return { host, probes, at: () => now, pass: (ms: number) => void (now += ms) }
}

describe('SteadyHost', () => {
  it('is ready after three answers in a row, and for a minute after them', async () => {
    const { host, probes, pass } = steadyOf(() => true)
    expect(await host.ready()).toBe(true)
    expect(probes).toEqual([0, 5_000, 10_000])
    pass(59_000)
    expect(await host.ready()).toBe(true)
    expect(probes).toHaveLength(3)
    pass(2_000)
    expect(await host.ready()).toBe(true)
    expect(probes).toHaveLength(6)
  })

  it('shares one round between callers', async () => {
    const { host, probes } = steadyOf(() => true)
    expect(await Promise.all([host.ready(), host.ready(10_000)])).toEqual([true, true])
    expect(probes).toHaveLength(3)
  })

  it('is not ready once an answer is missing, and starts the count again', async () => {
    const { host, probes } = steadyOf((now) => now !== 5_000)
    expect(await host.ready()).toBe(false)
    expect(probes).toEqual([0, 5_000])
    expect(await host.ready(10_000)).toBe(true)
  })

  it('lets a caller in no hurry wait for a host that comes and goes, but not past its patience', async () => {
    const coming = steadyOf((now) => now !== 5_000)
    expect(await coming.host.ready(15_000)).toBe(true)
    const flapping = steadyOf((now) => (now / 5_000) % 2 === 0)
    expect(await flapping.host.ready(15_000)).toBe(false)
    expect(flapping.at()).toBeLessThanOrEqual(20_000)
  })

  it('holds nobody while the host does not answer at all', async () => {
    const { host, at } = steadyOf(() => false)
    expect(await host.ready(15_000)).toBe(false)
    expect(at()).toBe(0)
  })

  it('gives up after two minutes without one answer, and is strict again once the host answers', async () => {
    let up = false
    const { host, pass, probes } = steadyOf(() => up)
    expect(await host.ready()).toBe(false)
    pass(119_000)
    expect(await host.ready()).toBe(false)
    pass(1_000)
    expect(await host.ready()).toBe(true)
    up = true
    const before = probes.length
    expect(await host.ready()).toBe(true)
    expect(probes.length - before).toBe(3)
  })

  it('tells a host that comes and goes from one that does not answer, and gives up on it after two minutes too', async () => {
    const silent = steadyOf(() => false).host
    await silent.ready()
    expect(silent.shaky()).toBe(false)
    const { host, at } = steadyOf((now) => (now / 5_000) % 2 === 0)
    expect(await host.ready(10_000)).toBe(false)
    expect(host.shaky()).toBe(true)
    while (!(await host.ready(10_000))) expect(at()).toBeLessThan(130_000)
    expect(at()).toBeGreaterThanOrEqual(120_000)
  })

  it('starts strict again after nobody asked for a while: a computer that slept wakes to a new connection', async () => {
    let up = false
    const { host, pass } = steadyOf(() => up)
    expect(await host.ready()).toBe(false)
    pass(8 * 3_600_000)
    expect(await host.ready()).toBe(false)
    up = true
    expect(await host.ready()).toBe(true)
  })

  it('is strict with a host that comes back after a long silence', async () => {
    let answers = (_: number) => false
    const { host, pass, at } = steadyOf((now) => answers(now))
    for (let i = 0; i < 4; i++) {
      await host.ready()
      pass(60_000)
    }
    expect(await host.ready()).toBe(true)
    const back = at()
    answers = (now) => now === back
    expect(await host.ready()).toBe(false)
  })

  it('does not count answers from before a sleep in the middle of a round', async () => {
    let now = 0
    const host = new SteadyHost({ probe: async () => true, now: () => now, wait: async (ms) => void (now += now === 0 ? 3_600_000 : ms) })
    expect(await host.ready()).toBe(false)
    expect(await host.ready()).toBe(true)
  })
})

describe('renewalDue', () => {
  const now = 1_000_000_000_000
  const HOUR = 3_600_000
  it('is due from a minute before the CLI renews, while the sign-in itself still holds', () => {
    const due = (accessExpiresAt: number | null, loginExpiresAt: number | null = now + 100 * HOUR, erased = false) => renewalDue({ accessExpiresAt, loginExpiresAt, erased }, now)
    expect(due(now + 7 * 60_000)).toBe(false)
    expect(due(now + 6 * 60_000)).toBe(true)
    expect(due(now - 9 * HOUR)).toBe(true)
    expect(due(now - 9 * HOUR, null)).toBe(true)
    expect(due(null)).toBe(false)
    expect(due(now - HOUR, now - 1)).toBe(false)
    expect(due(0, null, true)).toBe(false)
  })
})

function reachabilityOf(answers: boolean[]) {
  let now = 0
  const probes: string[] = []
  const changes: string[] = []
  const reach = new Reachability({
    probe: async (url) => {
      probes.push(url)
      return answers.shift()!
    },
    ttlMs: 30_000,
    now: () => now,
    onChange: (url, up) => changes.push(`${url} ${up ? 'up' : 'down'}`),
  })
  return { reach, probes, changes, pass: (ms: number) => void (now += ms) }
}

describe('Reachability', () => {
  it('asks a provider at most once per ttl, and calls asked together share one probe', async () => {
    const { reach, probes, pass } = reachabilityOf([true, false])
    expect(await Promise.all([reach.up('https://a.example.com'), reach.up('https://a.example.com')])).toEqual([true, true])
    pass(29_000)
    expect(await reach.up('https://a.example.com')).toBe(true)
    pass(2_000)
    expect(await reach.up('https://a.example.com')).toBe(false)
    expect(probes).toEqual(['https://a.example.com', 'https://a.example.com'])
  })

  it('tells when a provider stops and starts answering, not that it answers at first', async () => {
    const { reach, changes, pass } = reachabilityOf([true, false, false, true])
    for (let i = 0; i < 4; i++) {
      await reach.up('https://a.example.com')
      pass(31_000)
    }
    expect(changes).toEqual(['https://a.example.com down', 'https://a.example.com up'])
  })

  it('takes the API of the account agent', () => {
    expect(providerUrl('claude')).toBe('https://api.anthropic.com')
    expect(providerUrl('codex')).toBe('https://api.openai.com')
  })

  it("takes OpenRouter's for an OpenCode folder on an OpenRouter key, OpenCode's for any other (BTN-843)", () => {
    expect(providerUrl('opencode', 'sk-or-v1-fake-0000')).toBe('https://openrouter.ai')
    expect(providerUrl('opencode', 'sk-ant-fake-0000')).toBe('https://opencode.ai')
    expect(providerUrl('opencode')).toBe('https://opencode.ai')
  })
})
