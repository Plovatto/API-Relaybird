import type { RequestHandler } from 'express';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { AuditQuerySchema } from './audit.model.js';
import type { AuditService } from './audit.service.js';

export interface AuditControllerDeps {
  db: Database;
  service: AuditService;
}

export const createAuditController = ({ db, service }: AuditControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    if (!req.membership) {
      throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    }
    const query = AuditQuerySchema.parse(req.query);
    res.json(await service.list(db, req.membership.organization.id, query));
  };

  return { list };
};
