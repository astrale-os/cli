import type { FlowPlace, FlowStepNode } from '@shared/contracts/schema'

import { kernelWords } from '../studio/inspector/calls'
import { contractName, type IntegrationCall } from '../studio/schema/integrations'

export function words(name: string) {
  return contractName(name.toUpperCase() === name ? name.toLowerCase() : name)
}

export function callableWords(target: string): { name: string; domain?: string } {
  const colon = target.indexOf(':')
  if (colon < 0) return { name: target }
  return {
    domain: target.slice(0, colon).split('.')[0]!,
    name: target
      .slice(colon + 1)
      .replace(/^class\.|^function\./, '')
      .replace('.method.', '.'),
  }
}

/** A Kernel operation as a step: what the Inspector says it does, as an order. */
function kernelStep(operation: string) {
  const said = kernelWords(operation)
  if (said === operation) return words(operation)
  const [verb = '', ...rest] = said.split(' ')
  return [verb.charAt(0).toUpperCase() + verb.slice(1).replace(/s$/, ''), ...rest].join(' ')
}

export function stepName(node: FlowStepNode, reaches: readonly IntegrationCall[]) {
  const id = node.target
  switch (node.op) {
    case 'mutation':
    case 'query': {
      if (!id) return node.op === 'mutation' ? 'Unknown write' : 'Unknown read'
      const parts = id.split('.')
      const last = parts.pop()!
      const scope = parts.pop()
      const subject = words(scope ?? '').toLowerCase()
      const name = words(last)
      if (node.op === 'query')
        return 'Read ' + (last === 'read' ? subject || 'data' : name.toLowerCase())
      return !scope || last.includes('-') || /[A-Z]/.test(last) ? name : name + ' ' + subject
    }
    case 'integration': {
      const call = reaches.find((r) => r.key + '.' + r.operation === id)
      if (call)
        return (
          call.contract +
          ': ' +
          words(call.operation).toLowerCase() +
          (call.provider.known ? ' · ' + call.provider.name : '')
        )
      if (!id) return 'Unknown integration call'
      const parts = id.split('.')
      const operation = parts.pop()!
      return words(parts.join('.')) + ': ' + words(operation).toLowerCase()
    }
    case 'kernel':
      return id ? kernelStep(id) : 'Unknown Kernel operation'
    case 'invoke':
      return id === 'kernel.astrale.ai:class.Identity.can'
        ? kernelStep('auth.can')
        : id
          ? 'Call ' + callableWords(id).name
          : 'Unknown function'
    case 'run':
      return node.step ? words(node.step) : 'Run step'
    case 'background':
      return 'In the background'
    case 'signal':
      return 'Wait for signal'
    case 'schedule':
      return 'Schedule a function'
    case 'sleep':
      return 'Wait'
    case 'fetch':
      return 'Call the web'
  }
}

export function placeTitle(place: FlowPlace) {
  return [place.file + ':' + place.line, (place.code ?? place.text)?.split('\n')[0]]
    .filter(Boolean)
    .join('\n')
}
