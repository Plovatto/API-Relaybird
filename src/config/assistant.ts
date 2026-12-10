const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

export const ASSISTANT_TONES = ['friendly', 'neutral', 'formal'] as const;

export type AssistantTone = (typeof ASSISTANT_TONES)[number];

export interface LocalizedText {
  pt: string;
  en: string;
}

export const ASSISTANT_SETTINGS_LIMITS = {
  nameMaxLength: 40,
  messageMaxLength: 300,
  extraInstructionsMaxLength: 500,
  thresholdMin: 0.5,
  thresholdMax: 0.9,
  thresholdStep: 0.01,
} as const;

export const ASSISTANT_DEFAULTS = {
  names: { pt: 'Assistente', en: 'Assistant' },
  tone: 'friendly',
  similarityThreshold: 0.65,
  handoffEnabled: true,
  extraInstructions: '',
  welcome: {
    pt: 'Olá! Pergunte o que quiser sobre a nossa empresa e eu respondo com base nos nossos documentos.',
    en: 'Hi! Ask me anything about our company and I will answer from our documents.',
  },
  fallback: {
    pt: 'Não encontrei isso na nossa base. Quer falar com um atendente?',
    en: "I couldn't find that in our knowledge base. Would you like to talk to a person?",
  },
} as const satisfies {
  names: LocalizedText;
  tone: AssistantTone;
  similarityThreshold: number;
  handoffEnabled: boolean;
  extraInstructions: string;
  welcome: LocalizedText;
  fallback: LocalizedText;
};

export const RETRIEVAL = {
  topK: 6,
  efSearch: 100,
  snippetLength: 200,
} as const;

export const ASSISTANT_PROMPT = {
  historyMessages: 6,
  targetWords: 180,
} as const;

export const REWRITE = {
  maxLength: 300,
  maxOutputTokens: 100,
} as const;

export const GENERATION = {
  maxOutputTokens: 400,
  temperature: 0.2,
  firstTokenTimeoutMs: 8 * SECOND_MS,
  totalTimeoutMs: 20 * SECOND_MS,
} as const;

export const QUERY_EMBEDDING_TIMEOUT_MS = 10 * SECOND_MS;

export const ANSWER_OUTCOMES = [
  'answered',
  'cached',
  'no_match',
  'fallback',
  'quota_exceeded',
  'ai_unavailable',
  'handoff_requested',
] as const;

export const ANSWER_CACHE_TTL_MS = 24 * HOUR_MS;

export const PLAYGROUND_LIMITS = {
  questionMaxLength: 1000,
  historyMaxItems: 6,
  historyContentMaxLength: 4000,
} as const;

export const PLAYGROUND_RATE_LIMIT = { windowMs: MINUTE_MS, limit: 10 } as const;

export const USAGE_PERIOD_PATTERN = '^\\d{4}-\\d{2}$';
