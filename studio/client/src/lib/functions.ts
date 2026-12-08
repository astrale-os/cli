/**
 * functions.ts — the standalone Functions of a domain, as the studio reads them.
 *
 * A Function is a callable the schema declares on its own: it has an input, an output
 * and a Policy like a Method, but no receiver. That makes it the one schema member with
 * nothing to hang off — so this module answers the two questions every surface asks of
 * it: which Classes it works on (the Definitions its Node-path fields accept), and which
 * Action or Workflow implements it. Pure derivation over the bundle; no I/O.
 */
import type { HandlerLink, IrFunction, StudioSchemaBundle } from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { callableOutputSchema, nodePathsIn } from '@shared/contracts/schema'
import { classRefKey } from '@shared/schema/identity'

import { handlerLinkFor } from './callable'

interface FunctionModel {
  name: string
  fn: IrFunction
  /**
   * The Definitions its input or output accepts that THIS domain declares, deduplicated, in
   * declaration order.
   */
  boundClasses: string[]
  /** The Action or Workflow the source overlay resolved for it. */
  link?: HandlerLink
}

/** Every Definition a callable names, in its input, then in its output. */
function acceptedRefs(fn: IrFunction): IrClassRef[] {
  const refs = [...nodePathsIn(fn.input), ...nodePathsIn(callableOutputSchema(fn))]
  return [...new Map(refs.map((ref) => [classRefKey(ref), ref])).values()]
}

export function buildFunctionsModel(bundle?: StudioSchemaBundle): FunctionModel[] {
  const ir = bundle?.ir
  if (!ir || !bundle) return []

  return Object.entries(ir.functions).map(([name, fn]) => {
    const boundClasses = [
      ...new Set(
        acceptedRefs(fn)
          .filter((ref) => ref.origin === ir.domain && ir.classes[ref.name])
          .map((r) => r.name),
      ),
    ]
    const link = handlerLinkFor(bundle.overlay.handlerLinks, ir.domain, name, 'function')
    return { name, fn, boundClasses, ...(link ? { link } : {}) }
  })
}
