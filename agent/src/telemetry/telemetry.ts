// Tracing interface for the agent. Deliberately tiny and backend-neutral:
// spans with attributes, shaped after OpenTelemetry so an OTel-based backend
// (Laminar, see laminar.ts) plugs in without touching agent code.

export type AttributeValue = string | number | boolean | string[];
export type Attributes = Record<string, AttributeValue | undefined>;

export interface Span {
  setAttributes(attributes: Attributes): void;
  addEvent(name: string, attributes?: Attributes): void;
  recordError(error: unknown): void;
}

export interface Telemetry {
  // When false (the default everywhere), prompts, chat messages and
  // generated code are never attached to spans. Users' repo signals and
  // chat text are personal data; only counts, timings and outcomes leave
  // the process unless a deployment opts in explicitly.
  readonly capturePayloads: boolean;

  // Runs fn inside a span. The span ends when fn settles; a rejection is
  // recorded on the span and rethrown.
  span<T>(name: string, attributes: Attributes, fn: (span: Span) => Promise<T>): Promise<T>;
}

// Attribute keys. gen_ai.* follow the OpenTelemetry GenAI semantic
// conventions, which Laminar reads natively; agent.* are our own.
export const ATTR = {
  genAiSystem: 'gen_ai.system',
  genAiOperation: 'gen_ai.operation.name',
  genAiRequestModel: 'gen_ai.request.model',
  genAiRequestMaxTokens: 'gen_ai.request.max_tokens',
  genAiRequestTemperature: 'gen_ai.request.temperature',
  genAiResponseModel: 'gen_ai.response.model',
  genAiResponseFinishReasons: 'gen_ai.response.finish_reasons',
  genAiUsageInputTokens: 'gen_ai.usage.input_tokens',
  genAiUsageOutputTokens: 'gen_ai.usage.output_tokens',
  genAiPrompt: 'gen_ai.prompt',
  genAiCompletion: 'gen_ai.completion',

  runId: 'agent.run_id',
  attempt: 'agent.attempt',
  maxAttempts: 'agent.max_attempts',
  stage: 'agent.stage',
  outcome: 'agent.outcome',
  httpRetries: 'agent.llm.http_retries',
} as const;
