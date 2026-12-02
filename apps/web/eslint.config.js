import tableslayerConfig from '@tableslayer/eslint-config';
import tsParser from '@typescript-eslint/parser';

// Type-aware promise rules for server code. A permission check that is not awaited
// (`if (!isUserInParty(...))`, or a bare `requirePartyRole(...)`) silently checks nothing.
const serverPromiseRules = {
  files: ['src/routes/**/+server.ts', 'src/routes/**/+*.server.ts', 'src/lib/server/**/*.ts', 'src/hooks.server.ts'],
  languageOptions: {
    parser: tsParser,
    parserOptions: {
      projectService: true,
      tsconfigRootDir: import.meta.dirname
    }
  },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error'
  }
};

export default [
  { ignores: ['partyserver/worker-configuration.d.ts', '**/.wrangler/**'] },
  ...tableslayerConfig,
  serverPromiseRules
];
