// Agent configuration. The agent never reads process.env: the host (the
// worker, the evals runner) resolves secrets and passes them in, which keeps
// the worker's rule that secrets live only in worker/src/secrets.ts.

export const ZAI_BASE_URL = 'https://api.z.ai/api/paas/v4';
export const DEFAULT_MODEL = 'glm-5.1';

export interface LlmConfig {
  // Base URL of an OpenAI-compatible chat-completions API, without
  // the trailing /chat/completions.
  baseUrl: string;
  apiKey: string;
  model: string;
  // Name reported to telemetry as gen_ai.system, e.g. "zai" or "openai".
  system: string;
  temperature: number;
  // Per HTTP attempt. A full SST config with a guide is up to 8K output
  // tokens, which can take minutes on a busy provider.
  timeoutMs: number;
  // Retries after the first attempt, for 429 / 5xx / network errors only.
  maxRetries: number;
}

export interface AgentConfig {
  llm: LlmConfig;
  generation: {
    // Was 4096 in the edge function: too tight for a JSON answer holding a
    // full sst.config.ts, a markdown guide and dependency lists together.
    // A complex app's config truncated with finish_reason "length".
    maxTokens: number;
    // Total generate → check rounds, including the first one.
    maxAttempts: number;
  };
  librarian: {
    maxTokens: number;
  };
}

export interface AgentConfigInput {
  llm: Partial<LlmConfig> & Pick<LlmConfig, 'apiKey'>;
  generation?: Partial<AgentConfig['generation']>;
  librarian?: Partial<AgentConfig['librarian']>;
}

export function resolveAgentConfig(input: AgentConfigInput): AgentConfig {
  if (!input.llm.apiKey) {
    throw new Error('Agent config: llm.apiKey is required');
  }
  const baseUrl = (input.llm.baseUrl || ZAI_BASE_URL).replace(/\/+$/, '');

  return {
    llm: {
      baseUrl,
      apiKey: input.llm.apiKey,
      model: input.llm.model || DEFAULT_MODEL,
      system: input.llm.system || (baseUrl === ZAI_BASE_URL ? 'zai' : 'openai_compatible'),
      temperature: input.llm.temperature ?? 0.1,
      timeoutMs: input.llm.timeoutMs ?? 180_000,
      maxRetries: input.llm.maxRetries ?? 2,
    },
    generation: {
      maxTokens: input.generation?.maxTokens ?? 8192,
      maxAttempts: input.generation?.maxAttempts ?? 3,
    },
    librarian: {
      maxTokens: input.librarian?.maxTokens ?? 1024,
    },
  };
}
