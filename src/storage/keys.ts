export const ORGANIZATION_KEY_ROOT = 'orgs/';

export const organizationPrefix = (organizationId: string): string =>
  `${ORGANIZATION_KEY_ROOT}${organizationId}/`;

export const documentKey = (organizationId: string, documentId: string): string =>
  `${organizationPrefix(organizationId)}documents/${documentId}`;

export const exportKey = (organizationId: string, exportId: string): string =>
  `${organizationPrefix(organizationId)}exports/${exportId}.csv`;
