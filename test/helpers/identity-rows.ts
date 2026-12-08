import { v7 as uuidv7 } from 'uuid';
import type { NewMembership, NewOrganization, NewUser } from '../../src/database/schema/index.js';

export const buildUser = (overrides: Partial<NewUser> = {}): NewUser => ({
  id: uuidv7(),
  email: `user-${uuidv7()}@example.com`,
  name: 'Ana',
  passwordHash: 'hash',
  ...overrides,
});

export const buildOrganization = (overrides: Partial<NewOrganization> = {}): NewOrganization => ({
  id: uuidv7(),
  name: 'Acme',
  slug: `acme-${uuidv7()}`,
  ...overrides,
});

export const buildMembership = (
  organizationId: string,
  userId: string,
  role: NewMembership['role'],
): NewMembership => ({ id: uuidv7(), organizationId, userId, role });
