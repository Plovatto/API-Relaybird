import { describe, expect, it } from 'vitest';
import { isHandoffRequest } from '../../../src/modules/assistant/handoff.js';

describe('RF-AI-09 isHandoffRequest', () => {
  it.each([
    'Quero falar com um atendente',
    'ATENDENTE!',
    'preciso de atendentes, por favor',
    'quero falar com um humano',
    'Humanos?',
    'quero uma pessoa real',
    'pessoas reais por favor',
    'posso falar com uma pessoa?',
    'Quero falar com alguém',
    'chama um operador',
    'operadores, por favor',
  ])('RF-AI-09 detects the Portuguese request %j', (text) => {
    expect(isHandoffRequest(text)).toBe(true);
  });

  it.each([
    'I want to talk to a human',
    'HUMAN',
    'humans only please',
    'let me speak with an agent',
    'agents, please',
    'I need a real person',
    'I need real people',
    'can I talk to a person?',
    'a representative please',
    'representatives!',
    'connect me to an operator',
    'operators now',
  ])('RF-AI-09 detects the English request %j', (text) => {
    expect(isHandoffRequest(text)).toBe(true);
  });

  it('RF-AI-09 matches regardless of accents, case, punctuation and spacing', () => {
    expect(isHandoffRequest('FALAR   COM...  ALGUÉM!!')).toBe(true);
    expect(isHandoffRequest('talk   to a-person')).toBe(true);
    expect(isHandoffRequest('Real\nPerson')).toBe(true);
  });

  it.each([
    'qual a agenda de hoje',
    'preciso do atendimento',
    'what is humanity',
    'humanizado',
    'project management',
    'operational hours',
    'representation of the company',
    'agenting',
    'real estate',
    'falar com a empresa',
    'talk to the team',
    'what are your opening hours?',
    '',
    '   ',
  ])('RF-AI-09 does not match words that only contain an expression: %j', (text) => {
    expect(isHandoffRequest(text)).toBe(false);
  });
});
