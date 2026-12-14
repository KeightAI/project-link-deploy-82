export class LlmError extends Error {
  constructor(
    message: string,
    // HTTP status, or undefined for network errors and timeouts.
    readonly status: number | undefined,
    readonly retryable: boolean,
    // From the Retry-After header, when the provider sent one.
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

// The model answered without content, usually finish_reason "length":
// the output token budget ran out before the JSON was complete.
export class LlmEmptyResponseError extends LlmError {
  constructor(readonly finishReason: string | null) {
    super(`No content in AI response. finish_reason: ${finishReason}`, undefined, false);
    this.name = 'LlmEmptyResponseError';
  }
}
