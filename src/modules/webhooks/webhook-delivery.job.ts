import type { Logger } from 'pino';
import { WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE } from '../../config/webhooks.js';
import type { Database } from '../../database/client.js';
import type {
  WebhookDelivery,
  WebhookDeliveryErrorCode,
  WebhookDeliveryStatus,
  WebhookEndpoint,
} from '../../database/schema/index.js';
import { RetryLaterError, type JobHandler } from '../../jobs/index.js';
import type { Clock } from '../../lib/clock.js';
import type { Transport } from '../../lib/safe-fetch.js';
import { safePost } from '../../lib/safe-post.js';
import type { HostResolver } from '../../lib/ssrf-guard.js';
import type { Timers } from '../../lib/timers.js';
import { UrlBlockedError, UrlTimeoutError } from '../../lib/url-errors.js';
import { z } from '../../lib/zod.js';
import type { AuditService } from '../audit/index.js';
import {
  cancelPendingDeliveries,
  findWebhookDelivery,
  updatePendingWebhookDelivery,
} from './webhook-deliveries.repository.js';
import { serializeEnvelope } from './webhook-envelope.js';
import { toResponseExcerpt } from './webhook-excerpt.js';
import {
  clearWebhookEndpointFailing,
  disableFailingWebhookEndpoint,
  findWebhookEndpoint,
  markWebhookEndpointFailing,
} from './webhook-endpoints.repository.js';
import type { WebhookSecretBox } from './webhook-secret.js';
import { signatureHeader } from './webhook-signature.js';
import { checkWebhookUrlPolicy, WebhookUrlBlockedError } from './webhook-url.js';

export interface WebhookDeliveryDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  audit: AuditService;
  secretBox: WebhookSecretBox;
  allowLoopback: boolean;
  resolver?: HostResolver;
  transport?: Transport;
  timers?: Timers;
}

const PayloadSchema = z.object({ organizationId: z.uuid(), deliveryId: z.uuid() });

interface AttemptResult {
  errorCode: WebhookDeliveryErrorCode | null;
  responseStatus: number | null;
  excerpt: string | null;
  durationMs: number;
}

const HTTP_OK = { min: 200, max: 299 } as const;
const HTTP_REDIRECT = { min: 300, max: 399 } as const;

const inRange = (status: number, { min, max }: { min: number; max: number }): boolean =>
  status >= min && status <= max;

const errorCodeForStatus = (status: number): WebhookDeliveryErrorCode | null => {
  if (inRange(status, HTTP_OK)) return null;
  return inRange(status, HTTP_REDIRECT) ? 'REDIRECT_NOT_FOLLOWED' : 'HTTP_ERROR';
};

const errorCodeForFailure = (error: unknown): WebhookDeliveryErrorCode => {
  if (error instanceof UrlBlockedError || error instanceof WebhookUrlBlockedError) {
    return 'URL_BLOCKED';
  }
  return error instanceof UrlTimeoutError ? 'TIMEOUT' : 'CONNECTION_FAILED';
};

const statusAfterAttempt = (failed: boolean, willRetry: boolean): WebhookDeliveryStatus => {
  if (!failed) return 'succeeded';
  return willRetry ? 'pending' : 'failed';
};

const isRetryable = (errorCode: WebhookDeliveryErrorCode): boolean => errorCode !== 'URL_BLOCKED';

