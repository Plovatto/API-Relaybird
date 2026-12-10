import { CHAT } from '../config/llm.js';
import { LlmCallBudgetError } from './errors.js';
import type { ChatOptions, LlmMessage, LlmProvider } from './types.js';

export const resolveChatOptions = (options?: ChatOptions): ChatOptions =>
  options ?? { maxOutputTokens: CHAT.answerMaxOutputTokens, temperature: CHAT.temperature };

export const reserveModelAttempt = async (options?: ChatOptions): Promise<void> => {
  if (options?.reserveAttempt !== undefined && !(await options.reserveAttempt())) {
    throw new LlmCallBudgetError();
  }
};

export const collectText = async (stream: AsyncIterable<string>): Promise<string> => {
  let text = '';
  for await (const part of stream) {
    text += part;
  }
  return text;
};

export abstract class StreamingChat implements Pick<LlmProvider, 'complete' | 'stream'> {
  abstract stream(messages: LlmMessage[], options?: ChatOptions): AsyncIterable<string>;

  complete(messages: LlmMessage[], options?: ChatOptions): Promise<string> {
    return collectText(this.stream(messages, options));
  }
}
