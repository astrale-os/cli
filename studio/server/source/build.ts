/**
 * Build: a Domain as the Project's code declares it, read by Studio's introspection. The Kernel is
 * the one a Project Domain's installed SDK ships.
 */
import type { DomainSource } from './types'

import { BUILD_SOURCE } from '../../shared/contracts/source'
import { getAnatomy, getBundle } from '../introspect/cache'
import { getKernelBundle, kernelAnatomy } from '../introspect/kernel'

export const buildSource: DomainSource = {
  ref: BUILD_SOURCE,
  bundle: (target, read = {}) =>
    target.kind === 'kernel'
      ? getKernelBundle()
      : getBundle(target.handle.id, read.fresh === true, read.priority ?? 'reader'),
  anatomy: async (target, read = {}) =>
    target.kind === 'kernel' ? kernelAnatomy() : getAnatomy(target.handle.id, read.fresh === true),
}
