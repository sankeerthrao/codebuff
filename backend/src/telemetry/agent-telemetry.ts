/**
 * Agent Performance Telemetry System
 *
 * Real-time metrics for every agent step: latency, token usage,
 * cost, success rates, and percentile calculations.
 */

export interface AgentStepMetric {
  agentId: string
  agentType: string
  stepId: string
  sessionId: string
  userId: string | undefined
  startTime: number
  endTime: number
  durationMs: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  creditsUsed: number
  toolCallCount: number
  toolCallErrors: number
  modelUsed: string
  status: 'success' | 'error' | 'timeout' | 'cancelled'
  errorMessage?: string
}

export interface SessionMetrics {
  sessionId: string
  userId: string | undefined
  agentType: string
  startTime: number
  endTime?: number
  totalDurationMs: number
  totalSteps: number
  totalCreditsUsed: number
  totalInputTokens: number
  totalOutputTokens: number
  totalToolCalls: number
  totalToolCallErrors: number
  successRate: number
  averageStepDurationMs: number
  modelsUsed: string[]
  status: 'running' | 'completed' | 'failed'
}

export interface AggregatedMetrics {
  timeWindowMs: number
  totalSessions: number
  totalSteps: number
  averageSessionDurationMs: number
  averageStepDurationMs: number
  totalCreditsUsed: number
  averageCreditsPerSession: number
  totalInputTokens: number
  totalOutputTokens: number
  successRate: number
  modelDistribution: Record<string, number>
  p50LatencyMs: number
  p95LatencyMs: number
  p99LatencyMs: number
}

function getPercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.ceil(sorted.length * p) - 1
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))]
}

const MAX_STEPS = 10_000
const MAX_SESSIONS = 1_000

export class AgentTelemetryCollector {
  private stepMetrics: AgentStepMetric[] = []
  private sessionMap: Map<string, SessionMetrics> = new Map()
  private listeners: Set<(m: AgentStepMetric) => void> = new Set()

  recordStep(metric: AgentStepMetric): void {
    this.stepMetrics.push(metric)
    if (this.stepMetrics.length > MAX_STEPS) {
      this.stepMetrics = this.stepMetrics.slice(-MAX_STEPS)
    }
    this.updateSession(metric)
    for (const fn of this.listeners) {
      try { fn(metric) } catch {}
    }
  }

  startSession(sessionId: string, userId: string | undefined, agentType: string): void {
    this.sessionMap.set(sessionId, {
      sessionId, userId, agentType,
      startTime: Date.now(),
      totalDurationMs: 0, totalSteps: 0, totalCreditsUsed: 0,
      totalInputTokens: 0, totalOutputTokens: 0,
      totalToolCalls: 0, totalToolCallErrors: 0,
      successRate: 1, averageStepDurationMs: 0,
      modelsUsed: [], status: 'running',
    })
    if (this.sessionMap.size > MAX_SESSIONS) {
      const oldest = [...this.sessionMap.entries()].sort((a, b) => a[1].startTime - b[1].startTime)[0]
      if (oldest) this.sessionMap.delete(oldest[0])
    }
  }

  endSession(sessionId: string, status: 'completed' | 'failed' = 'completed'): SessionMetrics | undefined {
    const s = this.sessionMap.get(sessionId)
    if (!s) return undefined
    s.endTime = Date.now()
    s.totalDurationMs = s.endTime - s.startTime
    s.status = status
    return s
  }

  getSession(sessionId: string): SessionMetrics | undefined {
    return this.sessionMap.get(sessionId)
  }

  getRecentSteps(limit = 100): AgentStepMetric[] {
    return this.stepMetrics.slice(-limit)
  }

  getAggregated(windowMs = 5 * 60 * 1000): AggregatedMetrics {
    const cutoff = Date.now() - windowMs
    const steps = this.stepMetrics.filter(m => m.startTime >= cutoff)
    const sessions = [...this.sessionMap.values()].filter(s => s.startTime >= cutoff)
    const latencies = steps.map(m => m.durationMs).sort((a, b) => a - b)
    const successes = steps.filter(m => m.status === 'success').length
    const models: Record<string, number> = {}
    for (const s of steps) models[s.modelUsed] = (models[s.modelUsed] || 0) + 1

    return {
      timeWindowMs: windowMs,
      totalSessions: sessions.length,
      totalSteps: steps.length,
      averageSessionDurationMs: sessions.length ? sessions.reduce((s, x) => s + x.totalDurationMs, 0) / sessions.length : 0,
      averageStepDurationMs: steps.length ? steps.reduce((s, m) => s + m.durationMs, 0) / steps.length : 0,
      totalCreditsUsed: steps.reduce((s, m) => s + m.creditsUsed, 0),
      averageCreditsPerSession: sessions.length ? sessions.reduce((s, x) => s + x.totalCreditsUsed, 0) / sessions.length : 0,
      totalInputTokens: steps.reduce((s, m) => s + m.inputTokens, 0),
      totalOutputTokens: steps.reduce((s, m) => s + m.outputTokens, 0),
      successRate: steps.length ? successes / steps.length : 1,
      modelDistribution: models,
      p50LatencyMs: getPercentile(latencies, 0.5),
      p95LatencyMs: getPercentile(latencies, 0.95),
      p99LatencyMs: getPercentile(latencies, 0.99),
    }
  }

  onMetric(fn: (m: AgentStepMetric) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  clear(): void {
    this.stepMetrics = []
    this.sessionMap.clear()
    this.listeners.clear()
  }

  private updateSession(m: AgentStepMetric): void {
    const s = this.sessionMap.get(m.sessionId)
    if (!s) return
    s.totalSteps++
    s.totalCreditsUsed += m.creditsUsed
    s.totalInputTokens += m.inputTokens
    s.totalOutputTokens += m.outputTokens
    s.totalToolCalls += m.toolCallCount
    s.totalToolCallErrors += m.toolCallErrors
    s.totalDurationMs = Date.now() - s.startTime
    if (!s.modelsUsed.includes(m.modelUsed)) s.modelsUsed.push(m.modelUsed)
    const sessionSteps = this.stepMetrics.filter(x => x.sessionId === m.sessionId)
    s.successRate = sessionSteps.length ? sessionSteps.filter(x => x.status === 'success').length / sessionSteps.length : 1
    s.averageStepDurationMs = sessionSteps.reduce((sum, x) => sum + x.durationMs, 0) / sessionSteps.length
  }
}

export const agentTelemetry = new AgentTelemetryCollector()
