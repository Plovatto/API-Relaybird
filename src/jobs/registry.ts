export interface JobContext {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  attempt: number;
  maxAttempts: number;
  isFinalAttempt: boolean;
  extendLease: () => Promise<boolean>;
}

export type JobHandler = (job: JobContext) => Promise<void>;

export interface HandlerOptions {
  retryDelaysMs?: readonly number[];
}

interface Registration {
  handler: JobHandler;
  retryDelaysMs: readonly number[] | undefined;
}

export class HandlerRegistry {
  private readonly registrations = new Map<string, Registration>();

  register(type: string, handler: JobHandler, options: HandlerOptions = {}): this {
    if (this.registrations.has(type)) {
      throw new Error(`a handler is already registered for job type "${type}"`);
    }
    this.registrations.set(type, { handler, retryDelaysMs: options.retryDelaysMs });
    return this;
  }

  get(type: string): JobHandler | undefined {
    return this.registrations.get(type)?.handler;
  }

  retryDelaysMs(type: string): readonly number[] | undefined {
    return this.registrations.get(type)?.retryDelaysMs;
  }
}
