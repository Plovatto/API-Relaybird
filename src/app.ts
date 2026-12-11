import express, { type Express } from 'express';
import type { Logger } from 'pino';
import { createHttpLogger } from './config/logger.js';
import {
  globalRateLimitFor,
  INVITE_PREVIEW_RATE_LIMIT,
  JSON_BODY_LIMIT,
  USER_RATE_LIMIT,
  type RateLimitConfig,
} from './config/limits.js';
import { METRICS_RATE_LIMIT } from './config/metrics.js';
import { VISITOR_SESSION_RATE_LIMIT, WIDGET_CONFIG_RATE_LIMIT } from './config/widget.js';
import { billingConfigured, type Env } from './config/env.js';
import type { Database } from './database/client.js';
import type { LlmProvider } from './llm/types.js';
import { systemClock, type Clock } from './lib/clock.js';
import type { ObjectStorage } from './storage/index.js';
import type { PasswordHasher } from './lib/password.js';
import type { HostResolver } from './lib/ssrf-guard.js';
import { createDocsRouter } from './openapi/index.js';
import {
  createStaffSocketPort,
  noopRealtimeHub,
  type RealtimeHub,
  type StaffSocketPort,
} from './sockets/index.js';
import { createAnalyticsModule } from './modules/analytics/index.js';
import { createAnswerEngine, createAssistantModule } from './modules/assistant/index.js';
import { createAuditModule, createAuditService } from './modules/audit/index.js';
import { createAuthModule } from './modules/auth/index.js';
import { createBillingModule, type StripeGateway } from './modules/billing/index.js';
import {
  createConversationWebhooks,
  createStaffConversationsModule,
  createStaffConversationDetailModule,
  createInactivityPort,
  createStaffMessagesModule,
  createStaffTransitionsModule,
  createVisitorMessagingModule,
  createVisitorMessagingPort,
  type InactivityPort,
  type VisitorMessagingPort,
} from './modules/conversations/index.js';
import { createDocumentsModule } from './modules/documents/index.js';
import { createExportsModule } from './modules/exports/index.js';
import { createFaqModule } from './modules/faq/index.js';
import { createHealthRouter } from './modules/health/index.js';
import { createInvitesModule } from './modules/invites/index.js';
import { createMembersModule } from './modules/members/index.js';
import {
  createPresenceModule,
  createPresenceService,
  type PresenceService,
} from './modules/presence/index.js';
import {
  createMetricsModule,
  createRetentionSummaryStore,
  type RetentionSummaryStore,
} from './modules/metrics/index.js';
import { createOrganizationsModule } from './modules/organizations/index.js';
import {
  createWebhookEventsPort,
  createWebhooksModule,
  type WebhookEventsPort,
} from './modules/webhooks/index.js';
import {
  createVisitorAuth,
  createWidgetPublicModule,
  createWidgetSettingsModule,
} from './modules/widget/index.js';
import { corsPolicy } from './middleware/cors.js';
import { globalRateLimit } from './middleware/rate-limit.js';
import { originCheck } from './middleware/origin-check.js';
import { securityHeaders } from './middleware/security-headers.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';

export interface AppDeps {
  env: Env;
  logger: Logger;
  db: Database;
  llm: LlmProvider;
  storage: ObjectStorage;
  passwordHasher: PasswordHasher;
  clock?: Clock;
  realtime?: RealtimeHub;
  presence?: PresenceService;
  visitorMessaging?: VisitorMessagingPort;
  inactivity?: InactivityPort;
  staffSockets?: StaffSocketPort;
  webhookEvents?: WebhookEventsPort;
  rateLimit?: RateLimitConfig;
  userRateLimit?: RateLimitConfig;
  invitePreviewRateLimit?: RateLimitConfig;
  widgetConfigRateLimit?: RateLimitConfig;
  visitorSessionRateLimit?: RateLimitConfig;
  metricsRateLimit?: RateLimitConfig;
  retentionSummary?: RetentionSummaryStore;
  urlResolver?: HostResolver;
  stripe?: StripeGateway;
}

