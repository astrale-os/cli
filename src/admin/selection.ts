import type { ClientSession } from '@astrale-os/sdk/client/session'

import { Path } from '@astrale-os/sdk/graph/path'
import { z } from 'zod'

import { AstraleError } from '../errors'
import { AdminContract, callAdminStaticMethod } from './contract'

/** Where `Organization.createInstance` creates: its receiver, and the Fleet or Host it goes to. */
export interface OrganizationPlace {
  readonly organization: string
  /** Absent: Admin takes the place the Organization's subscription opens. */
  readonly on?: string
}

/** What this selection reads of `Organization.mine`; Admin may answer more. */
const workspaceSchema = z.object({
  organizations: z.array(
    z.object({
      id: z.string().min(2),
      name: z.string(),
      creation: z.object({
        refusal: z.string().optional(),
        places: z.array(
          z.object({
            id: z.string().min(2),
            kind: z.enum(['fleet', 'host']),
            name: z.string().optional(),
          }),
        ),
      }),
    }),
  ),
  instances: z.array(z.object({ id: z.string(), organization: z.string().optional() })),
})

/**
 * The Organization an Instance is created in, and where: what the caller names, else the
 * Organization of the Instance whose creation resumes, else the only one it may create in, at the
 * only place its subscription opens. Admin says who may create where (`Organization.mine`), and
 * `Organization.createInstance` still decides: a named Organization is never refused here.
 */
export async function resolveOrganizationPlace(
  session: Pick<ClientSession, 'call'>,
  asked: Partial<OrganizationPlace>,
  resumed?: string,
): Promise<OrganizationPlace> {
  const on = asked.on === undefined ? undefined : Path.parse(asked.on).raw
  const named = asked.organization === undefined ? undefined : Path.parse(asked.organization).raw
  if (named !== undefined && on !== undefined) return { organization: named, on }

  const workspace = workspaceSchema.parse(
    await callAdminStaticMethod(session, AdminContract.classes.Organization, 'mine', {}),
  )
  const organization =
    named ??
    workspace.instances.find(({ id }) => id === resumed)?.organization ??
    onlyOrganization(workspace.organizations)
  if (on !== undefined) return { organization, on }

  const places =
    workspace.organizations.find(({ id }) => id === organization)?.creation.places ?? []
  if (places.length > 1) {
    const choices = places.map(({ id, kind, name }) => `${name ?? kind} (${id})`)
    throw new AstraleError(
      'INSTANCE_PLACE_REQUIRED',
      'The subscription of this Organization opens several places. Choose one for this Instance.',
      `Run \`astrale instance create\` with --organization '${organization}' and --on, one of: ${choices.join(', ')}.`,
    )
  }
  const [place] = places
  return { organization, ...(place === undefined ? {} : { on: place.id }) }
}

function onlyOrganization(organizations: z.infer<typeof workspaceSchema>['organizations']): string {
  const candidates = organizations.filter(
    ({ creation }) => creation.refusal !== 'not-administrator',
  )
  const [only, ...others] = candidates
  if (only !== undefined && others.length === 0) return only.id
  if (only === undefined) {
    throw new AstraleError(
      'INSTANCE_ORGANIZATION_REQUIRED',
      'You may create an Instance in no Organization.',
      'Create your Organization on https://console.astrale.ai, or ask an administrator of yours.',
    )
  }
  throw new AstraleError(
    'INSTANCE_ORGANIZATION_REQUIRED',
    'Name the Organization this Instance is for: you may create in more than one.',
    `Run \`astrale instance create\` with --organization, one of: ${candidates.map(({ id, name }) => `${name} (${id})`).join(', ')}.`,
  )
}
