import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { z } from '../../lib/zod.js';
import {
  CreateFaqEntryBodySchema,
  FaqListQuerySchema,
  UpdateFaqEntryBodySchema,
} from './faq.model.js';
import type { FaqService } from './faq.service.js';

export interface FaqControllerDeps {
  service: FaqService;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const organizationOf = (req: Request) => {
  if (!req.membership) throw notFound();
  return req.membership.organization;
};

const actorOf = (req: Request) => {
  if (!req.membership || !req.auth) throw notFound();
  return { userId: req.auth.userId, organization: req.membership.organization, ip: req.ip };
};

const entryIdOf = (req: Request): string => {
  const parsed = z.uuid().safeParse(req.params['id']);
  if (!parsed.success) throw notFound();
  return parsed.data;
};

export const createFaqController = ({ service }: FaqControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    res.json(await service.list(organizationOf(req).id, FaqListQuerySchema.parse(req.query)));
  };

  const create: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    res.status(201).json(await service.create(actor, CreateFaqEntryBodySchema.parse(req.body)));
  };

  const update: RequestHandler = async (req, res) => {
    const organizationId = organizationOf(req).id;
    const entryId = entryIdOf(req);
    res.json(
      await service.update(organizationId, entryId, UpdateFaqEntryBodySchema.parse(req.body)),
    );
  };

  const remove: RequestHandler = async (req, res) => {
    const organizationId = organizationOf(req).id;
    await service.remove(organizationId, entryIdOf(req));
    res.status(204).end();
  };

  return { list, create, update, remove };
};
