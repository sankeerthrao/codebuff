/**
 * Cost Optimization Engine
 *
 * Intelligently routes tasks to the cheapest model that meets quality requirements.
 * Tracks performance history per model/task combo for data-driven decisions.
 */

export type ModelTier = 'nano' | 'mini' | 'standard' | 'premium' | 'ultra'
export type TaskComplexity = 'trivial' | 'simple' | 'medium' | 'complex' | 'expert'
export type ModelCapability = 'code-generation' | 'code-review' | 'planning' | 'file-search' | 'reasoning' | 'multimodal'

export interface ModelPricing {
  modelId: string
  inputPricePerMToken: number
  outputPricePerMToken: number
  tier: ModelTier
  maxContextWindow: number
  capabilities: ModelCapability[]
}

export interface TaskProfile {
  taskType: string
  complexity: TaskComplexity
  estimatedInputTokens: number
  estimatedOutputTokens: number
  requiredCapabilities: ModelCapability[]
  qualityThreshold: number
}

export interface CostEstimate {
  modelId: string
  estimatedCostCredits: number
  tier: ModelTier
  confidence: number
}

export interface ModelPerformanceRecord {
  modelId: string
  taskType: string
  complexity: TaskComplexity
  successRate: number
  averageCostCredits: number
  qualityScore: number
  sampleCount: number
}

export interface OptimizationResult {
  recommendedModel: string
  estimatedCost: CostEstimate
  alternatives: CostEstimate[]
  reasoning: string
  potentialSavings: number
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  'openai/gpt-5-nano': { modelId: 'openai/gpt-5-nano', inputPricePerMToken: 0.1, outputPricePerMToken: 0.4, tier: 'nano', maxContextWindow: 128_000, capabilities: ['code-generation', 'file-search'] },
  'openai/gpt-5-mini': { modelId: 'openai/gpt-5-mini', inputPricePerMToken: 0.4, outputPricePerMToken: 1.6, tier: 'mini', maxContextWindow: 128_000, capabilities: ['code-generation', 'code-review', 'file-search', 'reasoning'] },
  'openai/gpt-5': { modelId: 'openai/gpt-5', inputPricePerMToken: 2, outputPricePerMToken: 8, tier: 'standard', maxContextWindow: 128_000, capabilities: ['code-generation', 'code-review', 'planning', 'file-search', 'reasoning', 'multimodal'] },
  'anthropic/claude-4-haiku': { modelId: 'anthropic/claude-4-haiku', inputPricePerMToken: 0.8, outputPricePerMToken: 4, tier: 'mini', maxContextWindow: 200_000, capabilities: ['code-generation', 'code-review', 'file-search'] },
  'anthropic/claude-4-sonnet': { modelId: 'anthropic/claude-4-sonnet', inputPricePerMToken: 3, outputPricePerMToken: 15, tier: 'standard', maxContextWindow: 200_000, capabilities: ['code-generation', 'code-review', 'planning', 'file-search', 'reasoning', 'multimodal'] },
  'anthropic/claude-4-opus': { modelId: 'anthropic/claude-4-opus', inputPricePerMToken: 15, outputPricePerMToken: 75, tier: 'ultra', maxContextWindow: 200_000, capabilities: ['code-generation', 'code-review', 'planning', 'file-search', 'reasoning', 'multimodal'] },
  'google/gemini-2.5-flash': { modelId: 'google/gemini-2.5-flash', inputPricePerMToken: 0.15, outputPricePerMToken: 0.6, tier: 'nano', maxContextWindow: 1_000_000, capabilities: ['code-generation', 'file-search', 'reasoning'] },
  'google/gemini-2.5-pro': { modelId: 'google/gemini-2.5-pro', inputPricePerMToken: 1.25, outputPricePerMToken: 10, tier: 'standard', maxContextWindow: 1_000_000, capabilities: ['code-generation', 'code-review', 'planning', 'file-search', 'reasoning', 'multimodal'] },
}

const COMPLEXITY_MIN_TIER: Record<TaskComplexity, ModelTier> = {
  trivial: 'nano', simple: 'nano', medium: 'mini', complex: 'standard', expert: 'premium',
}
const TIER_ORDER: ModelTier[] = ['nano', 'mini', 'standard', 'premium', 'ultra']

