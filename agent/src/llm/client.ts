export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmJsonRequest {
  // Short name for telemetry, e.g. "generate_config".
  operation: string;
  messages: LlmMessage[];
  maxTokens: number;
  signal?: AbortSignal;
}

export interface LlmCompletion {
  // Raw JSON text as returned by the model; callers parse it.
  content: string;
  finishReason: string | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

// A chat model that answers in JSON mode. The agent depends on this
// interface only, so tests and evals can swap the provider.
export interface LlmClient {
  completeJson(request: LlmJsonRequest): Promise<LlmCompletion>;
}
