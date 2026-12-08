import { defineIntegration } from '@astrale-os/sdk/integration'

/** The archive every reconciled Invoice is kept in, for as long as the law asks. */
export const Archive = defineIntegration({
  id: 'studio-demo.archive',
  operations: {
    keep: defineIntegration.operation<{ invoice: string }, void>({
      replay: { kind: 'keyed', source: 'execution' },
    }),
  },
})
