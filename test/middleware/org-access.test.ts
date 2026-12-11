import express, { type Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { can, PERMISSION_KEYS } from '../../src/config/permissions.js';
import { ROLES, type Role } from '../../src/database/schema/index.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { permissionGuardedBy, requirePermission } from '../../src/middleware/org-access.js';
import type { OrganizationMembership } from '../../src/modules/organizations/organizations.model.js';

const pathFor = (key: string): string => `/${key.replace(':', '--')}`;

const buildApp = (role: Role | undefined): Express => {
  const app = express();
  app.use((req, _res, next) => {
    if (role) {
      req.membership = {
        membershipId: 'm',
        role,
        organization: { isDemo: false },
      } as OrganizationMembership;
    }
    next();
  });
  for (const key of PERMISSION_KEYS) {
    app.get(pathFor(key), requirePermission(key), (_req, res) => {
      res.json({ ok: true });
    });
  }
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

describe('requirePermission', () => {
  it.each(ROLES)(
    'SEG-02 allows or refuses every key for %s exactly as the matrix says',
    async (role) => {
      const app = buildApp(role);

      for (const key of PERMISSION_KEYS) {
        const response = await request(app).get(pathFor(key));
        if (can(role, key)) {
          expect(response.status).toBe(200);
        } else {
          expect(response.status).toBe(403);
          expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
        }
      }
    },
  );

  it.each(PERMISSION_KEYS)('SEG-02 exposes the permission key %s it guards', (key) => {
    expect(permissionGuardedBy(requirePermission(key))).toBe(key);
  });

  it('SEG-02 reports no permission for a handler that is not a permission guard', () => {
    expect(
      permissionGuardedBy((_req, _res, next) => {
        next();
      }),
    ).toBeUndefined();
  });

  it('SEG-01 answers NOT_FOUND when no membership was loaded, never grants access', async () => {
    const response = await request(buildApp(undefined)).get(pathFor('org:read'));

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });
});
