import type { Database } from '../../database/client.js';
import { installationOrigin } from './allowed-domains.js';
import type { VisitorContext } from './visitor-auth.js';
import { updateVisitorOrigin } from './visitor.repository.js';
import { findWidgetSettings } from './widget-settings.repository.js';

export const createPageOriginRecorder =
  (db: Database) =>
  async ({ visitorId, organizationId }: VisitorContext, pageOrigin: string): Promise<void> => {
    const widget = await findWidgetSettings(db, organizationId);
    if (!widget) return;
    const origin = installationOrigin(pageOrigin, widget);
    if (origin !== null) await updateVisitorOrigin(db, organizationId, visitorId, origin);
  };
