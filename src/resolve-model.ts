import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createMistral } from '@ai-sdk/mistral'
import { createGateway, type LanguageModel } from 'ai'

const DEFAULT_MODELS: Record<string, string> = {
  anthropic: 'claude-sonnet-4-6',
  openai: 'gpt-4.1',
  google: 'gemini-2.5-flash',
  mistral: 'mistral-large-latest',
}

const SUPPORTED_PROVIDERS = new Set(Object.keys(DEFAULT_MODELS))

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** The API key is sent to this address, so it must be encrypted or local. */
export function parseBaseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Invalid base-url: it must be a full URL')
  }
  const isLocal = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)
  if (url.protocol !== 'https:' && !isLocal) {
    throw new Error('Invalid base-url: it must use https, except for localhost')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(
      'Invalid base-url: it must not contain credentials, a query, or a fragment',
    )
  }
  return url.href.replace(/\/+$/, '')
}

export function resolveModel(
  provider: string,
  model: string | undefined,
  apiKey: string,
  baseUrl?: string,
): LanguageModel {
  if (provider === 'openai-compatible') {
    if (!model || !baseUrl) {
      throw new Error(
        'The openai-compatible provider requires both "base-url" and "model"',
      )
    }
    // Most compatible services only support Chat Completions, not the newer
    // Responses API that createOpenAI uses by default
    return createOpenAI({
      apiKey,
      baseURL: parseBaseUrl(baseUrl),
      name: 'openai-compatible',
    }).chat(model)
  }

  if (baseUrl) {
    throw new Error('"base-url" only works with the openai-compatible provider')
  }

  if (provider === 'gateway') {
    if (!model) {
      throw new Error(
        'Gateway provider requires an explicit model (e.g. "anthropic/claude-sonnet-4-6")',
      )
    }
    const gw = createGateway({ apiKey })
    return gw(model)
  }

  if (!SUPPORTED_PROVIDERS.has(provider)) {
    throw new Error(
      `Unknown provider "${provider}". Supported: ${[...SUPPORTED_PROVIDERS].join(', ')}, gateway, openai-compatible`,
    )
  }

  const modelId = model || DEFAULT_MODELS[provider]

  switch (provider) {
    case 'anthropic': {
      const p = createAnthropic({ apiKey })
      return p(modelId)
    }
    case 'openai': {
      const p = createOpenAI({ apiKey })
      return p(modelId)
    }
    case 'google': {
      const p = createGoogleGenerativeAI({ apiKey })
      return p(modelId)
    }
    case 'mistral': {
      const p = createMistral({ apiKey })
      return p(modelId)
    }
    default:
      throw new Error(`Unhandled provider: ${provider}`)
  }
}
