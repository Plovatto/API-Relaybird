export const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
export const NOT_FOUND_ENDPOINT = `${NOT_FOUND_ORG} Also when the endpoint id does not belong to this organization.`;
export const FORBIDDEN =
  'FORBIDDEN: the role of the member lacks webhooks:write. DEMO_READ_ONLY: the organization is the read-only demo.';
export const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';
export const UNAUTHENTICATED = 'UNAUTHENTICATED: no valid session cookie.';
