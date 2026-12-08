export class RetryLaterError extends Error {
  readonly delayMs: number;

  constructor(delayMs: number) {
    super('job asked to be retried later');
    this.name = 'RetryLaterError';
    this.delayMs = delayMs;
  }
}

export class UnknownJobTypeError extends Error {
  constructor(type: string) {
    super(`no handler registered for job type "${type}"`);
    this.name = 'UnknownJobTypeError';
  }
}
