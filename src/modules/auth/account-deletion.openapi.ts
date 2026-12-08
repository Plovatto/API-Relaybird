import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { DeleteAccountBodySchema } from './account-deletion.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerAccountDeletionOpenApi = (registry: OpenAPIRegistry): void => {
  const body = registry.register('DeleteAccountBody', DeleteAccountBodySchema);

  registry.registerPath({
    method: 'delete',
    path: '/api/me',
    summary: 'Delete the own account after confirming the password',
    description:
      'Removes memberships, recovery codes and sessions and anonymizes the user so the email can be used again. Clears the rb_session cookie.',
    tags: ['auth'],
    request: { body: { content: { 'application/json': { schema: body } } } },
    responses: {
      204: { description: 'The account was deleted.' },
      400: errorResponse('VALIDATION_FAILED.'),
      401: errorResponse(
        'UNAUTHENTICATED: no valid session cookie; INVALID_CREDENTIALS: wrong password.',
      ),
      403: errorResponse('OWNER_REQUIRED: the user owns an organization that is not deleted.'),
      429: errorResponse(
        'ACCOUNT_LOCKED after 5 failed password checks for the email in 15 minutes, or RATE_LIMITED.',
      ),
    },
  });
};
