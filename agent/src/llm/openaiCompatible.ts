import type { LlmConfig } from '../config';
import { ATTR, type Telemetry } from '../telemetry/telemetry';
import type { LlmClient, LlmCompletion, LlmJsonRequest } from './client';
import { LlmEmptyResponseError, LlmError } from './errors';

// Chat-completions client for any OpenAI-compatible API (Z.ai, OpenAI,
// Azure OpenAI, self-hosted vLLM). Plain fetch on purpose: one JSON POST
// needs no SDK, and this keeps the agent free of runtime-specific deps.

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 20_000;

interface ChatCompletionResponse {
  model?: string;
  choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export interface OpenAiCompatibleDeps {
  telemetry: Telemetry;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export function createOpenAiCompatibleClient(config: LlmConfig, deps: OpenAiCompatibleDeps): LlmClient {
  const fetchImpl = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = deps.random ?? Math.random;
  const { telemetry } = deps;

  async function postOnce(request: LlmJsonRequest): Promise<ChatCompletionResponse> {
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: request.maxTokens,
          temperature: config.temperature,
          response_format: { type: 'json_object' },
          messages: request.messages,
        }),
        signal,
      });
    } catch (error) {
      if (request.signal?.aborted) throw error;
      if (timeout.aborted) {
        // Not retried: a request that ran out the clock once will most
        // likely do it again, and each try costs a full generation.
        throw new LlmError(`AI engine timed out after ${config.timeoutMs} ms`, undefined, false);
      }
      throw new LlmError(`AI engine request failed: ${errorMessage(error)}`, undefined, true);
    }

    if (!response.ok) {
      // The body may echo the request; log status only.
      await response.body?.cancel();
      throw new LlmError(
        `AI engine error: ${response.status}`,
        response.status,
        RETRYABLE_STATUSES.has(response.status),
        parseRetryAfter(response.headers.get('retry-after')),
      );
    }

    return (await response.json()) as ChatCompletionResponse;
  }

  function backoffMs(retry: number, retryAfterMs: number | undefined): number {
    if (retryAfterMs !== undefined) return Math.min(retryAfterMs, MAX_BACKOFF_MS);
    const exponential = Math.min(BASE_BACKOFF_MS * 2 ** retry, MAX_BACKOFF_MS);
    // Full jitter, so retries from concurrent callers don't line up.
    return Math.round(exponential / 2 + random() * (exponential / 2));
  }

  return {
    completeJson(request) {
      return telemetry.span(
        `llm.${request.operation}`,
        {
          [ATTR.genAiSystem]: config.system,
          [ATTR.genAiOperation]: 'chat',
          [ATTR.genAiRequestModel]: config.model,
          [ATTR.genAiRequestMaxTokens]: request.maxTokens,
          [ATTR.genAiRequestTemperature]: config.temperature,
          [ATTR.genAiPrompt]: telemetry.capturePayloads ? JSON.stringify(request.messages) : undefined,
        },
        async (span) => {
          let retries = 0;
          for (;;) {
            try {
              const data = await postOnce(request);
              const completion = toCompletion(data, config.model);
              span.setAttributes({
                [ATTR.httpRetries]: retries,
                [ATTR.genAiResponseModel]: completion.model,
                [ATTR.genAiResponseFinishReasons]: completion.finishReason ? [completion.finishReason] : undefined,
                [ATTR.genAiUsageInputTokens]: completion.usage?.inputTokens,
                [ATTR.genAiUsageOutputTokens]: completion.usage?.outputTokens,
                [ATTR.genAiCompletion]: telemetry.capturePayloads ? completion.content : undefined,
              });
              return completion;
            } catch (error) {
              if (!(error instanceof LlmError) || !error.retryable || retries >= config.maxRetries) {
                span.setAttributes({ [ATTR.httpRetries]: retries });
                throw error;
              }
              const delay = backoffMs(retries, error.retryAfterMs);
              span.addEvent('retry', { status: error.status, delayMs: delay });
              retries += 1;
              await sleep(delay);
              request.signal?.throwIfAborted();
            }
          }
        },
      );
    },
  };
}

function toCompletion(data: ChatCompletionResponse, requestedModel: string): LlmCompletion {
  const choice = data.choices?.[0];
  const finishReason = choice?.finish_reason ?? null;
  const content = choice?.message?.content;
  if (!content) throw new LlmEmptyResponseError(finishReason);

  const usage = data.usage;
  return {
    content,
    finishReason,
    model: data.model ?? requestedModel,
    usage: usage
      ? { inputTokens: usage.prompt_tokens ?? 0, outputTokens: usage.completion_tokens ?? 0 }
      : null,
  };
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
