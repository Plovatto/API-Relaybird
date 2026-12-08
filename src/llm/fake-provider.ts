import { createHash } from 'node:crypto';
import { EMBEDDING_DIMENSIONS, type LlmProvider } from './types.js';

export const FAKE_DEFAULT_ANSWER = 'This is a fake answer.';

const BYTES_PER_VALUE = 4;
const VALUES_PER_BLOCK = 32 / BYTES_PER_VALUE;
const BLOCK_COUNT = EMBEDDING_DIMENSIONS / VALUES_PER_BLOCK;
const UINT32_RANGE = 2 ** 32;

const hashBlock = (text: string, index: number): number[] => {
  const digest = createHash('sha256')
    .update(`${String(index)}:${text}`)
    .digest();
  return Array.from({ length: VALUES_PER_BLOCK }, (_, offset) => {
    const unit = digest.readUInt32BE(offset * BYTES_PER_VALUE) / UINT32_RANGE;
    return unit * 2 - 1;
  });
};

const embedText = (text: string): number[] => {
  const raw = Array.from({ length: BLOCK_COUNT }, (_, index) => hashBlock(text, index)).flat();
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  return raw.map((value) => value / norm);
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

  complete(): Promise<string> {
    return Promise.resolve(this.nextAnswer());
  }

  stream(): AsyncIterable<string> {
    return {
      [Symbol.asyncIterator]: () => {
        const chunks = splitChunks(this.nextAnswer())[Symbol.iterator]();
        return { next: () => Promise.resolve(chunks.next()) };
      },
    };
  }

  private nextAnswer(): string {
    return this.answers.shift() ?? FAKE_DEFAULT_ANSWER;
  }
}
