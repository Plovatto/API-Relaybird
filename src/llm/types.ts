export const EMBEDDING_DIMENSIONS = 768;

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type EmbedPurpose = 'document' | 'query';

export interface EmbedOptions {
  purpose?: EmbedPurpose;
}

export interface LlmProvider {
  embed(texts: string[], options?: EmbedOptions): Promise<number[][]>;
  complete(messages: LlmMessage[]): Promise<string>;
  stream(messages: LlmMessage[]): AsyncIterable<string>;
}
