import { createHash } from 'node:crypto';
import { collectText, reserveModelAttempt } from './chat-stream.js';
import {
  EMBEDDING_DIMENSIONS,
  type ChatOptions,
  type LlmMessage,
  type LlmProvider,
} from './types.js';

export const FAKE_NO_ANSWER = 'NO_ANSWER';

const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;
const SOURCES_BLOCK_PATTERN = /<sources>/;
const QUESTION_PATTERN = /<question>([\s\S]*?)<\/question>/;
const FIRST_SOURCE_PATTERN = /<source id="1"[^>]*>([\s\S]*?)<\/source>/;
const FIRST_SENTENCE_PATTERN = /^[\s\S]*?[.!?](?=\s|$)/;

const EMPTY_TEXT_VECTOR: readonly number[] = Array.from(
  { length: EMBEDDING_DIMENSIONS },
  (_, index) => (index === 0 ? 1 : 0),
);

const bucketOf = (token: string): { index: number; sign: 1 | -1 } => {
  const digest = createHash('sha256').update(token).digest();
  return {
    index: digest.readUInt32BE(0) % EMBEDDING_DIMENSIONS,
    sign: (digest[4] ?? 0) % 2 === 0 ? 1 : -1,
  };
};

const embedText = (text: string): number[] => {
  const raw = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const token of text.toLowerCase().match(TOKEN_PATTERN) ?? []) {
    const { index, sign } = bucketOf(token);
    raw[index] = (raw[index] ?? 0) + sign;
  }
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? [...EMPTY_TEXT_VECTOR] : raw.map((value) => value / norm);
};

const lastUserMessage = (messages: LlmMessage[]): string =>
  messages.findLast((message) => message.role === 'user')?.content ?? '';

const firstSentence = (text: string): string => {
  const trimmed = text.trim();
  return FIRST_SENTENCE_PATTERN.exec(trimmed)?.[0] ?? trimmed;
};

const respondTo = (messages: LlmMessage[]): string => {
  const content = lastUserMessage(messages);
  if (!SOURCES_BLOCK_PATTERN.test(content)) return QUESTION_PATTERN.exec(content)?.[1] ?? content;
  const source = FIRST_SOURCE_PATTERN.exec(content)?.[1];
  return source === undefined ? FAKE_NO_ANSWER : `${firstSentence(source)} [1]`;
};

const splitChunks = (answer: string): string[] => answer.match(/\S+\s*|\s+/g) ?? [];

export class FakeLlmProvider implements LlmProvider {
  private readonly answers: string[];

  constructor(answers: string[] = []) {
    this.answers = [...answers];
  }

  embed(texts: string[]): Promise<number[][]> {
    return Promise.resolve(texts.map(embedText));
  }

  complete(messages: LlmMessage[], options?: ChatOptions): Promise<string> {
    return collectText(this.stream(messages, options));
  }

  async *stream(messages: LlmMessage[], options?: ChatOptions): AsyncGenerator<string> {
    await reserveModelAttempt(options);
    yield* splitChunks(this.nextAnswer(messages));
  }

  private nextAnswer(messages: LlmMessage[]): string {
    return this.answers.shift() ?? respondTo(messages);
  }
}
