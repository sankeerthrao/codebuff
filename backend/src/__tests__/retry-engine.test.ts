import { describe, test, expect, beforeEach } from 'bun:test'
import { withRetry, isRetryableError, CircuitBreaker, CircuitBreakerOpenError, type RetryContext } from '../resilience/retry-engine'

describe('isRetryableError', () => {
  test('detects rate limit errors', () => {
    expect(isRetryableError(new Error('rate_limit exceeded'))).toBe(true)
    expect(isRetryableError(new Error('429 Too Many Requests'))).toBe(true)
  })
  test('detects timeout errors', () => {
    expect(isRetryableError(new Error('ECONNRESET'))).toBe(true)
    expect(isRetryableError(new Error('socket hang up'))).toBe(true)
  })
  test('rejects non-retryable errors', () => {
    expect(isRetryableError(new Error('Invalid API key'))).toBe(false)
    expect(isRetryableError(null)).toBe(false)
  })
})

describe('withRetry', () => {
  test('succeeds on first attempt', async () => {
    const r = await withRetry(async () => 'ok')
    expect(r.success).toBe(true)
    expect(r.result).toBe('ok')
    expect(r.totalAttempts).toBe(1)
  })

  test('retries on retryable error', async () => {
    let calls = 0
    const r = await withRetry(async () => { calls++; if (calls < 3) throw new Error('rate_limit'); return 'ok' }, { baseDelayMs: 10 })
    expect(r.success).toBe(true)
    expect(r.totalAttempts).toBe(3)
  })

  test('fails after max retries', async () => {
    const r = await withRetry(async () => { throw new Error('rate_limit') }, { maxRetries: 2, baseDelayMs: 10 })
    expect(r.success).toBe(false)
    expect(r.totalAttempts).toBe(3)
  })

  test('does not retry non-retryable errors', async () => {
    let calls = 0
    const r = await withRetry(async () => { calls++; throw new Error('Invalid key') }, { baseDelayMs: 10 })
    expect(r.success).toBe(false)
    expect(calls).toBe(1)
  })

  test('escalates strategy through attempts', async () => {
    const ctxs: RetryContext[] = []
    await withRetry(async (ctx) => { ctxs.push({...ctx}); if (ctx.attempt < 2) throw new Error('rate_limit'); return 'ok' },
      { maxRetries: 3, baseDelayMs: 10 }, { currentModel: 'openai/gpt-5-mini' })
    expect(ctxs[0].strategy).toBe('same-model')
    expect(ctxs[1].strategy).toBe('adjusted-temperature')
    expect(ctxs[2].strategy).toBe('model-escalation')
  })
})

describe('CircuitBreaker', () => {
  let breaker: CircuitBreaker
  beforeEach(() => { breaker = new CircuitBreaker(3, 100, 2) })

  test('starts closed', () => { expect(breaker.getState()).toBe('closed') })

  test('opens after failure threshold', async () => {
    for (let i = 0; i < 3; i++) { try { await breaker.execute(async () => { throw new Error('fail') }) } catch {} }
    expect(breaker.getState()).toBe('open')
  })

  test('rejects in open state', async () => {
    for (let i = 0; i < 3; i++) { try { await breaker.execute(async () => { throw new Error('fail') }) } catch {} }
    await expect(breaker.execute(async () => 'ok')).rejects.toThrow(CircuitBreakerOpenError)
  })

  test('transitions to half-open after timeout', async () => {
    for (let i = 0; i < 3; i++) { try { await breaker.execute(async () => { throw new Error('fail') }) } catch {} }
    await new Promise(r => setTimeout(r, 150))
    const result = await breaker.execute(async () => 'recovered')
    expect(result).toBe('recovered')
  })

  test('closes after success threshold in half-open', async () => {
    for (let i = 0; i < 3; i++) { try { await breaker.execute(async () => { throw new Error('fail') }) } catch {} }
    await new Promise(r => setTimeout(r, 150))
    await breaker.execute(async () => 'ok')
    await breaker.execute(async () => 'ok')
    expect(breaker.getState()).toBe('closed')
  })
})
