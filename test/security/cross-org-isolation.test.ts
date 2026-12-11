import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { beforeAll, describe, expect, it } from 'vitest';
import { can } from '../../src/config/permissions.js';
import {
  conversations,
  documents,
  exports,
  faqEntries,
  memberships,
  ROLES,
  visitors,
  webhookDeliveries,
  webhookEndpoints,
  type Role,
} from '../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../fixtures/app.js';
import { ORG_ISOLATION_CASES, type ResourceIds } from '../fixtures/org-isolation-cases.js';
import { signUp } from '../helpers/auth.js';
import { buildMembership } from '../helpers/identity-rows.js';
import { buildExport } from '../helpers/export-rows.js';
import { buildDocument, buildFaqEntry } from '../helpers/knowledge-rows.js';
import {
  callOperation,
  keysMissingFrom,
  keysWithoutOperation,
  listOrgOperations,
  listRegisteredOrgRoutes,
  type OrgOperation,
} from '../helpers/org-routes.js';
import { only } from '../helpers/rows.js';
import { PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import { buildWebhookDelivery, buildWebhookEndpoint } from '../helpers/webhook-rows.js';
import { buildConversation, buildVisitor } from '../helpers/widget-rows.js';

interface Account {
  cookie: string;
  organizationId: string;
}

interface World {
  app: Express;
  outsider: Account;
  otherOrganization: Account & { ids: ResourceIds };
  rolesOrganization: Record<Role, Account>;
}

const CASE_KEYS = Object.keys(ORG_ISOLATION_CASES);

const caseOf = (operation: OrgOperation) => {
  const isolationCase = ORG_ISOLATION_CASES[operation.key];
  if (!isolationCase) {
    throw new Error(`no isolation case for ${operation.key}`);
  }
  return isolationCase;
};

const createAccount = async (app: Express): Promise<Account> => {
  const account = await signUp(app);
  return { cookie: account.cookie, organizationId: account.body.organization.id };
};

const membershipIdOf = async (userId: string): Promise<string> =>
  only(await sharedDb().select().from(memberships).where(eq(memberships.userId, userId))).id;

const createInviteId = async (app: Express, account: Account): Promise<string> => {
  const response = await request(app)
    .post(`/api/orgs/${account.organizationId}/invites`)
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send({ role: 'agent' });
  return (response.body as { invite: { id: string } }).invite.id;
};

const createDocumentId = async (organizationId: string): Promise<string> => {
  const document = buildDocument(organizationId);
  await sharedDb().insert(documents).values(document);
  return document.id;
};

const createFaqEntryId = async (organizationId: string): Promise<string> => {
  const document = buildDocument(organizationId, { sourceType: 'faq', contentHash: null });
  await sharedDb().insert(documents).values(document);
  const entry = buildFaqEntry(organizationId, document.id);
  await sharedDb().insert(faqEntries).values(entry);
  return entry.id;
};

const createConversationId = async (organizationId: string): Promise<string> => {
  const visitor = buildVisitor(organizationId);
  await sharedDb().insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id);
  await sharedDb().insert(conversations).values(conversation);
  return conversation.id;
};

const createExportId = async (organizationId: string): Promise<string> => {
  const row = buildExport(organizationId);
  await sharedDb().insert(exports).values(row);
  return row.id;
};

const createWebhookIds = async (
  organizationId: string,
): Promise<Pick<ResourceIds, 'webhookEndpointId' | 'webhookDeliveryId'>> => {
  const endpoint = buildWebhookEndpoint(organizationId);
  await sharedDb().insert(webhookEndpoints).values(endpoint);
  const delivery = buildWebhookDelivery(organizationId, endpoint.id, { status: 'succeeded' });
  await sharedDb().insert(webhookDeliveries).values(delivery);
  return { webhookEndpointId: endpoint.id, webhookDeliveryId: delivery.id };
};

const createRolesOrganization = async (app: Express): Promise<Record<Role, Account>> => {
  const owner = await createAccount(app);
  const addMember = async (role: Role): Promise<Account> => {
    const member = await signUp(app);
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(owner.organizationId, member.body.user.id, role));
    return { cookie: member.cookie, organizationId: owner.organizationId };
  };
  return { owner, admin: await addMember('admin'), agent: await addMember('agent') };
};

let world: World;

beforeAll(async () => {
  const app = buildTestApp();
  const outsiderSignUp = await signUp(app);
  const otherSignUp = await signUp(app);
  const other = {
    cookie: otherSignUp.cookie,
    organizationId: otherSignUp.body.organization.id,
  };
  world = {
    app,
    outsider: {
      cookie: outsiderSignUp.cookie,
      organizationId: outsiderSignUp.body.organization.id,
    },
    otherOrganization: {
      ...other,
      ids: {
        memberId: await membershipIdOf(otherSignUp.body.user.id),
        inviteId: await createInviteId(app, other),
        documentId: await createDocumentId(other.organizationId),
        faqEntryId: await createFaqEntryId(other.organizationId),
        conversationId: await createConversationId(other.organizationId),
        exportId: await createExportId(other.organizationId),
        ...(await createWebhookIds(other.organizationId)),
      },
    },
    rolesOrganization: await createRolesOrganization(app),
  };
});

