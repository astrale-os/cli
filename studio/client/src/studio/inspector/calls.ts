/**
 * What a function calls, as one list, and the plain names the Inspector reads a call or a
 * definition by. Pure: from a function's behavior facts alone.
 */
import type { CallableLink, FunctionBehavior, OperationReach } from './behavior'

/** What a Kernel operation does, in a few words; any other is named by its code. */
const KERNEL: Readonly<Record<string, string>> = {
  'content.download': 'downloads a file',
  'content.upload': 'uploads a file',
  'auth.can': 'checks a permission',
  get: 'reads a node',
  query: 'reads the graph',
  invoke: 'runs a Kernel method',
  call: 'runs a function',
}

/** What a Kernel operation does, in a few words; any other is named by its code. */
export const kernelWords = (operation: string): string => KERNEL[operation] ?? operation

/** A Query's or a Mutation's id, read: its Domain's segment dropped, `·` between the others. */
export function definitionName(id: string, domain?: string): string {
  const parts = id.split('.')
  if (parts.length > 1 && domain !== undefined && parts[0] === domain) parts.shift()
  return parts.join(' · ')
}

/** One call a function makes: an Integration's operation, another function, or the Kernel. */
export type CallRow =
  | { readonly kind: 'integration'; readonly key: string; readonly call: OperationReach }
  | { readonly kind: 'function'; readonly key: string; readonly call: CallableLink }
  | {
      readonly kind: 'kernel'
      readonly key: string
      /** what it does, in words */
      readonly words: string
    }

/**
 * Every call a function makes, in one list: the Integrations' operations, each once, then the
 * other functions, then the Kernel's operations.
 */
export function callRowsOf(
  behavior: Pick<FunctionBehavior, 'reaches' | 'calls' | 'kernelCalls'>,
): CallRow[] {
  const seen = new Set<string>()
  const integrations: CallRow[] = behavior.reaches.flatMap((reach) => {
    const key = `${reach.key}.${reach.operation}`
    if (seen.has(key)) return []
    seen.add(key)
    return [{ kind: 'integration' as const, key, call: reach }]
  })
  const functions: CallRow[] = behavior.calls.map((call) => ({
    kind: 'function',
    key: call.key,
    call,
  }))
  const kernel: CallRow[] = [...new Set(behavior.kernelCalls)].map((operation) => ({
    kind: 'kernel',
    key: operation,
    words: kernelWords(operation),
  }))
  return [...integrations, ...functions, ...kernel]
}
