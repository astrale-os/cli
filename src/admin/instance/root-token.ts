import type { ClientSession } from '@astrale-os/sdk/client/session'

import { call } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'

import type { InstanceRootToken } from './model'

import { AstraleError } from '../../errors'

/**
 * Apart from `client`, and without the Admin contract: every `--root` command runs this, and the
 * contract evaluates the whole Kernel Schema, for longer than Admin takes to answer.
 */
const METHOD = 'admin.astrale.ai:class.Instance.method.retrieveRootToken'

/** A short-lived root token of one exact Instance (`@<id>`), issued only to its owner. */
export async function retrieveRootToken(
  session: Pick<ClientSession, 'call'>,
  instance: string,
): Promise<InstanceRootToken> {
  if (!isInstanceId(instance)) throw new TypeError('Admin Instance id is invalid.')
  return acceptInstanceRootToken(await session.call(call(Path.parse(`${instance}::${METHOD}`), {})))
}

/** Whether `input` is an Instance's direct Node Path, `@<id>`. */
function isInstanceId(input: string): boolean {
  try {
    const { anchor, steps } = Path.parse(input).ast
    return anchor.kind === 'id' && steps.length === 0
  } catch {
    return false
  }
}

/** Admit Admin's root token answer; a token past its expiry is refused here, not at the Kernel. */
export function acceptInstanceRootToken(input: unknown): InstanceRootToken {
  if (typeof input !== 'object' || input === null) {
    throw new TypeError('Admin root token is invalid.')
  }
  const { token, issuer, expiresAt } = input as Readonly<Record<string, unknown>>
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) {
    throw new TypeError('Admin root token expiration is invalid.')
  }
  if (expiresAt <= Date.now() / 1_000) {
    throw new AstraleError(
      'ROOT_TOKEN_INVALID',
      "Admin answered with a root token that is already expired by this machine's clock.",
      "This request was not sent to the instance. Check this machine's clock, then retry.",
    )
  }
  if (typeof issuer !== 'string' || !/^https?:$/u.test(URL.parse(issuer)?.protocol ?? '')) {
    throw new TypeError('Admin root token issuer is invalid.')
  }
  if (typeof token !== 'string' || token === '') {
    throw new TypeError('Admin root token is invalid.')
  }
  return Object.freeze({ token, issuer, expiresAt })
}
