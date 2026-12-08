import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  memberships,
  organizations,
  users,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { OrganizationSummarySchema } from '../../../src/modules/auth/auth.model.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

const slugOf = (response: request.Response): string =>
  OrganizationSummarySchema.parse(response.body).slug;

const createOrganization = (app: TestApp, body: object, cookie?: string) => {
  const call = request(app).post('/api/orgs').set('Origin', webOrigin);
  return (cookie ? call.set('Cookie', cookie) : call).send(body);
};

const updateOrganization = (app: TestApp, orgId: string, body: object, cookie?: string) => {
  const call = request(app).patch(`/api/orgs/${orgId}`).set('Origin', webOrigin);
  return (cookie ? call.set('Cookie', cookie) : call).send(body);
};

const signUpMemberOf = async (app: TestApp, organizationId: string, role: Role) => {
  const member = await signUp(app);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organizationId, member.body.user.id, role));
  return member;
};

describe('POST /api/orgs', () => {
  it('RF-ORG-01 creates an organization with a unique slug and the creator as owner', async () => {
    const app = buildTestApp();
    const user = await signUp(app);

    const response = await createOrganization(app, { name: 'Second Company' }, user.cookie);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      name: 'Second Company',
      slug: 'second-company',
      timezone: 'America/Sao_Paulo',
      defaultLocale: 'en',
      plan: 'free',
    });
    const created = response.body as { id: string };
    const rows = await sharedDb()
      .select()
      .from(memberships)
      .where(eq(memberships.organizationId, created.id));
    expect(only(rows)).toMatchObject({ userId: user.body.user.id, role: 'owner' });
  });

  it('RF-ORG-01 the default language is the profile locale of the creator', async () => {
    const app = buildTestApp();
    const user = await signUp(app);
    await sharedDb().update(users).set({ locale: 'pt' }).where(eq(users.id, user.body.user.id));

    const response = await createOrganization(app, { name: 'Empresa Nova' }, user.cookie);

    expect(response.body).toMatchObject({ defaultLocale: 'pt' });
  });

  it('RF-ORG-01 builds the slug from an accented name', async () => {
    const app = buildTestApp();
    const user = await signUp(app);

    const response = await createOrganization(app, { name: 'Café Ação Zeta' }, user.cookie);

    expect(response.body).toMatchObject({ slug: 'cafe-acao-zeta' });
  });

  it('RF-ORG-01 a taken slug gets a random suffix', async () => {
    const app = buildTestApp();
    const user = await signUp(app);
    await createOrganization(app, { name: 'Twin Company' }, user.cookie);

    const response = await createOrganization(app, { name: 'Twin Company' }, user.cookie);

    expect(response.status).toBe(201);
    expect(slugOf(response)).toMatch(/^twin-company-[a-z0-9]{6}$/);
  });

  it('RF-ORG-01 an emoji-only name falls back to the org slug', async () => {
    const app = buildTestApp();
    const user = await signUp(app);

    const response = await createOrganization(app, { name: '🚀🚀' }, user.cookie);

    expect(response.status).toBe(201);
    expect(slugOf(response)).toMatch(/^org(-[a-z0-9]{6})?$/);
  });

  it('RF-ORG-01 a name shorter than 2 characters is VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const user = await signUp(app);

    const response = await createOrganization(app, { name: 'A' }, user.cookie);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RN-04 refuses a fourth owned organization with LIMIT_ORGANIZATIONS', async () => {
    const app = buildTestApp();
    const user = await signUp(app);
    await createOrganization(app, { name: 'Second Org' }, user.cookie);
    await createOrganization(app, { name: 'Third Org' }, user.cookie);

    const response = await createOrganization(app, { name: 'Fourth Org' }, user.cookie);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'LIMIT_ORGANIZATIONS' });
  });

  it('RN-04 deleted organizations do not count toward the limit', async () => {
    const app = buildTestApp();
    const user = await signUp(app);
    await createOrganization(app, { name: 'Second Org' }, user.cookie);
    await createOrganization(app, { name: 'Third Org' }, user.cookie);
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: new Date() })
      .where(eq(organizations.id, user.body.organization.id));

    const response = await createOrganization(app, { name: 'Fourth Org' }, user.cookie);

    expect(response.status).toBe(201);
  });

  it('RN-04 memberships as admin or agent do not count toward the owned limit', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const user = await signUp(app);
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(owner.body.organization.id, user.body.user.id, 'admin'));
    await createOrganization(app, { name: 'Second Org' }, user.cookie);

    const response = await createOrganization(app, { name: 'Third Org' }, user.cookie);

    expect(response.status).toBe(201);
  });

  it('SEG-01 answers UNAUTHENTICATED without a session', async () => {
    const app = buildTestApp();

    const response = await createOrganization(app, { name: 'No Session' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});

describe('PATCH /api/orgs/:orgId', () => {
  it('RF-ORG-03 the owner updates name, timezone and default language', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await updateOrganization(
      app,
      owner.body.organization.id,
      { name: 'Renamed Company', timezone: 'Europe/Lisbon', defaultLocale: 'pt' },
      owner.cookie,
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: owner.body.organization.id,
      name: 'Renamed Company',
      timezone: 'Europe/Lisbon',
      defaultLocale: 'pt',
    });
  });

  it('RF-ORG-03 an admin updates the organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await signUpMemberOf(app, owner.body.organization.id, 'admin');

    const response = await updateOrganization(
      app,
      owner.body.organization.id,
      { timezone: 'UTC' },
      admin.cookie,
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ timezone: 'UTC' });
  });

  it('RF-ORG-03 the slug does not change on rename', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await updateOrganization(
      app,
      owner.body.organization.id,
      { name: 'Completely Different' },
      owner.cookie,
    );

    expect(response.body).toMatchObject({ slug: owner.body.organization.slug });
  });

  it('RF-ORG-03 an unknown timezone is VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await updateOrganization(
      app,
      owner.body.organization.id,
      { timezone: 'Mars/Olympus' },
      owner.cookie,
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-ORG-03 an unsupported default language is VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await updateOrganization(
      app,
      owner.body.organization.id,
      { defaultLocale: 'fr' },
      owner.cookie,
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-ORG-03 an empty body is VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await updateOrganization(app, owner.body.organization.id, {}, owner.cookie);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-02 an agent gets FORBIDDEN', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const agent = await signUpMemberOf(app, owner.body.organization.id, 'agent');

    const response = await updateOrganization(
      app,
      owner.body.organization.id,
      { name: 'Hijacked' },
      agent.cookie,
    );

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('RN-01 another organization answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);

    const response = await updateOrganization(
      app,
      owner.body.organization.id,
      { name: 'Hijacked' },
      outsider.cookie,
    );

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SEG-01 answers UNAUTHENTICATED without a session', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await updateOrganization(app, owner.body.organization.id, { name: 'Nope' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});
