import type { Express } from 'express';
import request from 'supertest';
import type { PermissionKey } from '../../src/config/permissions.js';
import { permissionGuardedBy } from '../../src/middleware/org-access.js';
import { buildOpenApiDocument } from '../../src/openapi/openapi.js';
import { webOrigin } from '../fixtures/app.js';

export const ORG_PATH_PREFIX = '/api/orgs/{orgId}';

export const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface OrgOperation {
  key: string;
  method: HttpMethod;
  path: string;
}

export interface RegisteredOrgRoute extends OrgOperation {
  permissions: PermissionKey[];
}

export interface CallSpec {
  params: Record<string, string>;
  body?: object;
}

type Layer = Express['router']['stack'][number];

export const operationKey = (method: string, path: string): string =>
  `${method.toUpperCase()} ${path}`;

const isOrgPath = (path: string): boolean =>
  path === ORG_PATH_PREFIX || path.startsWith(`${ORG_PATH_PREFIX}/`);

const isHttpMethod = (value: string): value is HttpMethod =>
  HTTP_METHODS.some((method) => method === value);

const toTemplatePath = (expressPath: string): string =>
  expressPath.replace(/:([A-Za-z]+)/g, '{$1}');

export const listOrgOperations = (): OrgOperation[] => {
  const operations: OrgOperation[] = [];
  for (const [path, item] of Object.entries(buildOpenApiDocument().paths ?? {})) {
    if (!isOrgPath(path)) continue;
    for (const method of Object.keys(item)) {
      if (!isHttpMethod(method)) continue;
      operations.push({ key: operationKey(method, path), method, path });
    }
  }
  return operations;
};

const nestedStack = (layer: Layer): Layer[] | undefined => {
  const handle: object = layer.handle;
  if ('stack' in handle && Array.isArray(handle.stack)) {
    return handle.stack as Layer[];
  }
  return undefined;
};

const collectRouteLayers = (stack: Layer[]): Layer[] =>
  stack.flatMap((layer) => {
    if (layer.route) return [layer];
    const nested = nestedStack(layer);
    return nested ? collectRouteLayers(nested) : [];
  });

export const listRegisteredOrgRoutes = (app: Express): RegisteredOrgRoute[] => {
  const routes: RegisteredOrgRoute[] = [];
  for (const layer of collectRouteLayers(app.router.stack)) {
    const route = layer.route;
    if (!route) continue;
    const path = toTemplatePath(route.path);
    if (!isOrgPath(path)) continue;
    for (const handlerLayer of route.stack) {
      if (!isHttpMethod(handlerLayer.method)) continue;
      const method = handlerLayer.method;
      const key = operationKey(method, path);
      const permission = permissionGuardedBy(handlerLayer.handle);
      const existing = routes.find((candidate) => candidate.key === key);
      if (existing) {
        if (permission) existing.permissions.push(permission);
        continue;
      }
      routes.push({ key, method, path, permissions: permission ? [permission] : [] });
    }
  }
  return routes;
};

export const keysMissingFrom = (
  operations: readonly OrgOperation[],
  caseKeys: readonly string[],
): string[] => operations.map(({ key }) => key).filter((key) => !caseKeys.includes(key));

export const keysWithoutOperation = (
  operations: readonly OrgOperation[],
  caseKeys: readonly string[],
): string[] => caseKeys.filter((key) => !operations.some((operation) => operation.key === key));

export const urlFor = (path: string, orgId: string, params: Record<string, string>): string =>
  path.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = name === 'orgId' ? orgId : params[name];
    if (value === undefined) {
      throw new Error(`no value for the path parameter ${name} of ${path}`);
    }
    return value;
  });

export const callOperation = (
  app: Express,
  cookie: string,
  operation: OrgOperation,
  orgId: string,
  spec: CallSpec,
) => {
  const call = request(app)[operation.method](urlFor(operation.path, orgId, spec.params));
  call.set('Origin', webOrigin).set('Cookie', cookie);
  return spec.body ? call.send(spec.body) : call;
};
