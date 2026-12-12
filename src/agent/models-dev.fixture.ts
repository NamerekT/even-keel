import { catalogueOf } from './models-dev.js'

const effort = (...values: string[]) => [{ type: 'effort', values }]
const model = (name: string, family: string, release_date: string, rest: Record<string, unknown> = {}) => ({ name, family, release_date, reasoning: true, limit: { context: 1_000_000, output: 128_000 }, cost: { input: 2, output: 10 }, ...rest })
const opus = (canonical?: string) => model('Claude Opus 5.5', 'claude-opus', '2026-09-22', { reasoning_options: effort('low', 'medium', 'high', 'xhigh', 'max'), ...(canonical && { canonical_model_id: canonical }) })
const sol = (canonical?: string) => model('GPT-6.1 Sol', 'gpt-sol', '2026-09-29', { reasoning_options: effort('low', 'medium', 'high', 'xhigh', 'max'), limit: { context: 1_050_000 }, ...(canonical && { canonical_model_id: canonical }) })

/** A few models of models.dev's `api.json` in its own shape. */
export const MODELS_DEV_BODY = {
  anthropic: {
    models: {
      'claude-opus-5-5': opus('anthropic/claude-opus-5-5'),
      'claude-opus-4-8': model('Claude Opus 4.8', 'claude-opus', '2026-05-28'),
      'claude-opus-4-5': model('Claude Opus 4.5', 'claude-opus', '2025-11-24', { status: 'deprecated' }),
      'claude-haiku-5-5': model('Claude Haiku 5.5', 'claude-haiku', '2026-10-07', { canonical_model_id: 'anthropic/claude-haiku-5-5', limit: { context: 200_000 } }),
    },
  },
  openai: {
    models: {
      'gpt-6.2-sol': model('GPT-6.2 Sol', 'gpt-sol', '2026-11-17'),
      'gpt-6.2-sol-healthcare': model('GPT-6.2 Sol Healthcare', 'gpt-sol', '2026-11-24'),
      'gpt-6.1-sol': sol(),
      'gpt-6-luna': model('GPT-6 Luna', 'gpt-luna', '2026-09-22', { canonical_model_id: 'openai/gpt-6-luna' }),
    },
  },
  'github-copilot': {
    models: {
      'claude-opus-5.5': opus('anthropic/claude-opus-5-5'),
      'claude-opus-4.8': model('Claude Opus 4.8', 'claude-opus', '2026-05-28', { canonical_model_id: 'anthropic/claude-opus-4-8' }),
      'gpt-6.1-sol': sol('openai/gpt-6.1-sol'),
    },
  },
  openrouter: {
    models: {
      'anthropic/claude-opus-5.5': opus('anthropic/claude-opus-5-5'),
      'openai/gpt-6.1-sol': sol('openai/gpt-6.1-sol'),
      'minimax/minimax-m3': model('MiniMax: MiniMax-M3', 'minimax-m', '2026-06-01', { canonical_model_id: 'minimax/MiniMax-M3' }),
      'minimax/minimax-m3:free': model('MiniMax: MiniMax-M3 (free)', 'minimax-m', '2026-06-01', { canonical_model_id: 'minimax/MiniMax-M3', cost: { input: 0, output: 0 } }),
    },
  },
  opencode: {
    models: {
      'claude-opus-5-5': opus('anthropic/claude-opus-5-5'),
      'minimax-m3-free': model('MiniMax-M3 Free', 'minimax-m-free', '2026-06-01', { canonical_model_id: 'minimax/MiniMax-M3', cost: { input: 0, output: 0 } }),
    },
  },
}

export const MODELS_DEV = catalogueOf(MODELS_DEV_BODY)
