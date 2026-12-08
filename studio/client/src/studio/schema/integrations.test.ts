import type { IntegrationLink, IntegrationProviderLink } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import {
  callWords,
  contractName,
  integrationCall,
  integrationWords,
  monogram,
  PROVIDER_UNKNOWN,
  providerOf,
  providerRank,
  retrySafetyOf,
} from './integrations'

describe('an Integration reads as its contract', () => {
  test('its key in words: apart, the first capitalised, an acronym in capitals', () => {
    expect(
      ['gitRepository', 'ai-gateway', 'ledger', 'object_store', 'HTTPClient', 's3Bucket'].map(
        contractName,
      ),
    ).toEqual([
      'Git repository',
      'AI gateway',
      'Ledger',
      'Object store',
      'HTTP client',
      'S3 bucket',
    ])
  })
})

const GITHUB = { id: 'github', name: 'GitHub', file: 'src/github.ts', line: 4 }
const GITLAB = { id: 'gitlab', name: 'GitLab', file: 'src/github.ts', line: 9 }

describe('what backs an Integration is what its runtime declares, never guessed', () => {
  const declared = (
    providers?: IntegrationProviderLink[],
    more: Partial<IntegrationLink> = {},
  ): IntegrationLink => ({
    key: 'gitRepository',
    ...(providers === undefined ? {} : { providers }),
    ...more,
  })

  test('one Provider by its name, its id said where it differs', () => {
    const github = providerOf(declared([GITHUB]))
    expect(github).toMatchObject({ known: true, name: 'GitHub', providers: [GITHUB] })
    expect(github.title).toContain('(github)')
    expect(providerOf(declared([{ ...GITHUB, name: 'github' }])).title).not.toContain('(')
  })

  test('several by their count, each named on hover; the one deployed first where it is told', () => {
    const picked = providerOf(declared([GITHUB, GITLAB]))
    expect(picked).toMatchObject({ known: true, name: '2 providers' })
    expect(picked.title).toBe('GitHub or GitLab: the runtime picks one when it deploys')
    const deployed = providerOf(declared([GITHUB, { ...GITLAB, active: true }]))
    expect(deployed.name).toBe('2 providers')
    expect(deployed.title).toBe('GitLab, as deployed. The runtime may pick GitHub instead')
  })

  test('none declared, none read, or one bound but unbounded: provider unknown, and why', () => {
    // a key that names a well-known service tells nothing: only the declaration does
    const titles = [declared(), undefined, declared(undefined, { providersUnbounded: true })].map(
      (integration) => {
        const provider = providerOf(integration)
        expect(provider).toMatchObject({ known: false, name: PROVIDER_UNKNOWN, providers: [] })
        return provider.title
      },
    )
    expect(new Set(titles).size).toBe(3)
  })

  test('one Provider stands first, then several, then none known', () => {
    expect(
      [declared(), declared([GITHUB, GITLAB]), declared([GITHUB])]
        .map(providerOf)
        .map(providerRank),
    ).toEqual([2, 1, 0])
  })
})

describe('an Integration leads with its Provider, its contract quieter', () => {
  test('by its one Provider; by its contract where several or none, how many quieter', () => {
    const github = integrationWords('gitRepository', { key: 'gitRepository', providers: [GITHUB] })
    expect([github.title, github.subtitle]).toEqual(['GitHub', 'Git repository'])
    const several = integrationWords('gitRepository', {
      key: 'gitRepository',
      providers: [GITHUB, GITLAB],
    })
    expect([several.title, several.subtitle]).toEqual(['Git repository', '2 providers'])
    const none = integrationWords('gitRepository', { key: 'gitRepository' })
    expect([none.title, none.subtitle]).toEqual(['Git repository', PROVIDER_UNKNOWN])
  })

  test('its mark: the initials of its name, two at most, a word’s inner capital its own', () => {
    expect(
      ['GitHub', 'AI Gateway', 'Stripe', 'OpenAI', 'acme-ledger', 'Google Cloud Storage'].map(
        monogram,
      ),
    ).toEqual(['GH', 'AG', 'S', 'OA', 'AL', 'GC'])
  })
})

describe('a call reads as the Provider, the operation, the contract', () => {
  const integrations: IntegrationLink[] = [
    {
      key: 'git',
      operations: [{ name: 'repository.read', replay: ['safe'] }],
    },
    {
      key: 'gitRepository',
      providers: [GITHUB],
      operations: [
        { name: 'readChanges', replay: ['safe'] },
        { name: 'openPullRequest', replay: ['keyed', 'unsafe'] },
      ],
    },
  ]

  test('the longest declared key it starts with is the Integration it calls', () => {
    const call = integrationCall(integrations, 'gitRepository.readChanges')
    expect(call).toMatchObject({
      target: 'integration.gitRepository',
      contract: 'Git repository',
      operation: 'readChanges',
      retry: 'safe',
    })
    expect(callWords(call)).toBe('GitHub · readChanges · Git repository')
    expect(integrationCall(integrations, 'git.repository.read').operation).toBe('repository.read')
  })

  test('an undeclared Integration is said by its contract, its Provider unknown', () => {
    const call = integrationCall(integrations, 'paymentGateway.charge')
    expect(callWords(call)).toBe('Payment gateway · charge · provider unknown')
    expect(call.retry).toBe('unknown')
  })

  test('of several decisions, the worst stands for the operation', () => {
    expect(retrySafetyOf(['keyed', 'unsafe'])).toBe('unsafe')
    expect(retrySafetyOf(['safe', 'keyed'])).toBe('keyed')
    expect(retrySafetyOf([])).toBe('unknown')
  })
})
