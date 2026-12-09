import type { Express } from 'express';
import request from 'supertest';
import { webOrigin } from './build-app.js';
import type { UploadFixture } from './upload-files.js';

export interface RequestActor {
  cookie: string;
  organizationId: string;
}

const asActor = (call: request.Test, actor: RequestActor): request.Test =>
  call.set('Origin', webOrigin).set('Cookie', actor.cookie);

const withFile = (call: request.Test, fixture: UploadFixture): request.Test =>
  call.attach('file', fixture.content, {
    filename: fixture.fileName,
    ...(fixture.contentType === undefined ? {} : { contentType: fixture.contentType }),
  });

export const documentsPath = (actor: RequestActor, suffix = ''): string =>
  `/api/orgs/${actor.organizationId}/documents${suffix}`;

export const uploadDocument = (app: Express, actor: RequestActor, fixture: UploadFixture) =>
  withFile(asActor(request(app).post(documentsPath(actor)), actor), fixture);

export const importFaqCsv = (app: Express, actor: RequestActor, fixture: UploadFixture) =>
  withFile(asActor(request(app).post(documentsPath(actor, '/faq-csv')), actor), fixture);

export const importUrl = (app: Express, actor: RequestActor, url: string) =>
  asActor(request(app).post(documentsPath(actor, '/url')), actor).send({ url });

export const removeDocument = (app: Express, actor: RequestActor, documentId: string) =>
  asActor(request(app).delete(documentsPath(actor, `/${documentId}`)), actor);

export const deleteOrganization = (
  app: Express,
  actor: RequestActor,
  body: { name: string; password: string },
) => asActor(request(app).delete(`/api/orgs/${actor.organizationId}`), actor).send(body);

export const acceptedDocumentId = (response: request.Response): string => {
  const body = response.body as { id: string };
  if (response.status !== 202) {
    throw new Error(`the document was not accepted: ${String(response.status)}`);
  }
  return body.id;
};
