import type { Locale } from '../../lib/app-error.js';
import type { LlmMessage } from '../../llm/types.js';
import {
  ANSWER_RULES,
  assistantIntroLine,
  EXTRA_INSTRUCTIONS_HEADER,
  HISTORY_LIMIT,
  LANGUAGE_LINES,
  REWRITE_LANGUAGE_LINES,
  REWRITE_SYSTEM_RULES,
  SOURCES_NOTICE,
  TONE_LINES,
  type AssistantTone,
} from './prompt-text.js';

export interface AssistantPromptSettings {
  name: string;
  tone: AssistantTone;
  extraInstructions: string;
}

export interface PromptSource {
  ordinal: number;
  title: string;
  content: string;
}

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface BuildAnswerInput {
  settings: AssistantPromptSettings;
  locale: Locale;
  sources: readonly PromptSource[];
  history: readonly HistoryMessage[];
  question: string;
}

export interface BuildRewriteInput {
  history: readonly HistoryMessage[];
  message: string;
  locale: Locale;
}

const DELIMITER_LOOKALIKE = /<(\s*\/?\s*(?:source|question|preferences)[^<>]*)>?/gi;

export const neutralizeDelimiters = (text: string): string =>
  text.replace(DELIMITER_LOOKALIKE, (match: string, inner: string) =>
    match.endsWith('>') ? `＜${inner}＞` : `＜${inner}`,
  );

const sanitizeTitle = (title: string): string =>
  neutralizeDelimiters(title).replace(/\s+/g, ' ').replace(/"/g, "'").trim();

const lastMessages = (history: readonly HistoryMessage[]): HistoryMessage[] =>
  history.slice(-HISTORY_LIMIT);

const bulletList = (lines: readonly string[]): string =>
  lines.map((line) => `- ${line}`).join('\n');

const buildSystemMessage = (settings: AssistantPromptSettings, locale: Locale): string => {
  const parts = [
    assistantIntroLine(neutralizeDelimiters(settings.name)),
    bulletList([...ANSWER_RULES, TONE_LINES[settings.tone], LANGUAGE_LINES[locale]]),
  ];
  const extra = neutralizeDelimiters(settings.extraInstructions).trim();
  if (extra) parts.push(`${EXTRA_INSTRUCTIONS_HEADER}\n<preferences>\n${extra}\n</preferences>`);
  return parts.join('\n\n');
};

const renderSource = (source: PromptSource): string =>
  `<source id="${String(source.ordinal)}" title="${sanitizeTitle(source.title)}">${neutralizeDelimiters(source.content)}</source>`;

export const buildAnswerMessages = (input: BuildAnswerInput): LlmMessage[] => {
  const sourcesBlock = `<sources>\n${input.sources.map(renderSource).join('\n')}\n</sources>`;
  const history: LlmMessage[] = lastMessages(input.history).map((message) => ({
    role: message.role,
    content: neutralizeDelimiters(message.content),
  }));
  return [
    { role: 'system', content: buildSystemMessage(input.settings, input.locale) },
    ...history,
    {
      role: 'user',
      content: `${SOURCES_NOTICE}\n${sourcesBlock}\n\n<question>${neutralizeDelimiters(input.question)}</question>`,
    },
  ];
};

export const buildRewriteMessages = (input: BuildRewriteInput): LlmMessage[] => {
  const transcript = lastMessages(input.history)
    .map((message) => `${message.role}: ${neutralizeDelimiters(message.content)}`)
    .join('\n');
  return [
    {
      role: 'system',
      content: bulletList([...REWRITE_SYSTEM_RULES, REWRITE_LANGUAGE_LINES[input.locale]]),
    },
    {
      role: 'user',
      content: `Conversation:\n${transcript}\n\n<question>${neutralizeDelimiters(input.message)}</question>`,
    },
  ];
};
