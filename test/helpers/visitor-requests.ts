import type request from 'supertest';
import { webOrigin } from './build-app.js';

export interface VisitorCredentials {
  token: string;
  publicKey: string;
}

export const asVisitor = (call: request.Test, { token, publicKey }: VisitorCredentials) =>
  call
    .set('Origin', webOrigin)
    .set('Authorization', `Bearer ${token}`)
    .set('X-Relaybird-Key', publicKey);
