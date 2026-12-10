import { describe, expect, it } from 'vitest';
import { createDeltaGate } from '../../../src/modules/conversations/answer-stream.js';

const stream = (parts: readonly string[]): string[] => {
  const emitted: string[] = [];
  const gate = createDeltaGate((text) => {
    emitted.push(text);
  });
  for (const part of parts) gate.push(part);
  return emitted;
};

describe('answer delta gate', () => {
  it('withholds text while the accumulated answer is a prefix of NO_ANSWER', () => {
    expect(stream(['NO', '_ANS', 'WER'])).toEqual([]);
    expect(stream(['  no_', 'answer'])).toEqual([]);
    expect(stream([''])).toEqual([]);
  });

  it('releases everything held at once when the answer stops being a prefix', () => {
    expect(stream(['NO', ' idea', ' about it'])).toEqual(['NO idea', ' about it']);
  });

  it('RN-10 emits nothing more once the answer starts with NO_ANSWER', () => {
    expect(stream(['NO_ANSWER', ' but more'])).toEqual([]);
    expect(stream(['NO_ANSWER.'])).toEqual([]);
    expect(stream(['NO_ANS', 'WER', '\n'])).toEqual([]);
    expect(stream(['NO_ANSWER\n', 'Sorry, I do not know.'])).toEqual([]);
    expect(stream(['NO_ANSWER - sorry'])).toEqual([]);
    expect(stream(['\n  ', 'no_answer', '.'])).toEqual([]);
    expect(stream([' \t', 'NO_ANSWER'])).toEqual([]);
  });

  it('passes an ordinary answer through part by part', () => {
    expect(stream(['Delivery ', 'takes ', 'three days.'])).toEqual([
      'Delivery ',
      'takes ',
      'three days.',
    ]);
  });
});
