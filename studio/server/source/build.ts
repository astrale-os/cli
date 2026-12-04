/**
 * Build: a Domain as the Project's code declares it, read by Studio's introspection. The Kernel is
 * the one a Project Domain's installed SDK ships.
 */
import type { DomainSource } from './types'

import { BUILD_SOURCE } from '../../shared/contracts/source'
import { KERNEL_ORIGIN } from '../../shared/contracts/workspace'
import { getAnatomy, getBundle } from '../introspect/cache'
import { getKernelBundle } from '../introspect/kernel'
import { schemaOnlyAnatomy } from './anatomy'

export const buildSource: DomainSource = {
  ref: BUILD_SOURCE,
  bundle: (target, read = {}) =>
    target.kind === 'kernel'
      ? getKernelBundle()
      : getBundle(target.handle.id, read.fresh === true, read.priority ?? 'reader'),
  anatomy: async (target, read = {}) =>
    target.kind === 'kernel'
      ? schemaOnlyAnatomy(KERNEL_ORIGIN)
      : getAnatomy(target.handle.id, read.fresh === true),
}
