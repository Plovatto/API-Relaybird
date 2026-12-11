import type { RequestHandler } from 'express';

export interface HttpCounts {
  requests: number;
  responses4xx: number;
  responses5xx: number;
}

export interface HttpCounters {
  middleware: RequestHandler;
  snapshot(): HttpCounts;
}

const SERVER_ERROR_STATUS = 500;
const CLIENT_ERROR_STATUS = 400;

export const createHttpCounters = (): HttpCounters => {
  const counts: HttpCounts = { requests: 0, responses4xx: 0, responses5xx: 0 };
  return {
    middleware: (_req, res, next) => {
      res.on('finish', () => {
        counts.requests += 1;
        if (res.statusCode >= SERVER_ERROR_STATUS) counts.responses5xx += 1;
        else if (res.statusCode >= CLIENT_ERROR_STATUS) counts.responses4xx += 1;
      });
      next();
    },
    snapshot: () => ({ ...counts }),
  };
};
