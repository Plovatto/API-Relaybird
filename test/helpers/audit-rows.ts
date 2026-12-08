import { v7 as uuidv7 } from 'uuid';
import type { NewAuditEvent } from '../../src/database/schema/index.js';

export const buildAuditEvent = (
  organizationId: string,
  overrides: Partial<NewAuditEvent> = {},
): NewAuditEvent => ({
  id: uuidv7(),
  organizationId,
  type: 'auth.login',
  createdAt: new Date('2026-05-01T12:00:00.000Z'),
  ...overrides,
});
