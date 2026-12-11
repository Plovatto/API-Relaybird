import type { PermissionKey } from '../../src/config/permissions.js';
import { TEST_PASSWORD } from '../helpers/auth.js';
import type { CallSpec } from '../helpers/org-routes.js';

export interface ResourceIds {
  memberId: string;
  inviteId: string;
  documentId: string;
  faqEntryId: string;
  conversationId: string;
  exportId: string;
  webhookEndpointId: string;
  webhookDeliveryId: string;
}

export interface OrgIsolationCase {
  permission: PermissionKey | null;
  withoutPermissionBecause?: string;
  usesResourceId: boolean;
  call: (ids: ResourceIds) => CallSpec;
}

const guarded = (
  permission: PermissionKey,
  call: OrgIsolationCase['call'] = () => ({ params: {} }),
  usesResourceId = false,
): OrgIsolationCase => ({ permission, usesResourceId, call });

export const ORG_ISOLATION_CASES: Readonly<Record<string, OrgIsolationCase>> = {
  'GET /api/orgs/{orgId}': guarded('org:read'),
  'PATCH /api/orgs/{orgId}': guarded('org:write', () => ({
    params: {},
    body: { name: 'Renamed organization' },
  })),
  'DELETE /api/orgs/{orgId}': guarded('org:delete', () => ({
    params: {},
    body: { name: 'a name that does not match', password: TEST_PASSWORD },
  })),
  'POST /api/orgs/{orgId}/transfer-ownership': guarded(
    'org:transfer',
    ({ memberId }) => ({ params: {}, body: { memberId, password: TEST_PASSWORD } }),
    true,
  ),
  'GET /api/orgs/{orgId}/audit': guarded('audit:read'),
  'GET /api/orgs/{orgId}/members': guarded('members:read'),
  'PATCH /api/orgs/{orgId}/members/{memberId}': guarded(
    'members:write',
    ({ memberId }) => ({ params: { memberId }, body: { role: 'agent' } }),
    true,
  ),
  'DELETE /api/orgs/{orgId}/members/{memberId}': guarded(
    'members:write',
    ({ memberId }) => ({ params: { memberId } }),
    true,
  ),
  'PATCH /api/orgs/{orgId}/members/me': {
    permission: null,
    withoutPermissionBecause:
      'every member may set the own display name, so only the membership check guards it',
    usesResourceId: false,
    call: () => ({ params: {}, body: { displayName: 'Another name' } }),
  },
  'GET /api/orgs/{orgId}/presence': guarded('conversations:read'),
  'GET /api/orgs/{orgId}/analytics': guarded('analytics:read'),
  'POST /api/orgs/{orgId}/members/me/leave': {
    permission: null,
    withoutPermissionBecause:
      'every member may leave an organization, so only the membership check guards it',
    usesResourceId: false,
    call: () => ({ params: {} }),
  },
  'GET /api/orgs/{orgId}/invites': guarded('members:write'),
  'POST /api/orgs/{orgId}/invites': guarded('members:write', () => ({
    params: {},
    body: { role: 'agent' },
  })),
  'DELETE /api/orgs/{orgId}/invites/{id}': guarded(
    'members:write',
    ({ inviteId }) => ({ params: { id: inviteId } }),
    true,
  ),
  'GET /api/orgs/{orgId}/documents': guarded('documents:read'),
  'POST /api/orgs/{orgId}/documents': guarded('documents:write', () => ({ params: {}, body: {} })),
  'POST /api/orgs/{orgId}/documents/faq-csv': guarded('documents:write', () => ({
    params: {},
    body: {},
  })),
  'POST /api/orgs/{orgId}/documents/url': guarded('documents:write', () => ({
    params: {},
    body: {},
  })),
  'GET /api/orgs/{orgId}/documents/usage': guarded('documents:read'),
  'GET /api/orgs/{orgId}/documents/{id}': guarded(
    'documents:read',
    ({ documentId }) => ({ params: { id: documentId } }),
    true,
  ),
  'GET /api/orgs/{orgId}/documents/{id}/chunks': guarded(
    'documents:read',
    ({ documentId }) => ({ params: { id: documentId } }),
    true,
  ),
  'PATCH /api/orgs/{orgId}/documents/{id}': guarded(
    'documents:write',
    ({ documentId }) => ({ params: { id: documentId }, body: { title: 'Renamed document' } }),
    true,
  ),
  'GET /api/orgs/{orgId}/conversations': guarded('conversations:read'),
  'GET /api/orgs/{orgId}/conversations/counts': guarded('conversations:read'),
  'GET /api/orgs/{orgId}/faq': guarded('documents:read'),
  'POST /api/orgs/{orgId}/faq': guarded('documents:write', () => ({
    params: {},
    body: { question: 'How long is delivery?', answer: 'Three business days.' },
  })),
  'PATCH /api/orgs/{orgId}/faq/{id}': guarded(
    'documents:write',
    ({ faqEntryId }) => ({ params: { id: faqEntryId }, body: { answer: 'Two business days.' } }),
    true,
  ),
  'DELETE /api/orgs/{orgId}/faq/{id}': guarded(
    'documents:write',
    ({ faqEntryId }) => ({ params: { id: faqEntryId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/exports/conversations': guarded('conversations:export', () => ({
    params: {},
    body: { from: '2020-01-01', to: '2020-01-31' },
  })),
  'GET /api/orgs/{orgId}/exports/{id}': guarded(
    'conversations:export',
    ({ exportId }) => ({ params: { id: exportId } }),
    true,
  ),
  'GET /api/orgs/{orgId}/exports/{id}/download': guarded(
    'conversations:export',
    ({ exportId }) => ({ params: { id: exportId } }),
    true,
  ),
  'GET /api/orgs/{orgId}/conversations/{id}': guarded(
    'conversations:read',
    ({ conversationId }) => ({ params: { id: conversationId } }),
    true,
  ),
  'GET /api/orgs/{orgId}/conversations/{id}/messages': guarded(
    'conversations:read',
    ({ conversationId }) => ({ params: { id: conversationId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/conversations/{id}/claim': guarded(
    'conversations:handle',
    ({ conversationId }) => ({ params: { id: conversationId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/conversations/{id}/release': guarded(
    'conversations:handle',
    ({ conversationId }) => ({ params: { id: conversationId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/conversations/{id}/return-to-ai': guarded(
    'conversations:handle',
    ({ conversationId }) => ({ params: { id: conversationId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/conversations/{id}/close': guarded(
    'conversations:handle',
    ({ conversationId }) => ({ params: { id: conversationId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/conversations/{id}/messages': guarded(
    'conversations:handle',
    ({ conversationId }) => ({
      params: { id: conversationId },
      body: { content: 'Hello', isInternalNote: true, clientId: 'isolation-1' },
    }),
    true,
  ),
  'GET /api/orgs/{orgId}/assistant': guarded('assistant:read'),
  'PUT /api/orgs/{orgId}/assistant': guarded('assistant:write', () => ({
    params: {},
    body: {
      name: 'Helper',
      tone: 'neutral',
      welcome: { pt: 'Olá!', en: 'Hello!' },
      fallback: { pt: 'Não sei.', en: 'I do not know.' },
      similarityThreshold: 0.7,
      handoffEnabled: false,
      extraInstructions: '',
    },
  })),
  'POST /api/orgs/{orgId}/assistant/playground': guarded('assistant:test', () => ({
    params: {},
    body: { question: 'How long does delivery take?', locale: 'en' },
  })),
  'GET /api/orgs/{orgId}/widget': guarded('widget:write'),
  'PUT /api/orgs/{orgId}/widget': guarded('widget:write', () => ({
    params: {},
    body: {
      color: '#2563eb',
      position: 'right',
      launcherLabel: null,
      allowedDomains: ['example.com'],
      testMode: false,
      hideBadge: false,
    },
  })),
  'POST /api/orgs/{orgId}/widget/rotate-key': guarded('widget:write'),
  'DELETE /api/orgs/{orgId}/documents/{id}': guarded(
    'documents:write',
    ({ documentId }) => ({ params: { id: documentId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/documents/{id}/reprocess': guarded(
    'documents:write',
    ({ documentId }) => ({ params: { id: documentId } }),
    true,
  ),
  'PUT /api/orgs/{orgId}/documents/{id}/file': guarded(
    'documents:write',
    ({ documentId }) => ({ params: { id: documentId }, body: {} }),
    true,
  ),
  'GET /api/orgs/{orgId}/webhooks': guarded('webhooks:write'),
  'POST /api/orgs/{orgId}/webhooks': guarded('webhooks:write', () => ({
    params: {},
    body: {},
  })),
  'GET /api/orgs/{orgId}/webhooks/{id}': guarded(
    'webhooks:write',
    ({ webhookEndpointId }) => ({ params: { id: webhookEndpointId } }),
    true,
  ),
  'PATCH /api/orgs/{orgId}/webhooks/{id}': guarded(
    'webhooks:write',
    ({ webhookEndpointId }) => ({ params: { id: webhookEndpointId }, body: { isActive: false } }),
    true,
  ),
  'DELETE /api/orgs/{orgId}/webhooks/{id}': guarded(
    'webhooks:write',
    ({ webhookEndpointId }) => ({ params: { id: webhookEndpointId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/webhooks/{id}/rotate-secret': guarded(
    'webhooks:write',
    ({ webhookEndpointId }) => ({ params: { id: webhookEndpointId } }),
    true,
  ),
  'GET /api/orgs/{orgId}/webhooks/{id}/deliveries': guarded(
    'webhooks:write',
    ({ webhookEndpointId }) => ({ params: { id: webhookEndpointId } }),
    true,
  ),
  'POST /api/orgs/{orgId}/webhooks/{id}/deliveries/{deliveryId}/redeliver': guarded(
    'webhooks:write',
    ({ webhookEndpointId, webhookDeliveryId }) => ({
      params: { id: webhookEndpointId, deliveryId: webhookDeliveryId },
    }),
    true,
  ),
  'POST /api/orgs/{orgId}/webhooks/{id}/test': guarded(
    'webhooks:write',
    ({ webhookEndpointId }) => ({ params: { id: webhookEndpointId } }),
    true,
  ),
};
