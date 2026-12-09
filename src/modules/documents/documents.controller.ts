import type { Request, RequestHandler } from 'express';
import { FAQ_CSV_LIMITS, MAX_UPLOAD_BYTES } from '../../config/documents.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { UploadReader } from '../../lib/multipart-upload.js';
import { z } from '../../lib/zod.js';
import { getAuth } from '../../middleware/authenticate.js';
import {
  ChunkListQuerySchema,
  DocumentListQuerySchema,
  ImportUrlBodySchema,
  UpdateDocumentBodySchema,
} from './documents.model.js';
import type { DocumentActor } from './documents.model.js';
import type { DocumentsService } from './documents.service.js';

export interface DocumentsControllerDeps {
  service: DocumentsService;
  readUpload: UploadReader;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const organizationOf = (req: Request) => {
  if (!req.membership) throw notFound();
  return req.membership.organization;
};

const uploaderOf = (req: Request) => {
  if (!req.membership || !req.auth) throw notFound();
  return { userId: req.auth.userId, organization: req.membership.organization, ip: req.ip };
};

const actorOf = (req: Request): DocumentActor => ({
  userId: getAuth(req).userId,
  organizationId: organizationOf(req).id,
  ip: req.ip,
});

const documentIdOf = (req: Request): string => {
  const parsed = z.uuid().safeParse(req.params['id']);
  if (!parsed.success) throw notFound();
  return parsed.data;
};

export const createDocumentsController = ({ service, readUpload }: DocumentsControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    res.json(await service.list(organizationOf(req).id, DocumentListQuerySchema.parse(req.query)));
  };

  const usage: RequestHandler = async (req, res) => {
    const organization = organizationOf(req);
    res.json(await service.usage(organization.id, organization.plan));
  };

  const get: RequestHandler = async (req, res) => {
    res.json(await service.get(organizationOf(req).id, documentIdOf(req)));
  };

  const listChunks: RequestHandler = async (req, res) => {
    const organizationId = organizationOf(req).id;
    const documentId = documentIdOf(req);
    res.json(
      await service.listChunks(organizationId, documentId, ChunkListQuerySchema.parse(req.query)),
    );
  };

  const update: RequestHandler = async (req, res) => {
    const organizationId = organizationOf(req).id;
    const documentId = documentIdOf(req);
    res.json(
      await service.update(organizationId, documentId, UpdateDocumentBodySchema.parse(req.body)),
    );
  };

  const upload: RequestHandler = async (req, res) => {
    const uploader = uploaderOf(req);
    const file = await readUpload(req, MAX_UPLOAD_BYTES);
    res.status(202).json(await service.upload(uploader, file));
  };

  const remove: RequestHandler = async (req, res) => {
    await service.remove(actorOf(req), documentIdOf(req));
    res.status(204).end();
  };

  const reprocess: RequestHandler = async (req, res) => {
    res.status(202).json(await service.reprocess(actorOf(req), documentIdOf(req)));
  };

  const replaceFile: RequestHandler = async (req, res) => {
    const uploader = uploaderOf(req);
    const documentId = documentIdOf(req);
    await service.get(uploader.organization.id, documentId);
    const file = await readUpload(req, MAX_UPLOAD_BYTES);
    res.status(202).json(await service.replaceFile(uploader, documentId, file));
  };

  const importFaqCsv: RequestHandler = async (req, res) => {
    const uploader = uploaderOf(req);
    const file = await readUpload(req, FAQ_CSV_LIMITS.maxBytes);
    res.status(202).json(await service.importFaqCsv(uploader, file));
  };

  const importUrl: RequestHandler = async (req, res) => {
    const { url } = ImportUrlBodySchema.parse(req.body);
    res.status(202).json(await service.importUrl(uploaderOf(req), url));
  };

  return {
    list,
    usage,
    get,
    listChunks,
    update,
    upload,
    importFaqCsv,
    importUrl,
    remove,
    reprocess,
    replaceFile,
  };
};
