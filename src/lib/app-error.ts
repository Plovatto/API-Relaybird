export type Locale = 'pt' | 'en';

export type LocalizedMessage = Record<Locale, string>;

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly localizedMessage: LocalizedMessage;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    status: number,
    code: string,
    message: LocalizedMessage,
    details?: Record<string, unknown>,
  ) {
    super(message.en);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.localizedMessage = message;
    this.details = details;
  }
}
