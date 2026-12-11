import type { RequestHandler } from 'express';
import { z } from '../../lib/zod.js';

export const onlyConversationIds: RequestHandler = (req, _res, next) => {
  if (z.uuid().safeParse(req.params['id']).success) next();
  else next('route');
};
