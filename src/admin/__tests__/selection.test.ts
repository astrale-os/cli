import { expect, test } from 'bun:test'

import { resolveOrganizationPlace } from '../selection'
import { adminSession } from './fixture'

const MINE = '/:admin.astrale.ai:class.Organization:mine'

type Places = readonly { id: string; kind: 'fleet' | 'host'; name?: string; devTools: boolean }[]

const fleet = { id: '@shared', kind: 'fleet', devTools: true } as const
const host = { id: '@eu-1', kind: 'host', name: 'eu-1', devTools: false } as const

const organization = (id: string, places: Places = [fleet], refusal?: string) => ({
  id: `@${id}`,
  slug: id,
  name: id.toUpperCase(),
  access: 'admin',
  creation: { ...(refusal === undefined ? {} : { refusal }), standard: false, names: [], places },
})

function admin(
  organizations: readonly ReturnType<typeof organization>[],
  instances: readonly { id: string; organization?: string }[] = [],
) {
  return adminSession((target) => {
    if (target !== MINE) throw new Error(`Unexpected call: ${target}`)
    return { person: '@me', organizations, instances }
  })
}

test('takes the only Organization and the only place its subscription opens', async () => {
  const { session, call } = admin([organization('acme')])
  await expect(resolveOrganizationPlace(session, {})).resolves.toEqual({
    organization: '@acme',
    on: '@shared',
  })
  expect(call).toHaveBeenCalledTimes(1)
})

test('leaves out an Organization the caller may not create in, whatever Admin bases it on', async () => {
  const { session } = admin([
    organization('member', [], 'not-administrator'),
    organization('acme', [host]),
  ])
  await expect(resolveOrganizationPlace(session, {})).resolves.toEqual({
    organization: '@acme',
    on: '@eu-1',
  })
})

test('lets Admin refuse what its plan or subscription refuses', async () => {
  for (const [places, refusal, on] of [
    [[], 'no-subscription', undefined],
    [[fleet], 'quota-reached', '@shared'],
  ] as const) {
    const { session } = admin([organization('acme', places, refusal)])
    await expect(resolveOrganizationPlace(session, {})).resolves.toEqual({
      organization: '@acme',
      ...(on === undefined ? {} : { on }),
    })
  }
})

test('never chooses between Organizations or places, and names the choices', async () => {
  const several = admin([organization('acme'), organization('globex')])
  await expect(resolveOrganizationPlace(several.session, {})).rejects.toMatchObject({
    code: 'INSTANCE_ORGANIZATION_REQUIRED',
    hint: 'Run `astrale instance create` with --organization, one of: ACME (@acme), GLOBEX (@globex).',
  })
  const places = admin([organization('acme', [fleet, host])])
  await expect(resolveOrganizationPlace(places.session, {})).rejects.toMatchObject({
    code: 'INSTANCE_PLACE_REQUIRED',
    hint: "Run `astrale instance create` with --organization '@acme' and --on, one of: fleet (@shared), eu-1 (@eu-1).",
  })
  for (const none of [[], [organization('member', [], 'not-administrator')]])
    await expect(resolveOrganizationPlace(admin(none).session, {})).rejects.toMatchObject({
      code: 'INSTANCE_ORGANIZATION_REQUIRED',
      message: 'You may create an Instance in no Organization.',
    })
})

test('a named Organization reaches Admin even when the caller sees nothing of it', async () => {
  const { session } = admin([organization('acme')])
  await expect(resolveOrganizationPlace(session, { organization: '@other' })).resolves.toEqual({
    organization: '@other',
  })
})

test('a named Organization and place are kept as they are, with no read', async () => {
  const { session, call } = admin([])
  await expect(
    resolveOrganizationPlace(session, { organization: '@acme', on: '@eu-1' }),
  ).resolves.toEqual({ organization: '@acme', on: '@eu-1' })
  expect(call).not.toHaveBeenCalled()
})

test('resumes in the Organization of the existing Instance, among several', async () => {
  const { session } = admin(
    [organization('acme'), organization('globex', [host])],
    [{ id: '@instance', organization: '@globex' }],
  )
  await expect(resolveOrganizationPlace(session, {}, '@instance')).resolves.toEqual({
    organization: '@globex',
    on: '@eu-1',
  })
})
