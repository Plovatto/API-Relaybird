import { CHAT } from '../config/llm.js';
import type { ChatOptions } from './types.js';

export const resolveChatOptions = (options?: ChatOptions): ChatOptions =>
  options ?? { maxOutputTokens: CHAT.answerMaxOutputTokens, temperature: CHAT.temperature };

export const collectText = async (stream: AsyncIterable<string>): Promise<string> => {
  let text = '';
  for await (const part of stream) {
    text += part;
  }
  return text;
};
