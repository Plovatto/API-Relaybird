import type { Request, RequestHandler } from 'express';
import {
  idParamOf,
  memberActorOf,
  membershipIdOf,
  organizationOf,
} from '../../middleware/org-request.js';
import { CreateExportBodySchema, type ExportActor } from './exports.model.js';
import type { ExportsService } from './exports.service.js';

export interface ExportsControllerDeps {
  service: ExportsService;
}

const exportActorOf = (req: Request): ExportActor => {
  const { userId, organization, ip } = memberActorOf(req);
  return {
    userId,
    membershipId: membershipIdOf(req),
    organizationId: organization.id,
    timezone: organization.timezone,
    ip,
  };
};

export const createExportsController = ({ service }: ExportsControllerDeps) => {
  const create: RequestHandler = async (req, res) => {
    const body = CreateExportBodySchema.parse(req.body);
    res.status(202).json(await service.create(exportActorOf(req), body));
  };

  const get: RequestHandler = async (req, res) => {
    res.json(await service.get(organizationOf(req).id, idParamOf(req)));
  };

  const download: RequestHandler = async (req, res) => {
    const { filename, body } = await service.download(organizationOf(req).id, idParamOf(req));
    res
      .status(200)
      .set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(body.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      })
      .end(body);
  };

  return { create, get, download };
};
