import { TransportError, type TransportContext } from '@astrale-os/sdk/client'
import { createSchema } from '@astrale-os/sdk/client/schema'
import { bundle, classIcon, defineSchema, method, nodeClass, schema } from '@astrale-os/sdk/schema'

export function transportFailure(
  message: string,
  phase: TransportError['phase'],
  context: TransportContext,
): TransportError {
  return context.kind === 'acquisition'
    ? TransportError.acquisition(message, { phase, resource: context.resource })
    : TransportError.invocation(message, {
        phase,
        delivery: context.delivery,
        ...(context.invocation === undefined ? {} : { invocation: context.invocation }),
      })
}

const OBJECT = { type: 'object', additionalProperties: true } as const

/** An installed Domain, whose Bundle a newer SDK built with a field this CLI does not know. */
export const NEWER_DOMAIN = (() => {
  const source = defineSchema('newer.astrale.ai', {
    name: 'Newer',
    classes: {
      Repository: nodeClass({
        icon: classIcon.neutral,
        policies: { read: true },
        methods: { autoSync: method({ auth: 'authenticated', input: OBJECT, output: OBJECT }) },
      }),
    },
  })
  const document = JSON.parse(bundle.serialize(bundle.create(source))) as {
    root: { classes: { Repository: { methods: { autoSync: Record<string, unknown> } } } }
  }
  document.root.classes.Repository.methods.autoSync.debounce = { ms: 500 }
  const domain = {
    origin: source.origin,
    revision: schema.revision(source),
    generation: `sha256:${'1'.repeat(64)}`,
    release: null,
    readiness: `sha256:${'2'.repeat(64)}`,
    capabilities: { requested: {}, materialized: {} },
    bindings: { callables: [], views: [] },
  }
  return Object.freeze({
    origin: source.origin,
    /** Where the decoder finds the field it does not know. */
    pointer: '/root/classes/Repository/methods/autoSync/debounce',
    /** The Kernel's `schema.inspect` answer, as it serves it. */
    inspect: JSON.stringify(domain),
    /** The Kernel's `schema.bundle` answer, as it serves it. */
    bundle: JSON.stringify({ domain, bundle: JSON.stringify(document) }),
  })
})()

/** The Schema introspection media type the Kernel answers with. */
export const INTROSPECTION = 'application/vnd.astrale.schema-introspection.v4+json'

/** What the SDK's Schema decoder throws for the Bundle of the newer Domain. */
export async function refusedBundle(): Promise<unknown> {
  const body = new TextEncoder().encode(NEWER_DOMAIN.bundle)
  const api = createSchema(
    async () => ({ kind: 'binary', value: { mediaType: INTROSPECTION, body } }) as never,
    { maximumReleaseBytes: 1 << 20, maximumBundleBytes: 1 << 22 },
  )
  return api.bundle(NEWER_DOMAIN.origin).then(
    () => {
      throw new Error('The Bundle of the newer Domain was accepted.')
    },
    (error: unknown) => error,
  )
}
