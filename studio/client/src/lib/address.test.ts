import { studioLinkPath } from '@shared/contracts/address'
import { publishedDomainId } from '@shared/contracts/versions'
import { describe, expect, test } from 'bun:test'

import { DATA_TABS } from '@/studio/data/tabs'
import { LENS_KEYS } from '@/studio/lenses/keys'

import {
  type Address,
  addressOf,
  domainNamed,
  formatAddress,
  isNewPlace,
  parseAddress,
} from './address'

const ISSUES = 'issues'
const PUBLICATION = publishedDomainId('issues.astrale.ai', '0.9.0')
const PRE_RELEASE = publishedDomainId('shell.astrale.ai', '0.7.0-beta.27')

const roundTrip = (address: Address) => {
  const url = new URL(formatAddress(address), 'http://studio.test')
  return parseAddress(url.pathname, url.search)
}

/** Schema selections: one plain, and each character an address must escape (`#`, `/`, `:`). */
const SCHEMA_SELECTIONS = [
  undefined,
  'class.Issue',
  'class.Issue.method.close#call',
  'module.schema/issues',
  'class.kernel.astrale.ai:class.Identity',
]

describe('an address reads back as the place it was written from', () => {
  test('the Project level, with each kind of map selection', () => {
    for (const map of [
      undefined,
      'domain:issues',
      'origin:shell.astrale.ai',
      'dependency:issues:kernel',
    ]) {
      const address: Address = { level: 'project', ...(map ? { map } : {}) }
      expect(roundTrip(address)).toEqual({ address })
    }
  })

  test('the Schema level of a workspace Domain and of a Publication, in each lens, with each selection', () => {
    for (const domainId of [ISSUES, PUBLICATION, PRE_RELEASE])
      for (const lens of [undefined, ...LENS_KEYS])
        for (const select of SCHEMA_SELECTIONS) {
          const address: Address = {
            level: 'domain',
            domainId,
            ...(lens ? { lens } : {}),
            ...(select ? { select } : {}),
          }
          expect([domainId, lens, select, roundTrip(address)]).toEqual([
            domainId,
            lens,
            select,
            { address },
          ])
        }
  })

  test('the Data level, in each of its tabs', () => {
    for (const tab of [undefined, ...DATA_TABS]) {
      const address: Address = { level: 'data', domainId: ISSUES, ...(tab ? { tab } : {}) }
      expect([tab, roundTrip(address)]).toEqual([tab, { address }])
    }
  })
})

describe('an address that names no place says what it named', () => {
  test('bare `/` names no place: the Project state decides', () => {
    expect(parseAddress('/', '')).toEqual({})
  })

  test('a path the Studio does not have', () => {
    for (const path of [
      '/nowhere',
      '/domain',
      '/domain/issues/elsewhere',
      '/domain/issues/data/more',
      '/workspace/issues',
    ])
      expect(parseAddress(path, '')).toEqual({ unknown: `the path ${path}` })
    expect(parseAddress('/domain/%E0%A4%A', '')).toEqual({ unknown: 'the path /domain/%E0%A4%A' })
  })

  test('a Publication that is not one: a line, a tag, an origin that is no origin', () => {
    expect(parseAddress('/publication/issues.astrale.ai/latest', '')).toEqual({
      unknown: 'the Publication issues.astrale.ai latest',
    })
    expect(parseAddress('/publication/--json/1.0.0', '')).toEqual({
      unknown: 'the Publication --json 1.0.0',
    })
    expect(parseAddress('/publication/issues.astrale.ai', '')).toEqual({
      unknown: 'the path /publication/issues.astrale.ai',
    })
  })

  test('a lens the Studio does not have reads the place without it, and is named', () => {
    expect(parseAddress('/domain/issues', '?lens=timeline&select=class.Issue')).toEqual({
      address: { level: 'domain', domainId: ISSUES, select: 'class.Issue' },
      unknown: 'the lens “timeline”',
    })
  })

  test('a tab the Data level does not have reads the level without it, and is named', () => {
    expect(parseAddress('/domain/issues/data', '?tab=scenarios')).toEqual({
      address: { level: 'data', domainId: ISSUES },
      unknown: 'the tab “scenarios”',
    })
  })
})

describe('the address of what is shown', () => {
  const shown = {
    level: 'domain' as const,
    domainId: ISSUES,
    lens: 'structure' as const,
    dataTab: 'query' as const,
  }

  test('a Schema selection is written for the Domain it belongs to, and no other', () => {
    expect(addressOf({ ...shown, selected: 'class.Issue', selectionDomainId: ISSUES })).toEqual({
      level: 'domain',
      domainId: ISSUES,
      lens: 'structure',
      select: 'class.Issue',
    })
    expect(addressOf({ ...shown, selected: 'class.Host', selectionDomainId: 'admin' })).toEqual({
      level: 'domain',
      domainId: ISSUES,
      lens: 'structure',
    })
  })

  test('a Domain level with no Domain to read has no address; the Project always has one', () => {
    expect(addressOf({ ...shown, domainId: undefined })).toBeUndefined()
    expect(
      addressOf({ ...shown, level: 'project', domainId: undefined, map: 'domain:issues' }),
    ).toEqual({
      level: 'project',
      map: 'domain:issues',
    })
  })

  test('the Data level writes its tab; the Schema level its lens', () => {
    expect(addressOf({ ...shown, level: 'data', dataTab: 'access' })).toEqual({
      level: 'data',
      domainId: ISSUES,
      tab: 'access',
    })
  })
})

