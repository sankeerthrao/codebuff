import { describe, test, expect, beforeEach } from 'bun:test'
import { AgentTelemetryCollector, type AgentStepMetric } from '../telemetry/agent-telemetry'

function mockStep(overrides: Partial<AgentStepMetric> = {}): AgentStepMetric {
  return {
    agentId: 'agent-1', agentType: 'base', stepId: `step-${Math.random()}`,
    sessionId: 'session-1', userId: 'user-1',
    startTime: Date.now() - 1000, endTime: Date.now(), durationMs: 1000,
    inputTokens: 500, outputTokens: 200, totalTokens: 700, creditsUsed: 10,
    toolCallCount: 3, toolCallErrors: 0, modelUsed: 'anthropic/claude-4-sonnet',
    status: 'success', ...overrides,
  }
}

describe('AgentTelemetryCollector', () => {
  let collector: AgentTelemetryCollector

  beforeEach(() => {
    collector = new AgentTelemetryCollector()
  })

  test('records and retrieves step metrics', () => {
    collector.recordStep(mockStep())
    expect(collector.getRecentSteps()).toHaveLength(1)
  })

  test('starts and ends sessions', () => {
    collector.startSession('s1', 'u1', 'base')
    const s = collector.getSession('s1')
    expect(s).toBeDefined()
    expect(s!.status).toBe('running')
    const ended = collector.endSession('s1')
    expect(ended!.status).toBe('completed')
  })

  test('accumulates session metrics from steps', () => {
    collector.startSession('s1', 'u1', 'base')
    collector.recordStep(mockStep({ sessionId: 's1', creditsUsed: 10, inputTokens: 500 }))
    collector.recordStep(mockStep({ sessionId: 's1', creditsUsed: 15, inputTokens: 600 }))
    const s = collector.getSession('s1')!
    expect(s.totalSteps).toBe(2)
    expect(s.totalCreditsUsed).toBe(25)
    expect(s.totalInputTokens).toBe(1100)
  })

  test('tracks model distribution', () => {
    collector.startSession('s1', 'u1', 'base')
    collector.recordStep(mockStep({ sessionId: 's1', modelUsed: 'model-a' }))
    collector.recordStep(mockStep({ sessionId: 's1', modelUsed: 'model-b' }))
    const s = collector.getSession('s1')!
    expect(s.modelsUsed).toContain('model-a')
    expect(s.modelsUsed).toContain('model-b')
  })

  test('calculates success rate', () => {
    collector.startSession('s1', 'u1', 'base')
    collector.recordStep(mockStep({ sessionId: 's1', status: 'success' }))
    collector.recordStep(mockStep({ sessionId: 's1', status: 'success' }))
    collector.recordStep(mockStep({ sessionId: 's1', status: 'error' }))
    expect(collector.getSession('s1')!.successRate).toBeCloseTo(2 / 3, 2)
  })

  test('calculates aggregated metrics with percentiles', () => {
    collector.startSession('s1', 'u1', 'base')
    for (let i = 1; i <= 10; i++) {
      collector.recordStep(mockStep({ sessionId: 's1', durationMs: i * 100 }))
    }
    const agg = collector.getAggregated()
    expect(agg.totalSteps).toBe(10)
    expect(agg.p50LatencyMs).toBe(500)
    expect(agg.p99LatencyMs).toBe(1000)
  })

  test('notifies listeners and supports unsubscribe', () => {
    const received: AgentStepMetric[] = []
    const unsub = collector.onMetric(m => received.push(m))
    collector.recordStep(mockStep())
    expect(received).toHaveLength(1)
    unsub()
    collector.recordStep(mockStep())
    expect(received).toHaveLength(1)
  })

  test('returns empty metrics when no data', () => {
    const agg = collector.getAggregated()
    expect(agg.totalSteps).toBe(0)
    expect(agg.successRate).toBe(1)
    expect(agg.p50LatencyMs).toBe(0)
  })
})
