import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { AnswerEngine } from './answer-engine.js';
import type { PlaygroundBody, PlaygroundResponse } from './assistant.model.js';
import { getUsage } from './quota.js';

export interface PlaygroundServiceDeps {
  db: Database;
  clock: Clock;
  engine: AnswerEngine;
}

export const createPlaygroundService = ({ db, clock, engine }: PlaygroundServiceDeps) => {
  const ask = async (organizationId: string, body: PlaygroundBody): Promise<PlaygroundResponse> => {
    const result = await engine.answer({
      organizationId,
      question: body.question,
      history: body.history,
      locale: body.locale,
      useCache: false,
    });
    const quota = await getUsage(db, organizationId, clock());
    return {
      outcome: result.outcome,
      answer: result.answer,
      handoff: result.handoff,
      standaloneQuestion: result.standaloneQuestion,
      chunks: result.chunks.map((chunk, index) => ({
        ordinal: index + 1,
        chunkId: chunk.chunkId,
        documentId: chunk.documentId,
        documentTitle: chunk.documentTitle,
        sourceUrl: chunk.sourceUrl,
        content: chunk.content,
        score: chunk.score,
        passedThreshold: chunk.passedThreshold,
      })),
      citations: result.citations,
      threshold: result.threshold,
      timings: result.timings,
      model: result.model,
      quota,
    };
  };

  return { ask };
};

export type PlaygroundService = ReturnType<typeof createPlaygroundService>;
