import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { getAuth } from '../../middleware/authenticate.js';
import { TransferOwnershipBodySchema } from './ownership-transfer.model.js';
import type { OwnershipTransferService } from './ownership-transfer.service.js';
import type { OrganizationMembership } from './organizations.model.js';

export interface OwnershipTransferControllerDeps {
  ownershipTransfer: OwnershipTransferService;
}

const currentMembership = (req: Request): OrganizationMembership => {
  if (!req.membership) {
    throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
  }
  return req.membership;
};

export const createOwnershipTransferController = ({
  ownershipTransfer,
}: OwnershipTransferControllerDeps) => {
  const transfer: RequestHandler = async (req, res) => {
    const input = TransferOwnershipBodySchema.parse(req.body);
    await ownershipTransfer.transferOwnership(
      currentMembership(req),
      getAuth(req).userId,
      input,
      req.ip,
    );
    res.status(204).end();
  };

  return { transfer };
};
