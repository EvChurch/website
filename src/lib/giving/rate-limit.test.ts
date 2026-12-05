import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { enforceGivingRateLimits, GivingRateLimitError, trustedGivingClientAddress } from './rate-limit'

describe('giving client address trust', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('defaults Cloudflare forwarding trust off and documents the origin restriction', () => {
    const example = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8')
    expect(example).toContain('GIVING_TRUST_CF_CONNECTING_IP=false')
    expect(example).toMatch(/origin accepts traffic exclusively from trusted Cloudflare proxies/u)
  })

  it('uses CF-Connecting-IP in production only after explicit trusted-proxy opt-in', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('GIVING_TRUST_CF_CONNECTING_IP', 'false')
    const headers = new Headers({ 'cf-connecting-ip': '203.0.113.10' })
    expect(() => trustedGivingClientAddress(headers)).toThrow(/unavailable/u)
    vi.stubEnv('GIVING_TRUST_CF_CONNECTING_IP', 'true')
    expect(trustedGivingClientAddress(headers)).toBe('203.0.113.10')
  })
})

describe('giving checkout limits', () => {
  beforeEach(() => {
    vi.stubEnv('GIVING_RATE_LIMIT_SECRET', 'r'.repeat(32))
    vi.stubEnv('GIVING_RATE_LIMIT_EXEMPT_IPS', '122.62.48.226,101.100.152.138')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('allows a human to retry ten times in one window before limiting the identity', async () => {
    const counts = new Map<string, number>()
    const store = {
      async increment(input: { scope: 'client' | 'identity' }) {
        const count = (counts.get(input.scope) ?? 0) + 1
        counts.set(input.scope, count)
        return count
      },
    }

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await expect(enforceGivingRateLimits({
        address: '203.0.113.10',
        email: 'giver@example.com',
        store,
        now: Date.parse('2026-08-17T07:41:00Z'),
      })).resolves.toBeUndefined()
    }

    await expect(enforceGivingRateLimits({
      address: '203.0.113.10',
      email: 'giver@example.com',
      store,
      now: Date.parse('2026-08-17T07:41:00Z'),
    })).rejects.toBeInstanceOf(GivingRateLimitError)
  })

  it.each(['203.0.113.10', '122.62.48.227', '101.100.152.139'])('limits non-exempt address %s after twenty distinct identities', async (address) => {
    const counts = new Map<string, number>()
    const store = {
      async increment(input: { bucketDigest: string }) {
        const count = (counts.get(input.bucketDigest) ?? 0) + 1
        counts.set(input.bucketDigest, count)
        return count
      },
    }

    for (let attempt = 0; attempt < 20; attempt += 1) {
      await expect(enforceGivingRateLimits({
        address,
        email: `giver-${attempt}@example.com`,
        store,
        now: Date.parse('2026-08-17T07:41:00Z'),
      })).resolves.toBeUndefined()
    }

    await expect(enforceGivingRateLimits({
      address,
      email: 'giver-21@example.com',
      store,
      now: Date.parse('2026-08-17T07:41:00Z'),
    })).rejects.toBeInstanceOf(GivingRateLimitError)
  })

  it.each(['203.0.113.10', '122.62.48.226', '101.100.152.138'])('retains authenticated member limits on %s', async (address) => {
    const counts = new Map<string, number>()
    const store = {
      async increment(input: { bucketDigest: string }) {
        const count = (counts.get(input.bucketDigest) ?? 0) + 1
        counts.set(input.bucketDigest, count)
        return count
      },
    }

    for (let attempt = 0; attempt < 50; attempt += 1) {
      await expect(enforceGivingRateLimits({
        address,
        email: 'member@example.com',
        memberSubject: 'auth0|member',
        store,
        now: Date.parse('2026-08-17T07:41:00Z'),
      })).resolves.toBeUndefined()
    }

    await expect(enforceGivingRateLimits({
      address,
      email: 'member@example.com',
      memberSubject: 'auth0|member',
      store,
      now: Date.parse('2026-08-17T07:41:00Z'),
    })).rejects.toBeInstanceOf(GivingRateLimitError)
  })

  it.each(['122.62.48.226', '101.100.152.138'])('allows hundreds of distinct givers on church Wi-Fi %s while retaining identity limits', async (address) => {
    const counts = new Map<string, number>()
    const increment = vi.fn(async (input: { bucketDigest: string; scope: 'client' | 'identity' }) => {
      const count = (counts.get(input.bucketDigest) ?? 0) + 1
      counts.set(input.bucketDigest, count)
      return count
    })
    const store = { increment }
    const now = Date.parse('2026-12-05T21:40:00Z')

    for (let giver = 0; giver < 300; giver += 1) {
      await expect(enforceGivingRateLimits({ address, email: `giver-${giver}@example.com`, store, now })).resolves.toBeUndefined()
    }
    expect(increment.mock.calls.every(([bucket]) => bucket.scope === 'identity')).toBe(true)

    // The first giver already used one attempt; their eleventh still fails.
    for (let attempt = 1; attempt < 10; attempt += 1) {
      await enforceGivingRateLimits({ address, email: 'giver-0@example.com', store, now })
    }
    await expect(enforceGivingRateLimits({ address, email: 'giver-0@example.com', store, now })).rejects.toBeInstanceOf(GivingRateLimitError)
  })

  it.each([undefined, '', 'invalid,*,122.62.48.0/24'])('keeps IP limits when exemptions are absent or invalid: %s', async (value) => {
    vi.stubEnv('GIVING_RATE_LIMIT_EXEMPT_IPS', value)
    const increment = vi.fn(async () => 21)
    await expect(enforceGivingRateLimits({ address: '122.62.48.226', email: 'giver@example.com', store: { increment } })).rejects.toBeInstanceOf(GivingRateLimitError)
    expect(increment).toHaveBeenCalledWith(expect.objectContaining({ scope: 'client' }))
  })

  it('uses the configured addresses, trims whitespace and removes old exemptions', async () => {
    vi.stubEnv('GIVING_RATE_LIMIT_EXEMPT_IPS', ' invalid, 203.0.113.42 , ')
    const increment = vi.fn(async (input: { scope: 'client' | 'identity' }) => input.scope === 'client' ? 21 : 1)
    await expect(enforceGivingRateLimits({ address: '203.0.113.42', email: 'giver@example.com', store: { increment } })).resolves.toBeUndefined()
    expect(increment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scope: 'identity' }))
    await expect(enforceGivingRateLimits({ address: '122.62.48.226', email: 'giver@example.com', store: { increment } })).rejects.toBeInstanceOf(GivingRateLimitError)
  })
})
