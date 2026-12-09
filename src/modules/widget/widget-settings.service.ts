import type { Database } from '../../database/client.js';
import type { Plan, WidgetSettings } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AuditService } from '../audit/index.js';
import { normalizeAllowedDomains } from './domain-entries.js';
import {
  changedWidgetFields,
  toWidgetSettingsBody,
  toWidgetSettingsResponse,
  type WidgetSettingsBody,
  type WidgetSettingsResponse,
} from './widget-settings.model.js';
import {
  getOrCreateWidgetSettings,
  listInstallations,
  replacePublicKey,
  updateWidgetSettings,
} from './widget-settings.repository.js';

export interface WidgetSettingsServiceDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  realtime?: RealtimeHub;
}

export interface WidgetSettingsActor {
  userId: string;
  organizationId: string;
  plan: Plan;
  ip: string | undefined;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const badgeNotIncluded = () =>
  new AppError(422, 'PLAN_LIMIT_REACHED', messages.PLAN_LIMIT_REACHED, {
    resource: 'widgetBadge',
  });

const present = async (db: Database, row: WidgetSettings): Promise<WidgetSettingsResponse> =>
  toWidgetSettingsResponse(row, await listInstallations(db, row.organizationId));

export const createWidgetSettingsService = ({
  db,
  clock,
  audit,
  realtime = noopRealtimeHub,
}: WidgetSettingsServiceDeps) => {
  const get = async (organizationId: string): Promise<WidgetSettingsResponse> => {
    const row = await getOrCreateWidgetSettings(db, organizationId);
    if (!row) throw notFound();
    return present(db, row);
  };

  const update = (
    { userId, organizationId, plan, ip }: WidgetSettingsActor,
    body: WidgetSettingsBody,
  ): Promise<WidgetSettingsResponse> =>
    db.transaction(async (tx) => {
      if (body.hideBadge && plan === 'free') throw badgeNotIncluded();
      const current = await getOrCreateWidgetSettings(tx, organizationId);
      if (!current) throw notFound();
      const next = {
        ...body,
        allowedDomains: normalizeAllowedDomains(body.allowedDomains, body.testMode),
      };
      const changed = changedWidgetFields(toWidgetSettingsBody(current), next);
      const saved = await updateWidgetSettings(tx, organizationId, next, clock());
      if (!saved) throw notFound();
      if (changed.length > 0) {
        await audit.record(tx, {
          organizationId,
          type: 'widget.updated',
          actorUserId: userId,
          targetType: 'widget_settings',
          targetId: organizationId,
          metadata: { changed },
          ...(ip === undefined ? {} : { ip }),
        });
      }
      return present(tx, saved);
    });

  const rotateKey = async ({
    userId,
    organizationId,
    ip,
  }: WidgetSettingsActor): Promise<WidgetSettingsResponse> => {
    const rotated = await db.transaction(async (tx) => {
      if (!(await getOrCreateWidgetSettings(tx, organizationId))) throw notFound();
      const saved = await replacePublicKey(tx, organizationId, clock());
      if (!saved) throw notFound();
      await audit.record(tx, {
        organizationId,
        type: 'widget.key_rotated',
        actorUserId: userId,
        targetType: 'widget_settings',
        targetId: organizationId,
        ...(ip === undefined ? {} : { ip }),
      });
      return present(tx, saved);
    });
    realtime.disconnectVisitors(organizationId);
    return rotated;
  };

  return { get, update, rotateKey };
};

export type WidgetSettingsService = ReturnType<typeof createWidgetSettingsService>;
