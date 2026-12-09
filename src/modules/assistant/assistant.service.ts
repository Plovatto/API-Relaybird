import type { Database } from '../../database/client.js';
import { bumpKbVersion } from '../../database/kb-version.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import type { AuditService } from '../audit/index.js';
import {
  changedAssistantFields,
  defaultAssistantSettings,
  toAssistantSettingsResponse,
  type AssistantSettingsResponse,
  type UpdateAssistantSettingsBody,
} from './assistant.model.js';
import {
  findAssistantSettings,
  upsertAssistantSettings,
  type StoredAssistantSettings,
} from './assistant.repository.js';

export interface AssistantServiceDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
}

export interface AssistantActor {
  userId: string;
  organizationId: string;
  ip: string | undefined;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const effectiveSettings = ({ row, defaultLocale }: StoredAssistantSettings) =>
  row ? toAssistantSettingsResponse(row) : defaultAssistantSettings(defaultLocale);

export const getAssistantSettings = async (
  db: Database,
  organizationId: string,
): Promise<AssistantSettingsResponse> => {
  const stored = await findAssistantSettings(db, organizationId);
  if (!stored) throw notFound();
  return effectiveSettings(stored);
};

export const createAssistantService = ({ db, clock, audit }: AssistantServiceDeps) => {
  const get = (organizationId: string): Promise<AssistantSettingsResponse> =>
    getAssistantSettings(db, organizationId);

  const update = (
    { userId, organizationId, ip }: AssistantActor,
    body: UpdateAssistantSettingsBody,
  ): Promise<AssistantSettingsResponse> =>
    db.transaction(async (tx) => {
      const stored = await findAssistantSettings(tx, organizationId);
      if (!stored) throw notFound();
      const changed = changedAssistantFields(effectiveSettings(stored), body);
      await upsertAssistantSettings(tx, organizationId, body, clock());
      if (changed.length > 0) {
        await bumpKbVersion(tx, organizationId);
        await audit.record(tx, {
          organizationId,
          type: 'assistant.updated',
          actorUserId: userId,
          targetType: 'assistant_settings',
          targetId: organizationId,
          metadata: { changed },
          ...(ip === undefined ? {} : { ip }),
        });
      }
      return body;
    });

  return { get, update };
};

export type AssistantService = ReturnType<typeof createAssistantService>;
