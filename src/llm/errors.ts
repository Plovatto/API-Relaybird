export class LlmRateLimitError extends Error {
  override readonly name = 'LlmRateLimitError';

  constructor(readonly retryAfterMs: number | undefined) {
    super('The LLM provider rate limit was reached');
  }
}

export class LlmProviderError extends Error {
  override readonly name = 'LlmProviderError';

  constructor(readonly status: number | undefined) {
    super(
      status === undefined
        ? 'The LLM provider request failed'
        : `The LLM provider request failed with status ${String(status)}`,
    );
  }
}

export class LlmCallBudgetError extends Error {
  override readonly name = 'LlmCallBudgetError';

  constructor() {
    super('The LLM call budget was exhausted');
  }
}
