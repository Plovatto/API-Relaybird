import type { RequestHandler } from 'express';
import { clearSessionCookie } from '../../lib/session-cookie.js';
import { getAuth } from '../../middleware/authenticate.js';
import { DeleteAccountBodySchema } from './account-deletion.model.js';
import type { AccountDeletionService } from './account-deletion.service.js';

export interface AccountDeletionControllerDeps {
  accountDeletion: AccountDeletionService;
  secureCookie: boolean;
}

export const createAccountDeletionController = ({
  accountDeletion,
  secureCookie,
}: AccountDeletionControllerDeps) => {
  const remove: RequestHandler = async (req, res) => {
    const { password } = DeleteAccountBodySchema.parse(req.body);
    await accountDeletion.deleteAccount(getAuth(req).userId, password, req.ip);
    clearSessionCookie(res, secureCookie);
    res.status(204).end();
  };

  return { remove };
};
