import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createHttpCounters } from '../../../src/modules/metrics/http-counters.js';

describe('http counters', () => {
  it('RNF-12 a 5xx route increments responses5xx', async () => {
    const counters = createHttpCounters();
    const app = express();
    app.use(counters.middleware);
    app.get('/ok', (_req, res) => {
      res.sendStatus(200);
    });
    app.get('/missing', (_req, res) => {
      res.sendStatus(404);
    });
    app.get('/boom', (_req, res) => {
      res.sendStatus(503);
    });

    await request(app).get('/ok');
    await request(app).get('/missing');
    await request(app).get('/boom');
    await request(app).get('/boom');

    expect(counters.snapshot()).toEqual({ requests: 4, responses4xx: 1, responses5xx: 2 });
  });
});
