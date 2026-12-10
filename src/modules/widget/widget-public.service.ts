import { v7 as uuidv7 } from 'uuid';
import { VISITOR_TOKEN } from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { generateVisitorToken, hashToken } from '../../lib/tokens.js';
import { getAssistantSettings } from '../assistant/index.js';
import { installationOrigin } from './allowed-domains.js';
import {
  isPublicKey,
  type CreateVisitorSessionBody,
  type PublicWidgetConfig,
  type VisitorSessionResponse,
} from './widget-public.model.js';
import { widgetPublicMessages } from './widget-public.messages.js';
import { findPublicWidgetByKey, type PublicWidgetRecord } from './widget-public.repository.js';
import { insertVisitor } from './visitor.repository.js';

export interface WidgetPublicServiceDeps {
  db: Database;
  clock: Clock;
}

const widgetDisabled = () =>
  new AppError(404, 'WIDGET_DISABLED', widgetPublicMessages.WIDGET_DISABLED);

export const createWidgetPublicService = ({ db, clock }: WidgetPublicServiceDeps) => {
  const requireWidget = async (publicKey: string): Promise<PublicWidgetRecord> => {
    const widget = isPublicKey(publicKey) ? await findPublicWidgetByKey(db, publicKey) : undefined;
    if (!widget) throw widgetDisabled();
    return widget;
  };

  const getConfig = async (publicKey: string): Promise<PublicWidgetConfig> => {
    const widget = await requireWidget(publicKey);
    const assistant = await getAssistantSettings(db, widget.organizationId);
    return {
      organizationName: widget.organizationName,
      assistantName: assistant.name,
      color: widget.color,
      position: widget.position,
      launcherLabel: widget.launcherLabel,
      welcome: assistant.welcome,
      defaultLocale: widget.defaultLocale,
      allowedDomains: widget.allowedDomains,
      testMode: widget.testMode,
      showBadge: widget.plan === 'free' || !widget.hideBadge,
      handoffEnabled: assistant.handoffEnabled,
    };
  };

  const createSession = async ({
    publicKey,
    locale,
    pageOrigin,
  }: CreateVisitorSessionBody): Promise<VisitorSessionResponse> => {
    const widget = await requireWidget(publicKey);
    const now = clock();
    const token = generateVisitorToken();
    const visitorId = uuidv7();
    const expiresAt = new Date(now.getTime() + VISITOR_TOKEN.ttlMs);
    await insertVisitor(db, {
      id: visitorId,
      organizationId: widget.organizationId,
      tokenHash: hashToken(token),
      locale,
      firstSeenAt: now,
      lastSeenAt: now,
      expiresAt,
      lastOrigin: installationOrigin(pageOrigin, widget),
    });
    return { token, visitor: { id: visitorId, locale }, expiresAt: expiresAt.toISOString() };
  };

  return { getConfig, createSession };
};

export type WidgetPublicService = ReturnType<typeof createWidgetPublicService>;