export const createApp = ({
  env,
  logger,
  db,
  llm,
  storage,
  passwordHasher,
  clock = systemClock,
  realtime,
  presence = createPresenceService({
    db,
    clock,
    realtime: realtime ?? noopRealtimeHub,
    logger,
  }),
  visitorMessaging = createVisitorMessagingPort(clock),
  inactivity = createInactivityPort(),
  staffSockets = createStaffSocketPort(clock),
  webhookEvents = createWebhookEventsPort({ db, clock, logger }),
  rateLimit = globalRateLimitFor(env.GLOBAL_RATE_LIMIT_PER_MINUTE),
  userRateLimit = USER_RATE_LIMIT,
  invitePreviewRateLimit = INVITE_PREVIEW_RATE_LIMIT,
  widgetConfigRateLimit = WIDGET_CONFIG_RATE_LIMIT,
  visitorSessionRateLimit = VISITOR_SESSION_RATE_LIMIT,
  metricsRateLimit = METRICS_RATE_LIMIT,
  retentionSummary = createRetentionSummaryStore(),
  urlResolver,
}: AppDeps): Express => {
  const conversationWebhooks = createConversationWebhooks({
    db,
    webhooks: webhookEvents,
    webOrigin: env.WEB_ORIGIN,
  });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(createHttpLogger(logger));
  const metrics = createMetricsModule({
    db,
    clock,
    realtime: realtime ?? noopRealtimeHub,
    retention: retentionSummary,
    metricsToken: env.METRICS_TOKEN,
    rateLimit: metricsRateLimit,
    limits: { llm: env.PLATFORM_DAILY_LLM_LIMIT, embed: env.PLATFORM_DAILY_EMBED_LIMIT },
  });
  app.use(metrics.httpCounters.middleware);
  app.use(securityHeaders());
  app.use(metrics.router);
  const widget = createWidgetPublicModule({
    db,
    clock,
    configRateLimit: widgetConfigRateLimit,
    sessionRateLimit: visitorSessionRateLimit,
  });
  app.use(widget.configRouter);
  app.use(corsPolicy(env.WEB_ORIGIN));
  app.use(createHealthRouter(db, storage));
  app.use(globalRateLimit(rateLimit));
  app.use(createDocsRouter());
  app.use(originCheck(env.WEB_ORIGIN));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  const audit = createAuditService({ clock });
  const auth = createAuthModule({
    env,
    db,
    clock,
    passwordHasher,
    userRateLimit,
    audit,
    ...(realtime ? { realtime } : {}),
  });
  app.use(auth.router);
  app.use(
    createOrganizationsModule({
      db,
      clock,
      loginAttempts: auth.loginAttempts,
      audit,
      requireSession: auth.requireSession,
      ...(realtime ? { realtime } : {}),
    }).router,
  );
  app.use(createAuditModule({ db, service: audit }).router);
  app.use(createMembersModule({ db, clock, audit, ...(realtime ? { realtime } : {}) }).router);
  app.use(createPresenceModule(presence).router);
  app.use(createBillingModule({ db, clock, billingConfigured: billingConfigured(env) }).router);
  app.use(
    createDocumentsModule({
      db,
      clock,
      storage,
      audit,
      logger,
      ...(urlResolver ? { urlResolver } : {}),
      ...(realtime ? { realtime } : {}),
    }).router,
  );
  app.use(createExportsModule({ db, storage, clock, audit }).router);
  app.use(createStaffConversationDetailModule({ db }).router);
  app.use(
    createStaffTransitionsModule({
      db,
      clock,
      inactivity,
      webhooks: conversationWebhooks,
      ...(realtime ? { realtime } : {}),
    }).router,
  );
  app.use(
    createStaffMessagesModule({
      db,
      clock,
      logger,
      port: staffSockets,
      ...(realtime ? { realtime } : {}),
    }).router,
  );
  app.use(createFaqModule({ db, clock, audit, ...(realtime ? { realtime } : {}) }).router);
  app.use(createAnalyticsModule({ db, clock }).router);
  const engine = createAnswerEngine({
    db,
    llm,
    clock,
    logger,
    limits: { platformDailyLlmLimit: env.PLATFORM_DAILY_LLM_LIMIT },
  });
  app.use(createAssistantModule({ db, clock, audit, engine }).router);
  app.use(
    createWidgetSettingsModule({ db, clock, audit, ...(realtime ? { realtime } : {}) }).router,
  );
  app.use(
    createInvitesModule({
      db,
      clock,
      audit,
      webOrigin: env.WEB_ORIGIN,
      requireSession: auth.requireSession,
      previewRateLimit: invitePreviewRateLimit,
    }).router,
  );
  app.use(
    createWebhooksModule({
      db,
      clock,
      audit,
      encryptionKey: env.ENCRYPTION_KEY,
      allowLoopback: env.WEBHOOK_ALLOW_LOOPBACK,
      ...(urlResolver ? { urlResolver } : {}),
    }).router,
  );
  app.use(widget.sessionsRouter);
  app.use(
    createVisitorMessagingModule({
      db,
      clock,
      logger,
      engine,
      requireVisitor: createVisitorAuth({ db, clock }).requireVisitor,
      port: visitorMessaging,
      inactivity,
      webhooks: conversationWebhooks,
      ...(realtime ? { realtime } : {}),
    }).router,
  );
  app.use(createStaffConversationsModule({ db }).router);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};
