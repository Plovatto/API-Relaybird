const MODULE_FILE = '^src/modules/.*';
const SERVICE_FILE = '[.]service[.]ts$';
const CONTROLLER_FILE = '[.]controller[.]ts$';
const ROUTES_FILE = '[.]routes[.]ts$';
const REPOSITORY_FILE = '[.]repository[.]ts$';
const MODEL_FILE = '[.]model[.]ts$';

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'no-orphans',
      severity: 'error',
      from: {
        orphan: true,
        pathNot: [
          '[.]test[.]ts$',
          '^src/server[.]ts$',
          '^src/modules/documents/extraction/extraction[.]worker[.]ts$',
          '^scripts/[^/]+[.]ts$',
          '^test/fixtures/workers/[^/]+[.]mjs$',
        ],
      },
      to: {},
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-non-package-json',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'not-to-test',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^(test|test-pg)/' },
    },
    {
      name: 'not-to-dev-dep',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/modules/assistant/evaluation/' },
      to: {
        dependencyTypes: ['npm-dev'],
        dependencyTypesNot: ['type-only'],
        pathNot: ['node_modules/@types/'],
      },
    },
    {
      name: 'foundation-not-to-features',
      severity: 'error',
      from: { path: '^src/(lib|config|database)/' },
      to: {
        path: '^src/(modules|middleware|sockets|jobs|llm|storage|openapi)/|^src/(app|server)[.]ts$',
      },
    },
    {
      name: 'modules-not-to-entry',
      severity: 'error',
      from: { path: '^src/modules/' },
      to: { path: '^src/(app|server)[.]ts$' },
    },
    {
      name: 'repository-not-to-upper-layers',
      severity: 'error',
      from: { path: MODULE_FILE.concat(REPOSITORY_FILE) },
      to: { path: [SERVICE_FILE, CONTROLLER_FILE, ROUTES_FILE] },
    },
    {
      name: 'model-not-to-upper-layers',
      severity: 'error',
      from: { path: MODULE_FILE.concat(MODEL_FILE) },
      to: { path: [SERVICE_FILE, REPOSITORY_FILE, CONTROLLER_FILE, ROUTES_FILE] },
    },
    {
      name: 'service-not-to-http-layer',
      severity: 'error',
      from: { path: MODULE_FILE.concat(SERVICE_FILE) },
      to: { path: [CONTROLLER_FILE, ROUTES_FILE] },
    },
    {
      name: 'controller-not-to-repository',
      severity: 'error',
      from: { path: MODULE_FILE.concat(CONTROLLER_FILE) },
      to: { path: REPOSITORY_FILE },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules'] },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    detectProcessBuiltinModuleCalls: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.mjs'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    skipAnalysisNotInRules: true,
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
