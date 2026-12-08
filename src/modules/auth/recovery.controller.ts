import type { RequestHandler } from 'express';
import { setSessionCookie } from '../../lib/session-cookie.js';
import { getAuth } from '../../middleware/authenticate.js';
import { RecoverBodySchema, RegenerateRecoveryCodesBodySchema } from './recovery.model.js';
import type { RecoveryService } from './recovery.service.js';

export interface RecoveryControllerDeps {
  recovery: RecoveryService;
  secureCookie: boolean;
}

export const createRecoveryController = ({ recovery, secureCookie }: RecoveryControllerDeps) => {
  const recover: RequestHandler = async (req, res) => {
    const body = RecoverBodySchema.parse(req.body);
    const { body: response, sessionToken } = await recovery.recover(body, {
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setSessionCookie(res, sessionToken, secureCookie);
    res.json(response);
  };

  const regenerateCodes: RequestHandler = async (req, res) => {
    const { password } = RegenerateRecoveryCodesBodySchema.parse(req.body);
    res.json(await recovery.regenerateCodes(getAuth(req).userId, password, req.ip));
  };

  return { recover, regenerateCodes };
};
