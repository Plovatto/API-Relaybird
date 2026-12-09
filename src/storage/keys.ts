export const ORGANIZATION_KEY_ROOT = 'orgs/';

export const organizationPrefix = (organizationId: string): string =>
  `${ORGANIZATION_KEY_ROOT}${organizationId}/`;

export const documentKey = (organizationId: string, documentId: string): string =>
  `${organizationPrefix(organizationId)}documents/${documentId}`;