export const createWebhookDeliveryHandler = ({
  db,
  clock,
  logger,
  audit,
  secretBox,
  allowLoopback,
  resolver,
  transport,
  timers,
}: WebhookDeliveryDeps): JobHandler => {
  const transportOptions = {
    ...(resolver ? { resolver } : {}),
    ...(transport ? { transport } : {}),
    ...(timers ? { timers } : {}),
  };

  const elapsedSince = (startedAt: Date): number =>
    Math.max(0, clock().getTime() - startedAt.getTime());

  const attemptDelivery = async (
    delivery: WebhookDelivery,
    endpoint: WebhookEndpoint,
    startedAt: Date,
  ): Promise<AttemptResult> => {
    const body = serializeEnvelope({
      id: delivery.eventId,
      type: delivery.eventType,
      createdAt: delivery.eventCreatedAt.toISOString(),
      organizationId: delivery.organizationId,
      data: delivery.payload,
    });
    const secret = secretBox.open(endpoint.secretEncrypted, endpoint.id);
    const headers = {
      'content-type': 'application/json',
      'user-agent': WEBHOOK_SIGNATURE.userAgent,
      [WEBHOOK_SIGNATURE.headers.eventId]: delivery.eventId,
      [WEBHOOK_SIGNATURE.headers.eventType]: delivery.eventType,
      [WEBHOOK_SIGNATURE.headers.signature]: signatureHeader(
        secret,
        body,
        Math.floor(startedAt.getTime() / 1000),
      ),
    };
    try {
      const checked = checkWebhookUrlPolicy(endpoint.url, { allowLoopback });
      const response = await safePost(checked.url.href, {
        body,
        headers,
        allowLoopback: checked.loopback,
        timeoutMs: WEBHOOK_DELIVERY.timeoutMs,
        maxResponseBytes: WEBHOOK_DELIVERY.excerptBytes,
        ...transportOptions,
      });
      return {
        errorCode: errorCodeForStatus(response.status),
        responseStatus: response.status,
        excerpt: toResponseExcerpt(response.excerpt, WEBHOOK_DELIVERY.excerptBytes),
        durationMs: elapsedSince(startedAt),
      };
    } catch (error) {
      return {
        errorCode: errorCodeForFailure(error),
        responseStatus: null,
        excerpt: null,
        durationMs: elapsedSince(startedAt),
      };
    }
  };

  const trackEndpointHealth = async (
    tx: Database,
    organizationId: string,
    endpointId: string,
    failed: boolean,
    now: Date,
  ): Promise<boolean> => {
    if (!failed) {
      await clearWebhookEndpointFailing(tx, organizationId, endpointId);
      return false;
    }
    await markWebhookEndpointFailing(tx, organizationId, endpointId, now);
    const failingBefore = new Date(now.getTime() - WEBHOOK_DELIVERY.disableAfterMs);
    if (
      !(await disableFailingWebhookEndpoint(tx, organizationId, endpointId, now, failingBefore))
    ) {
      return false;
    }
    await cancelPendingDeliveries(tx, organizationId, endpointId, now);
    await audit.record(tx, {
      organizationId,
      type: 'webhook.disabled',
      targetType: 'webhook',
      targetId: endpointId,
      metadata: { reason: 'failing' },
    });
    return true;
  };

  const recordAttempt = async (
    delivery: WebhookDelivery,
    result: AttemptResult,
    now: Date,
  ): Promise<{ retryDelayMs: number | undefined; disabled: boolean }> => {
    const attempt = delivery.attempt + 1;
    const { errorCode } = result;
    const failed = errorCode !== null;
    const scheduledDelayMs = WEBHOOK_DELIVERY.retryDelaysMs[attempt - 1];
    const retryDelayMs =
      failed && isRetryable(errorCode) && attempt < delivery.maxAttempts
        ? scheduledDelayMs
        : undefined;
    const nextAttemptAt =
      retryDelayMs === undefined ? null : new Date(now.getTime() + retryDelayMs);
    const { settled, disabled } = await db.transaction(async (tx) => {
      const updated = await updatePendingWebhookDelivery(tx, delivery.organizationId, delivery.id, {
        attempt,
        status: statusAfterAttempt(failed, retryDelayMs !== undefined),
        responseStatus: result.responseStatus,
        responseExcerpt: result.excerpt,
        errorCode,
        durationMs: result.durationMs,
        lastAttemptAt: now,
        nextAttemptAt,
        updatedAt: now,
      });
      if (!updated) return { settled: false, disabled: false };
      const disabled = delivery.isTest
        ? false
        : await trackEndpointHealth(tx, delivery.organizationId, delivery.endpointId, failed, now);
      return { settled: true, disabled };
    });
    const retry = settled && !disabled ? retryDelayMs : undefined;
    return { retryDelayMs: retry, disabled };
  };

  const cancel = async (delivery: WebhookDelivery, now: Date): Promise<void> => {
    await updatePendingWebhookDelivery(db, delivery.organizationId, delivery.id, {
      status: 'canceled',
      nextAttemptAt: null,
      updatedAt: now,
    });
    logger.info({ deliveryId: delivery.id, endpointId: delivery.endpointId }, 'webhook canceled');
  };

  const deliver = async (organizationId: string, deliveryId: string): Promise<void> => {
    const delivery = await findWebhookDelivery(db, organizationId, deliveryId);
    if (delivery?.status !== 'pending') return;
    const now = clock();
    const endpoint = await findWebhookEndpoint(db, organizationId, delivery.endpointId);
    if (!endpoint || (!endpoint.isActive && !delivery.isTest)) {
      await cancel(delivery, now);
      return;
    }
    const result = await attemptDelivery(delivery, endpoint, now);
    const { retryDelayMs, disabled } = await recordAttempt(delivery, result, now);
    logger.info(
      {
        deliveryId,
        endpointId: endpoint.id,
        attempt: delivery.attempt + 1,
        responseStatus: result.responseStatus,
        errorCode: result.errorCode,
      },
      'webhook delivery attempted',
    );
    if (disabled) logger.warn({ endpointId: endpoint.id, organizationId }, 'webhook disabled');
    if (retryDelayMs !== undefined) throw new RetryLaterError(retryDelayMs);
  };

  const failStuckDelivery = async (organizationId: string, deliveryId: string): Promise<void> => {
    try {
      await updatePendingWebhookDelivery(db, organizationId, deliveryId, {
        status: 'failed',
        errorCode: 'CONNECTION_FAILED',
        nextAttemptAt: null,
        updatedAt: clock(),
      });
    } catch (error) {
      logger.error(
        { deliveryId, errorName: error instanceof Error ? error.name : 'UnknownError' },
        'webhook delivery could not be marked failed',
      );
    }
  };

  return async (job) => {
    const { organizationId, deliveryId } = PayloadSchema.parse(job.payload);
    try {
      await deliver(organizationId, deliveryId);
    } catch (error) {
      if (!(error instanceof RetryLaterError) && job.isFinalAttempt) {
        await failStuckDelivery(organizationId, deliveryId);
      }
      throw error;
    }
  };
};