export class CostOptimizer {
  private history: ModelPerformanceRecord[] = []

  estimateCost(modelId: string, inputTokens: number, outputTokens: number): CostEstimate | undefined {
    const p = MODEL_PRICING[modelId]
    if (!p) return undefined
    const cost = (inputTokens / 1e6) * p.inputPricePerMToken + (outputTokens / 1e6) * p.outputPricePerMToken
    return { modelId, estimatedCostCredits: Math.ceil(cost * 100), tier: p.tier, confidence: 0.8 }
  }

  classifyComplexity(prompt: string, fileCount: number, tokens: number): TaskComplexity {
    if (prompt.length < 100 && fileCount <= 1 && tokens < 2000) return 'trivial'
    if (prompt.length < 300 && fileCount <= 3 && tokens < 10_000) return 'simple'
    if (prompt.length < 1000 && fileCount <= 10 && tokens < 50_000) return 'medium'
    if (prompt.length < 3000 && fileCount <= 30 && tokens < 150_000) return 'complex'
    return 'expert'
  }

  optimizeForTask(task: TaskProfile): OptimizationResult {
    const minTierIdx = TIER_ORDER.indexOf(COMPLEXITY_MIN_TIER[task.complexity])
    const eligible = Object.values(MODEL_PRICING).filter(m => {
      if (TIER_ORDER.indexOf(m.tier) < minTierIdx) return false
      if (!task.requiredCapabilities.every(c => m.capabilities.includes(c))) return false
      if (task.estimatedInputTokens > m.maxContextWindow) return false
      return true
    })

    if (eligible.length === 0) {
      const fallback = 'anthropic/claude-4-sonnet'
      return { recommendedModel: fallback, estimatedCost: this.estimateCost(fallback, task.estimatedInputTokens, task.estimatedOutputTokens)!, alternatives: [], reasoning: 'No eligible models, using fallback', potentialSavings: 0 }
    }

    const scored = eligible.map(m => {
      const est = this.estimateCost(m.modelId, task.estimatedInputTokens, task.estimatedOutputTokens)!
      const hist = this.getPerformance(m.modelId, task.taskType, task.complexity)
      const costScore = 1 / (est.estimatedCostCredits + 1)
      const quality = hist ? (hist.qualityScore >= task.qualityThreshold ? hist.qualityScore : 0) : 0.7
      const reliability = hist ? hist.successRate : 0.8
      return { model: m, estimate: est, score: costScore * 0.4 + quality * 0.35 + reliability * 0.25 }
    }).sort((a, b) => b.score - a.score)

    const best = scored[0]
    const opusCost = this.estimateCost('anthropic/claude-4-opus', task.estimatedInputTokens, task.estimatedOutputTokens)
    const savings = opusCost && best.estimate.estimatedCostCredits > 0
      ? Math.max(0, Math.round((1 - best.estimate.estimatedCostCredits / opusCost.estimatedCostCredits) * 100)) : 0

    return {
      recommendedModel: best.model.modelId,
      estimatedCost: best.estimate,
      alternatives: scored.slice(1, 4).map(s => s.estimate),
      reasoning: `Selected ${best.model.modelId} (${best.model.tier}) for cost-quality optimization`,
      potentialSavings: savings,
    }
  }

  recordPerformance(r: ModelPerformanceRecord): void {
    const idx = this.history.findIndex(h => h.modelId === r.modelId && h.taskType === r.taskType && h.complexity === r.complexity)
    if (idx >= 0) {
      const h = this.history[idx]
      const a = 0.3
      this.history[idx] = { ...r, successRate: h.successRate * (1-a) + r.successRate * a, averageCostCredits: h.averageCostCredits * (1-a) + r.averageCostCredits * a, qualityScore: h.qualityScore * (1-a) + r.qualityScore * a, sampleCount: h.sampleCount + 1 }
    } else { this.history.push(r) }
    if (this.history.length > 1000) this.history = this.history.slice(-1000)
  }

  getPerformance(modelId: string, taskType: string, complexity: TaskComplexity): ModelPerformanceRecord | undefined {
    return this.history.find(h => h.modelId === modelId && h.taskType === taskType && h.complexity === complexity)
  }

  clear(): void { this.history = [] }
}

export const costOptimizer = new CostOptimizer()
