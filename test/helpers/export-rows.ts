import { v7 as uuidv7 } from 'uuid';
import type { NewExportRow } from '../../src/database/schema/index.js';

export const buildExport = (
  organizationId: string,
  overrides: Partial<NewExportRow> = {},
): NewExportRow => ({
  id: uuidv7(),
  organizationId,
  kind: 'conversations',
  status: 'queued',
  periodFrom: '2026-05-01',
  periodTo: '2026-05-31',
  ...overrides,
});
