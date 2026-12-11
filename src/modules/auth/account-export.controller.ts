import type { RequestHandler } from 'express';
import { getAuth } from '../../middleware/authenticate.js';
import type { AccountExportService } from './account-export.service.js';

export interface AccountExportControllerDeps {
  accountExport: AccountExportService;
}

export const createAccountExportController = ({ accountExport }: AccountExportControllerDeps) => {
  const download: RequestHandler = async (req, res) => {
    const { userId, sessionId } = getAuth(req);
    const body = await accountExport.buildExport(userId, sessionId);
    req.log.info({ userId }, 'account export downloaded');
    res
      .status(200)
      .setHeader(
        'Content-Disposition',
        `attachment; filename="relaybird-account-${body.exportedAt.slice(0, 10)}.json"`,
      )
      .setHeader('Cache-Control', 'no-store')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .json(body);
  };

  return { download };
};
