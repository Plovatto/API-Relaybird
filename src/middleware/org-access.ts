import type { RequestHandler } from 'express';
import { can, type PermissionKey } from '../config/permissions.js';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';
import type { OrganizationMembership } from '../modules/organizations/organizations.model.js';

declare module 'express-serve-static-core' {
  interface Request {
    membership?: OrganizationMembership;
  }
}

export type MembershipLookup = (
  organizationId: unknown,
  userId: string,
) => Promise<OrganizationMembership | undefined>;

export const createLoadMembership =
  (lookup: MembershipLookup): RequestHandler =>
  async (req, _res, next) => {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED));
      return;
    }
    const membership = await lookup(req.params['orgId'], req.auth.userId);
    if (!membership) {
      next(new AppError(404, 'NOT_FOUND', messages.NOT_FOUND));
      return;
    }
    req.membership = membership;
    next();
  };

const guardedPermissions = new WeakMap<RequestHandler, PermissionKey>();

export const requirePermission = (key: PermissionKey): RequestHandler => {
  const guard: RequestHandler = (req, _res, next) => {
    if (!req.membership) {
      next(new AppError(404, 'NOT_FOUND', messages.NOT_FOUND));
      return;
    }
    if (!can(req.membership.role, key)) {
      next(new AppError(403, 'FORBIDDEN', messages.FORBIDDEN));
      return;
    }
    next();
  };
  guardedPermissions.set(guard, key);
  return guard;
};

export const permissionGuardedBy = (handler: RequestHandler): PermissionKey | undefined =>
  guardedPermissions.get(handler);
