/**
 * Self-Healing Retry Engine with Circuit Breaker
 *
 * Automatic recovery with strategy escalation: same model → adjusted temp → model escalation.
 * Circuit breaker prevents cascading failures.
 */

export interface RetryPolicy {
  maxRetries: number
  baseDelayMs: number
  maxDelayMs: number
  jitterFactor: number
  enableModelEscalation: boolean
  shouldRetry?: (error: unknown, attempt: number) => boolean
}

export type RetryStrategy = 'same-model' | 'adjusted-temperature' | 'model-escalation' | 'final-attempt'

export interface RetryContext {
  attempt: number
  totalAttempts: number
  lastError: unknown
  strategy: RetryStrategy
  modelUsed: string
  escalatedModel?: string
}

export interface RetryResult<T> {
  success: boolean
  result?: T
  totalAttempts: number
  totalDurationMs: number
  strategies: RetryStrategy[]
  finalError?: unknown
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 3, baseDelayMs: 1000, maxDelayMs: 30_000,
  jitterFactor: 0.25, enableModelEscalation: true,
}

export const MODEL_ESCALATION: Record<string, string> = {
  'openai/gpt-5-nano': 'openai/gpt-5-mini',
  'openai/gpt-5-mini': 'openai/gpt-5',
  'anthropic/claude-4-haiku': 'anthropic/claude-4-sonnet',
  'anthropic/claude-4-sonnet': 'anthropic/claude-4-opus',
  'google/gemini-2.5-flash': 'google/gemini-2.5-pro',
}

const RETRYABLE_PATTERNS = [
  'rate_limit', 'Rate limit', '429', '503', '500', '502',
  'timeout', 'TIMEOUT', 'ECONNRESET', 'ECONNREFUSED',
  'socket hang up', 'overloaded', 'capacity',
]

export function isRetryableError(error: unknown): boolean {
  if (!error) return false
  const msg = error instanceof Error ? error.message : String(error)
  return RETRYABLE_PATTERNS.some(p => msg.toLowerCase().includes(p.toLowerCase()))
}

function getStrategy(attempt: number, max: number, escalation: boolean): RetryStrategy {
  if (attempt === 0) return 'same-model'
  if (attempt === 1) return 'adjusted-temperature'
  if (escalation && attempt < max) return 'model-escalation'
  return 'final-attempt'
}

export async function withRetry<T>(
  fn: (ctx: RetryContext) => Promise<T>,
  policy: Partial<RetryPolicy> = {},
  opts: { currentModel?: string } = {},
): Promise<RetryResult<T>> {
  const p = { ...DEFAULT_RETRY_POLICY, ...policy }
  const strategies: RetryStrategy[] = []
  const start = Date.now()
  let lastError: unknown = null

  for (let attempt = 0; attempt <= p.maxRetries; attempt++) {
    const strategy = getStrategy(attempt, p.maxRetries, p.enableModelEscalation)
    strategies.push(strategy)
    const escalatedModel = (strategy === 'model-escalation' || strategy === 'final-attempt')
      ? MODEL_ESCALATION[opts.currentModel || ''] : undefined
    const ctx: RetryContext = {
      attempt, totalAttempts: p.maxRetries + 1, lastError, strategy,
      modelUsed: opts.currentModel || 'unknown', escalatedModel,
    }
    try {
      const result = await fn(ctx)
      return { success: true, result, totalAttempts: attempt + 1, totalDurationMs: Date.now() - start, strategies }
    } catch (error) {
      lastError = error
      const shouldRetry = attempt < p.maxRetries && (p.shouldRetry ? p.shouldRetry(error, attempt) : isRetryableError(error))
      if (!shouldRetry) break
      const delay = Math.max(0, Math.round(
        Math.min(p.baseDelayMs * Math.pow(2, attempt), p.maxDelayMs) * (1 + p.jitterFactor * (Math.random() * 2 - 1))
      ))
      await new Promise(r => setTimeout(r, delay))
    }
  }
  return { success: false, totalAttempts: strategies.length, totalDurationMs: Date.now() - start, strategies, finalError: lastError }
}

// Circuit Breaker
export type CircuitState = 'closed' | 'open' | 'half-open'

export class CircuitBreaker {
  private state: CircuitState = 'closed'
  private failureCount = 0
  private successCount = 0
  private lastFailureTime = 0

  constructor(
    private failureThreshold = 5,
    private resetTimeoutMs = 60_000,
    private successThreshold = 2,
  ) {}

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === 'open') {
      if (Date.now() - this.lastFailureTime >= this.resetTimeoutMs) {
        this.state = 'half-open'
        this.successCount = 0
      } else {
        throw new CircuitBreakerOpenError('Circuit breaker is open')
      }
    }
    try {
      const result = await fn()
      if (this.state === 'half-open') {
        this.successCount++
        if (this.successCount >= this.successThreshold) { this.state = 'closed'; this.failureCount = 0 }
      } else { this.failureCount = 0 }
      return result
    } catch (error) {
      this.failureCount++
      this.lastFailureTime = Date.now()
      if (this.state === 'half-open') this.state = 'open'
      else if (this.failureCount >= this.failureThreshold) this.state = 'open'
      throw error
    }
  }

  getState(): CircuitState { return this.state }
  getFailureCount(): number { return this.failureCount }
  reset(): void { this.state = 'closed'; this.failureCount = 0; this.successCount = 0 }
}

export class CircuitBreakerOpenError extends Error {
  constructor(msg: string) { super(msg); this.name = 'CircuitBreakerOpenError' }
}
