import { normalizeQuestion } from './normalize-question.js';

const HANDOFF_EXPRESSIONS: readonly string[] = [
  'atendente',
  'atendentes',
  'humano',
  'humanos',
  'pessoa real',
  'pessoas reais',
  'falar com uma pessoa',
  'falar com alguem',
  'operador',
  'operadores',
  'human',
  'humans',
  'agent',
  'agents',
  'real person',
  'real people',
  'talk to a person',
  'representative',
  'representatives',
  'operator',
  'operators',
];

export const isHandoffRequest = (text: string): boolean => {
  const padded = ` ${normalizeQuestion(text)} `;
  return HANDOFF_EXPRESSIONS.some((expression) => padded.includes(` ${expression} `));
};
