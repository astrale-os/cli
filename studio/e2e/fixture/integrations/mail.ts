import { defineIntegration } from '@astrale-os/sdk/integration'

/** The mail every reconciled Invoice is announced by. */
export const Mail = defineIntegration({
  id: 'studio-demo.mail',
  operations: {
    send: defineIntegration.operation<{ invoice: string }, void>({
      replay: { kind: 'keyed', source: 'execution' },
    }),
  },
})
