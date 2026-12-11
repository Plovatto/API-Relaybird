import type { Request } from 'express';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';
import { z } from '../lib/zod.js';

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

export const organizationOf = (req: Request) => {
  if (!req.membership) throw notFound();
  return req.membership.organization;
};

export const memberActorOf = (req: Request) => {
  if (!req.membership || !req.auth) throw notFound();
  return { userId: req.auth.userId, organization: req.membership.organization, ip: req.ip };
};

export const membershipIdOf = (req: Request): string => {
  if (!req.membership) throw notFound();
  return req.membership.membershipId;
};

export const uuidParamOf = (req: Request, name: string): string => {
  const parsed = z.uuid().safeParse(req.params[name]);
  if (!parsed.success) throw notFound();
  return parsed.data;
};

export const idParamOf = (req: Request): string => uuidParamOf(req, 'id');
