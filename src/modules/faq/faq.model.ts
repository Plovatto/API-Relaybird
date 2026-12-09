import { FAQ_LIMITS } from '../../config/documents.js';
import type { FaqEntry } from '../../database/schema/index.js';
import { PositionPageQuerySchema, pageResponseSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import { faqChunk } from '../retrieval/chunking.js';

const QuestionSchema = z.string().trim().min(1).max(FAQ_LIMITS.questionMaxLength);

const AnswerSchema = z.string().trim().min(1).max(FAQ_LIMITS.answerMaxLength);

export const FaqOrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const FaqEntryParamsSchema = z.object({ orgId: z.uuid(), id: z.uuid() });

export const FaqListQuerySchema = PositionPageQuerySchema;

export const CreateFaqEntryBodySchema = z.object({
  question: QuestionSchema,
  answer: AnswerSchema,
});

export const UpdateFaqEntryBodySchema = z
  .object({
    question: QuestionSchema.optional(),
    answer: AnswerSchema.optional(),
  })
  .refine((body) => body.question !== undefined || body.answer !== undefined, {
    error: 'at least one of question and answer is required',
  });

export const FaqEntrySchema = z.object({
  id: z.uuid(),
  question: z.string(),
  answer: z.string(),
  position: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const FaqListResponseSchema = pageResponseSchema(FaqEntrySchema);

export type FaqEntryResponse = z.infer<typeof FaqEntrySchema>;
export type FaqListResponse = z.infer<typeof FaqListResponseSchema>;
export type FaqListQuery = z.infer<typeof FaqListQuerySchema>;
export type CreateFaqEntryBody = z.infer<typeof CreateFaqEntryBodySchema>;
export type UpdateFaqEntryBody = z.infer<typeof UpdateFaqEntryBodySchema>;

export const toFaqEntryResponse = (entry: FaqEntry): FaqEntryResponse => ({
  id: entry.id,
  question: entry.question,
  answer: entry.answer,
  position: entry.position,
  createdAt: entry.createdAt.toISOString(),
  updatedAt: entry.updatedAt.toISOString(),
});

export const faqChunkContent = ({ question, answer }: Pick<FaqEntry, 'question' | 'answer'>) =>
  faqChunk(question, answer).content;
