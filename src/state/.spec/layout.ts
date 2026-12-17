import { defineLayout } from '@astrale-os/spec/authoring'

export default defineLayout({
  entries: [
    '__tests__/',
    'exchange-credentials.ts',
    'files.ts',
    'identities.ts',
    'installations.ts',
    'index.ts',
    'paths.ts',
    'saved-requests.ts',
    'session-routes.ts',
    'tsconfig.json',
  ],
  exact: true,
})
