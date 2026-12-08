import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  RecoverBodySchema,
  RecoverResponseSchema,
  RegenerateRecoveryCodesBodySchema,
  RegenerateRecoveryCodesResponseSchema,
} from './recovery.model.js';
import { errorResponse } from './session.openapi.js';

export const registerRecoveryOpenApi = (registry: OpenAPIRegistry): void => {
  const recoverBody = registry.register('RecoverBody', RecoverBodySchema);
  const recoverResponse = registry.register('RecoverResponse', RecoverResponseSchema);
  const regenerateBody = registry.register(
    'RegenerateRecoveryCodesBody',
    RegenerateRecoveryCodesBodySchema,
  );
  const regenerateResponse = registry.register(
    'RegenerateRecoveryCodesResponse',
    RegenerateRecoveryCodesResponseSchema,
  );

  registry.registerPath({
    method: 'post',
    path: '/api/auth/recover',
    summary: 'Set a new password with a recovery code',
    tags: ['auth'],
    request: { body: { content: { 'application/json': { schema: recoverBody } } } },
    responses: {
      200: {
        description:
          'Password replaced, the code consumed and every older session revoked. Sets a new rb_session cookie and returns how many codes remain.',
        content: { 'application/json': { schema: recoverResponse } },
      },
      400: errorResponse('VALIDATION_FAILED or PASSWORD_TOO_COMMON.'),
      401: errorResponse(
        'INVALID_RECOVERY_CODE: wrong, used or unknown code, or unknown email (same answer).',
      ),
      429: errorResponse(
        'ACCOUNT_LOCKED after 5 failures for the email in 15 minutes, or RATE_LIMITED after 20 failures from the IP.',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/me/recovery-codes',
    summary: 'Replace the recovery codes with a new set',
    tags: ['auth'],
    request: { body: { content: { 'application/json': { schema: regenerateBody } } } },
    responses: {
      200: {
        description: 'The previous codes stop working. The 8 new codes are shown only once.',
        content: { 'application/json': { schema: regenerateResponse } },
      },
      400: errorResponse('VALIDATION_FAILED.'),
      401: errorResponse(
        'UNAUTHENTICATED: no valid session cookie, or INVALID_CREDENTIALS: wrong password (counts as a failure).',
      ),
      429: errorResponse('ACCOUNT_LOCKED, or RATE_LIMITED.'),
    },
  });
};
