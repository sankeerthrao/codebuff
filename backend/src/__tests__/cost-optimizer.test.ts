import { describe, test, expect, beforeEach } from 'bun:test'
import { CostOptimizer, type TaskProfile } from '../cost-optimizer/cost-optimizer'

describe('CostOptimizer', () => {
  let optimizer: CostOptimizer
  beforeEach(() => { optimizer = new CostOptimizer() })

  test('estimates cost for known model', () => {
    const est = optimizer.estimateCost('openai/gpt-5-nano', 10_000, 2_000)
    expect(est).toBeDefined()
    expect(est!.estimatedCostCredits).toBeGreaterThan(0)
    expect(est!.tier).toBe('nano')
  })

  test('returns undefined for unknown model', () => {
    expect(optimizer.estimateCost('unknown/model', 10_000, 2_000)).toBeUndefined()
  })

  test('classifies task complexity', () => {
    expect(optimizer.classifyComplexity('Fix typo', 1, 500)).toBe('trivial')
    expect(optimizer.classifyComplexity('Add validation function', 2, 5000)).toBe('simple')
    expect(optimizer.classifyComplexity('a'.repeat(2000), 25, 100_000)).toBe('complex')
  })

  test('recommends cheaper model for trivial tasks', () => {
    const task: TaskProfile = { taskType: 'edit', complexity: 'trivial', estimatedInputTokens: 1000, estimatedOutputTokens: 500, requiredCapabilities: ['code-generation'], qualityThreshold: 0.6 }
    const r = optimizer.optimizeForTask(task)
    expect(r.recommendedModel).toBeDefined()
    expect(r.estimatedCost.estimatedCostCredits).toBeGreaterThan(0)
  })

  test('recommends powerful model for complex tasks', () => {
    const task: TaskProfile = { taskType: 'refactor', complexity: 'complex', estimatedInputTokens: 100_000, estimatedOutputTokens: 50_000, requiredCapabilities: ['code-generation', 'planning', 'reasoning'], qualityThreshold: 0.9 }
    const r = optimizer.optimizeForTask(task)
    const tierIdx = ['nano', 'mini', 'standard', 'premium', 'ultra'].indexOf(r.estimatedCost.tier)
    expect(tierIdx).toBeGreaterThanOrEqual(2)
  })

  test('calculates potential savings', () => {
    const task: TaskProfile = { taskType: 'edit', complexity: 'simple', estimatedInputTokens: 5000, estimatedOutputTokens: 2000, requiredCapabilities: ['code-generation'], qualityThreshold: 0.6 }
    const r = optimizer.optimizeForTask(task)
    expect(r.potentialSavings).toBeGreaterThanOrEqual(0)
  })

  test('records and uses performance history', () => {
    optimizer.recordPerformance({ modelId: 'openai/gpt-5-nano', taskType: 'edit', complexity: 'simple', successRate: 0.2, averageCostCredits: 1, qualityScore: 0.1, sampleCount: 10 })
    optimizer.recordPerformance({ modelId: 'openai/gpt-5-mini', taskType: 'edit', complexity: 'simple', successRate: 0.98, averageCostCredits: 5, qualityScore: 0.95, sampleCount: 10 })
    const task: TaskProfile = { taskType: 'edit', complexity: 'simple', estimatedInputTokens: 5000, estimatedOutputTokens: 2000, requiredCapabilities: ['code-generation'], qualityThreshold: 0.5 }
    const r = optimizer.optimizeForTask(task)
    expect(r.recommendedModel).not.toBe('openai/gpt-5-nano')
  })
})
