export class UrlBlockedError extends Error {
  constructor(reason: string) {
    super(`URL blocked: ${reason}`);
    this.name = 'UrlBlockedError';
  }
}

export class UrlUnreachableError extends Error {
  constructor(reason: string, options?: ErrorOptions) {
    super(`URL unreachable: ${reason}`, options);
    this.name = 'UrlUnreachableError';
  }
}

export class UrlTimeoutError extends UrlUnreachableError {
  constructor() {
    super('timeout');
    this.name = 'UrlTimeoutError';
  }
}

export class RequestNotSentError extends Error {
  constructor(options?: ErrorOptions) {
    super('Request failed before any byte was sent', options);
    this.name = 'RequestNotSentError';
  }
}

export class ResponseTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Response larger than ${String(maxBytes)} bytes`);
    this.name = 'ResponseTooLargeError';
  }
}
