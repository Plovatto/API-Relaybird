export const EMBEDDING_DIMENSIONS = 768;

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type EmbedPurpose = 'document' | 'query';

export interface EmbedOptions {
  purpose?: EmbedPurpose;
}

export interface ChatOptions {
  maxOutputTokens: number;
  temperature: number;
  signal?: AbortSignal;
  onModel?: (model: string) => void;
  reserveAttempt?: () => Promise<boolean>;
}

export interface LlmProvider {
  embed(texts: string[], options?: EmbedOptions): Promise<number[][]>;
  complete(messages: LlmMessage[], options?: ChatOptions): Promise<string>;
  stream(messages: LlmMessage[], options?: ChatOptions): AsyncIterable<string>;
}
