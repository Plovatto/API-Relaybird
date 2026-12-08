export const EMBEDDING_DIMENSIONS = 768;

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmProvider {
  embed(texts: string[]): Promise<number[][]>;
  complete(messages: LlmMessage[]): Promise<string>;
  stream(messages: LlmMessage[]): AsyncIterable<string>;
}
