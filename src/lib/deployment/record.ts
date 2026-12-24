import {
  acceptDeploymentRecord,
  isDeploymentLabel,
  type DeploymentRecordV1,
} from '@astrale-os/sdk/deployment/address'

import { cancel, hasMediaType, readBounded } from './document'

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** The reserved path a deployment's dispatcher answers with its record (CT38). */
const DEPLOYMENT_RECORD_PATH = '/.well-known/astrale/deployment.json'
export const DEPLOYMENT_RECORD_MEDIA_TYPE = 'application/vnd.astrale.deployment-record+json;v=1'

/** A record is a few hundred bytes; anything above this is not one. */
const MAXIMUM_RECORD_BYTES = 16 * 1_024
/** One record read; a deployment that does not answer in time is listed without its record. */
const DEPLOYMENT_RECORD_TIMEOUT_MS = 5_000
/** Deployment records one listing reads at once; each is one GET to the deployment's dispatcher. */
export const DEPLOYMENT_RECORD_READS = 6

/** The deployment a record is read for, as an installation or a Publication pins it. */
export interface PinnedDeployment {
  readonly origin: string
  readonly url: string
  readonly pin: { readonly release: string; readonly build: string }
}

/**
 * Read the public record of one pinned deployment (CT38), or `undefined` when there is none to
 * trust. The dispatcher of the deployment's routing domain answers
 * `/.well-known/astrale/deployment.json` itself, from what Services stored when the deployment
 * activated; the record is admitted exactly (`acceptDeploymentRecord`) and must describe this very
 * deployment: its provider script is the URL's deployment label, and its origin, release digest
 * and build digest are the pinned ones. Anything else (no answer, another status, another media
 * type, a redirect, an oversize or invalid body, a record of another deployment) is no record, so a
 * listing never fails over a name and never shows a name the pin does not back.
 */
export async function readDeploymentRecord(
  pinned: PinnedDeployment,
  fetchImpl: FetchLike = globalThis.fetch,
  timeoutMs: number = DEPLOYMENT_RECORD_TIMEOUT_MS,
): Promise<DeploymentRecordV1 | undefined> {
  let deployment: URL
  try {
    deployment = new URL(pinned.url)
  } catch {
    return undefined
  }
  const label = deploymentLabelOf(deployment)
  if (label === undefined) return undefined
  let response: Response
  try {
    response = await fetchImpl(new URL(DEPLOYMENT_RECORD_PATH, deployment.origin), {
      redirect: 'error',
      headers: { accept: DEPLOYMENT_RECORD_MEDIA_TYPE },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    return undefined
  }
  if (response.status !== 200 || !hasMediaType(response, DEPLOYMENT_RECORD_MEDIA_TYPE)) {
    await cancel(response.body)
    return undefined
  }
  let record: DeploymentRecordV1
  try {
    const bytes = await readBounded(response, deployment, MAXIMUM_RECORD_BYTES)
    record = acceptDeploymentRecord(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown,
    )
  } catch {
    return undefined
  }
  const bound =
    record.providerScript === label &&
    record.origin === pinned.origin &&
    record.releaseDigest === pinned.pin.release &&
    record.buildDigest === pinned.pin.build
  return bound ? record : undefined
}

/**
 * The deployment label a URL's host starts with, when it is one: `<line>-<content>` (CT16), or the
 * `<name>-<id>` of a deployment addressed by version (`drive-gy7j5fnjj3w76j2`). A record exists
 * only for a deployment under a routing domain, never for a legacy Worker name.
 */
export function deploymentLabelOf(url: URL): string | undefined {
  const label = url.hostname.split('.')[0]
  if (label === undefined || url.hostname === label) return undefined
  return isDeploymentLabel(label) ? label : undefined
}
