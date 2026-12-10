import cors from 'cors';
import type { RequestHandler } from 'express';

export const corsPolicy = (webOrigin: string): RequestHandler =>
  cors({
    origin: (origin, callback) => {
      callback(null, origin === webOrigin);
    },
    credentials: true,
  });

export const publicCorsPolicy = (): RequestHandler =>
  cors({ origin: '*', methods: ['GET'], credentials: false });
