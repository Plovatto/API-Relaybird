import cors from 'cors';
import type { RequestHandler } from 'express';

export const corsPolicy = (webOrigin: string): RequestHandler =>
  cors({
    origin: (origin, callback) => {
      callback(null, origin === webOrigin);
    },
    credentials: true,
  });
