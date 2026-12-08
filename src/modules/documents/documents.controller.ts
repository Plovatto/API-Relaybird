import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { z } from '../../lib/zod.js';
import {
  ChunkListQuerySchema,
  DocumentListQuerySchema,
  UpdateDocumentBodySchema,
} from './documents.model.js';
import type { DocumentsService } from './documents.service.js';

export interface DocumentsControllerDeps {
  service: DocumentsService;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const organizationOf = (req: Request) => {
  if (!req.membership) throw notFound();
  return req.membership.organization;
};

const documentIdOf = (req: Request): string => {
  const parsed = z.uuid().safeParse(req.params['id']);
  if (!parsed.success) throw notFound();
  return parsed.data;
};

export const createDocumentsController = ({ service }: DocumentsControllerDeps) => {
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

  return { list, usage, get, listChunks, update };
};
