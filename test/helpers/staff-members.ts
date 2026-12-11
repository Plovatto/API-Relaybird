import type { Express } from 'express';
import { memberships, organizations, type Role } from '../../src/database/schema/index.js';
import { sharedDb } from '../fixtures/app.js';
import { signUp } from './auth.js';
import { buildMembership, buildOrganization } from './identity-rows.js';

type Actor = Awaited<ReturnType<typeof signUp>>;

export const addMember = async (app: Express, organizationId: string, role: Role) => {
  const member = await signUp(app);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organizationId, member.body.user.id, role));
  return member;
};

export const addOrganization = async (owner: Actor) => {
  const organization = buildOrganization();
  await sharedDb().insert(organizations).values(organization);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organization.id, owner.body.user.id, 'owner'));
  return organization.id;
};
