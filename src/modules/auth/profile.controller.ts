import type { RequestHandler } from 'express';
import { setSessionCookie } from '../../lib/session-cookie.js';
import { getAuth } from '../../middleware/authenticate.js';
import { ChangePasswordBodySchema, UpdateProfileBodySchema } from './profile.model.js';
import type { ProfileService } from './profile.service.js';

export interface ProfileControllerDeps {
  service: ProfileService;
  secureCookie: boolean;
}

export const createProfileController = ({ service, secureCookie }: ProfileControllerDeps) => {
  const update: RequestHandler = async (req, res) => {
    const body = UpdateProfileBodySchema.parse(req.body);
    res.json(await service.updateProfile(getAuth(req), body));
  };

  const changePassword: RequestHandler = async (req, res) => {
    const body = ChangePasswordBodySchema.parse(req.body);
    const { body: response, sessionToken } = await service.changePassword(getAuth(req), body, {
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setSessionCookie(res, sessionToken, secureCookie);
    res.json(response);
  };

  return { update, changePassword };
};
