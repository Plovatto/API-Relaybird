import type { RequestHandler } from 'express';
import { idParamOf, memberActorOf, organizationOf } from '../../middleware/org-request.js';
import {
  CreateFaqEntryBodySchema,
  FaqListQuerySchema,
  UpdateFaqEntryBodySchema,
} from './faq.model.js';
import type { FaqService } from './faq.service.js';

export interface FaqControllerDeps {
  service: FaqService;
}

export const createFaqController = ({ service }: FaqControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    res.json(await service.list(organizationOf(req).id, FaqListQuerySchema.parse(req.query)));
  };

  const create: RequestHandler = async (req, res) => {
    const actor = memberActorOf(req);
    res.status(201).json(await service.create(actor, CreateFaqEntryBodySchema.parse(req.body)));
  };

  const update: RequestHandler = async (req, res) => {
    const organizationId = organizationOf(req).id;
    const entryId = idParamOf(req);
    res.json(
      await service.update(organizationId, entryId, UpdateFaqEntryBodySchema.parse(req.body)),
    );
  };

  const remove: RequestHandler = async (req, res) => {
    const organizationId = organizationOf(req).id;
    await service.remove(organizationId, idParamOf(req));
    res.status(204).end();
  };

  return { list, create, update, remove };
};