describe('Back and Forward walk places, not selections', () => {
  const schema = (input: Partial<Extract<Address, { level: 'domain' }>> = {}): Address => ({
    level: 'domain',
    domainId: ISSUES,
    lens: 'structure',
    ...input,
  })
  const data = (input: Partial<Extract<Address, { level: 'data' }>> = {}): Address => ({
    level: 'data',
    domainId: ISSUES,
    tab: 'query',
    ...input,
  })

  // a lens, a tab, the Data level and the Project are each a place Back returns to in
  // address.spec; a Schema selection and a map selection are not
  test.each<[string, Address, Address, boolean]>([
    ['the Project, then a Domain', { level: 'project' }, schema(), true],
    ['a Domain, then a Publication', schema(), schema({ domainId: PUBLICATION }), true],
    ['a tab, then another', data(), data({ tab: 'access' }), true],
    ['a Schema selection', schema(), schema({ select: 'class.Issue' }), false],
    // a place said more fully is the same place; said less fully, a new one the reader asked for
    ['the lens written', schema({ lens: undefined }), schema(), false],
    ['the tab written', data({ tab: undefined }), data(), false],
    ['the lens unsaid', schema(), schema({ lens: undefined }), true],
  ])('%s: a new place, %p', (_, last, next, isNew) => {
    expect(isNewPlace(last, next)).toBe(isNew)
  })
})

describe('a link from outside the Studio', () => {
  const read = (place: string) => {
    const link = studioLinkPath(place)
    if (!('path' in link)) throw new Error(link.error)
    const url = new URL(link.path, 'http://studio.test')
    return parseAddress(url.pathname, url.search)
  }

  test('reads as the place it names', () => {
    expect(read('project')).toEqual({ address: { level: 'project' } })
    expect(read('crm.example.com')).toEqual({
      address: { level: 'domain', domainId: 'crm.example.com' },
    })
    expect(read('crm/views')).toEqual({
      address: { level: 'domain', domainId: 'crm', lens: 'views' },
    })
    expect(read('crm/class/Customer')).toEqual({
      address: { level: 'domain', domainId: 'crm', lens: 'structure', select: 'class.Customer' },
    })
    expect(read('crm/action/Customer.archive')).toEqual({
      address: {
        level: 'domain',
        domainId: 'crm',
        lens: 'behavior',
        select: 'function.Customer.archive',
      },
    })
    expect(read('crm/policy/isOwner')).toEqual({
      address: { level: 'domain', domainId: 'crm', lens: 'rules', select: 'policy.isOwner' },
    })
    expect(read('crm/rules/class/Customer')).toEqual({
      address: { level: 'domain', domainId: 'crm', lens: 'rules', select: 'class.Customer' },
    })
    expect(read('crm/view/dashboard')).toEqual({
      address: { level: 'domain', domainId: 'crm', lens: 'views', select: 'view.dashboard' },
    })
  })

  test('names a Domain by its id, its origin or its folder, when one Domain answers to it', () => {
    const domains = [
      { id: 'crm-0a1b2c3d', origin: 'crm.example.com', path: '/work/project/domains/crm' },
      { id: 'billing-1a2b3c4d', origin: 'billing.example.com', path: '/work/project/billing' },
      { id: 'billing-2a3b4c5d', origin: 'invoices.example.com', path: '/work/other/billing/' },
      { id: 'win-3a4b5c6d', origin: 'win.example.com', path: 'C:\\work\\win' },
    ]
    expect(domainNamed(domains, 'crm-0a1b2c3d')).toBe('crm-0a1b2c3d')
    expect(domainNamed(domains, 'crm.example.com')).toBe('crm-0a1b2c3d')
    expect(domainNamed(domains, 'crm')).toBe('crm-0a1b2c3d')
    expect(domainNamed(domains, 'win')).toBe('win-3a4b5c6d')
    expect(domainNamed(domains, PUBLICATION)).toBe(PUBLICATION)
    // two folders of one name name neither; their origins name each
    expect(domainNamed(domains, 'billing')).toBeUndefined()
    expect(domainNamed(domains, 'invoices.example.com')).toBe('billing-2a3b4c5d')
    expect(domainNamed(domains, 'shop')).toBeUndefined()
  })
})
