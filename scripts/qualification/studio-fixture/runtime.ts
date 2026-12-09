import { defineRuntime } from '@astrale-os/sdk/runtime'

import type { Schema } from './schema/index.js'

export const runtime = defineRuntime<Schema>()({
  integrations: {},
  initialize: () => ({ providers: {} }),
  functions: [],
})
