import type { HandlerLink, IrCallable, IrFunction, IrMethod } from '@shared/contracts/schema'

interface AuthVerdict {
  label: string
  blurb: string
}

/** The canonical callable authentication surface shared by Methods and Functions. */
type AuthCallable = Pick<IrMethod, 'auth' | 'policy'> | Pick<IrFunction, 'auth' | 'policy'>

/** Select the exact runtime implementation overlay for one callable coordinate. */
export function handlerLinkFor(
  links: readonly HandlerLink[],
  owner: string,
  method: string,
  ownerKind: HandlerLink['ownerKind'],
): HandlerLink | undefined {
  return links.find(
    (link) => link.owner === owner && link.method === method && link.ownerKind === ownerKind,
  )
}

/** What implements a callable: an Action runs within its call, a Workflow step by step after it. */
export type FunctionKind = HandlerLink['kind']

export const FUNCTION_KIND_WORDS: Record<FunctionKind, string> = {
  action: 'Action',
  workflow: 'Workflow',
}

/**
 * A callable's kind: a Workflow where its contract is durable, which no Action implements; else
 * what its handler is defined as. Undefined where nothing tells: no handler is read for it (it is
 * abstract, another Domain's, or a Publication's), and its contract fits either.
 */
export function functionKindOf(
  declared: Pick<IrCallable, 'durable'> | undefined,
  link: Pick<HandlerLink, 'kind'> | undefined,
): FunctionKind | undefined {
  return declared?.durable ? 'workflow' : link?.kind
}

/** Derive the display verdict only from the canonical callable contract. */
export function methodAuth(method?: AuthCallable): AuthVerdict | null {
  const auth = method?.auth
  if (!auth) return null
  if (auth === 'anonymous') {
    return {
      label: 'Anonymous',
      blurb: 'The callable contract permits anonymous callers.',
    }
  }
  if (auth === 'authenticated') {
    return {
      label: 'Authenticated',
      blurb: 'The callable contract requires an authenticated principal.',
    }
  }
  return {
    label: 'Authorized',
    blurb: 'The callable contract requires authorization.',
  }
}