describe('cross-organization isolation', () => {
  it('SEG-01 every org route answers NOT_FOUND for another organization', async () => {
    const { app, outsider, otherOrganization } = world;
    const operations = listOrgOperations();
    expect(operations.length).toBeGreaterThan(0);

    for (const operation of operations) {
      const spec = caseOf(operation).call(otherOrganization.ids);

      const response = await callOperation(
        app,
        outsider.cookie,
        operation,
        otherOrganization.organizationId,
        spec,
      );

      expect(response.status, operation.key).toBe(404);
      expect(response.body, operation.key).toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('SEG-01 every org resource route answers NOT_FOUND for a resource id of another organization', async () => {
    const { app, outsider, otherOrganization } = world;
    const resourceOperations = listOrgOperations().filter(
      (operation) => caseOf(operation).usesResourceId,
    );
    expect(resourceOperations.length).toBeGreaterThan(0);

    for (const operation of resourceOperations) {
      const spec = caseOf(operation).call(otherOrganization.ids);

      const response = await callOperation(
        app,
        outsider.cookie,
        operation,
        outsider.organizationId,
        spec,
      );

      expect(response.status, operation.key).toBe(404);
      expect(response.body, operation.key).toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('SEG-01 every org route with a path parameter besides orgId is declared as a resource route', () => {
    const undeclared = listOrgOperations()
      .filter((operation) => /\{(?!orgId\})\w+\}/.test(operation.path))
      .filter((operation) => !caseOf(operation).usesResourceId)
      .map(({ key }) => key);

    expect(undeclared).toEqual([]);
  });

  it('SEG-01 the suite fails when an org route has no isolation case', () => {
    const documented = listOrgOperations();
    const unannounced: OrgOperation = {
      key: 'GET /api/orgs/{orgId}/widgets',
      method: 'get',
      path: '/api/orgs/{orgId}/widgets',
    };

    expect(keysMissingFrom(documented, CASE_KEYS)).toEqual([]);
    expect(keysMissingFrom([...documented, unannounced], CASE_KEYS)).toEqual([unannounced.key]);
    expect(keysWithoutOperation(documented, CASE_KEYS)).toEqual([]);
    expect(keysWithoutOperation(documented.slice(1), CASE_KEYS)).toEqual([documented[0]?.key]);
  });
});

describe('organization permission matrix', () => {
  it('SEG-02 every registered org route is documented and has an isolation case', () => {
    const registered = listRegisteredOrgRoutes(world.app);
    const registeredKeys = registered.map(({ key }) => key);

    const documentedKeys = listOrgOperations().map(({ key }) => key);

    expect(registeredKeys.length).toBeGreaterThan(0);
    expect([...registeredKeys].sort()).toEqual([...documentedKeys].sort());
    expect([...registeredKeys].sort()).toEqual([...CASE_KEYS].sort());
  });

  it('SEG-02 every org route is registered with the permission its case declares', () => {
    for (const route of listRegisteredOrgRoutes(world.app)) {
      const isolationCase = ORG_ISOLATION_CASES[route.key];
      expect(route.permissions, route.key).toEqual(
        isolationCase?.permission ? [isolationCase.permission] : [],
      );
    }
  });

  it('SEG-02 every org route without a permission states why', () => {
    for (const [key, isolationCase] of Object.entries(ORG_ISOLATION_CASES)) {
      if (isolationCase.permission === null) {
        expect(isolationCase.withoutPermissionBecause, key).toBeTruthy();
      } else {
        expect(isolationCase.withoutPermissionBecause, key).toBeUndefined();
      }
    }
  });

  it(
    'SEG-02 every org route enforces the permission matrix role by role',
    async () => {
      const { app, rolesOrganization } = world;
      const guardedOperations = listOrgOperations().filter(
        (operation) => caseOf(operation).permission !== null,
      );
      const ids: ResourceIds = {
        memberId: uuidv7(),
        inviteId: uuidv7(),
        documentId: uuidv7(),
        faqEntryId: uuidv7(),
        conversationId: uuidv7(),
        exportId: uuidv7(),
        webhookEndpointId: uuidv7(),
        webhookDeliveryId: uuidv7(),
      };

      for (const role of ROLES) {
        const account = rolesOrganization[role];
        for (const operation of guardedOperations) {
          const { permission, call } = caseOf(operation);
          if (permission === null) continue;
          const label = `${role} ${operation.key}`;

          const response = await callOperation(
            app,
            account.cookie,
            operation,
            account.organizationId,
            call(ids),
          );

          if (can(role, permission)) {
            expect(response.status, label).not.toBe(403);
            expect(response.body, label).not.toMatchObject({ code: 'FORBIDDEN' });
          } else {
            expect(response.status, label).toBe(403);
            expect(response.body, label).toMatchObject({ code: 'FORBIDDEN' });
          }
        }
      }
    },
    PGLITE_TIMEOUT_MS,
  );
});
