import type { IntegrationLink } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import {
  callWords,
  contractName,
  integrationCall,
  PROVIDER_UNKNOWN,
  providerOf,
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

describe('what backs an Integration is what its runtime declares, never guessed', () => {
  const declared = (provider?: IntegrationLink['provider']): IntegrationLink => ({
    key: 'gitRepository',
    ...(provider === undefined ? {} : { provider }),
  })

  test('a declared Provider by its name, its id where only that is read', () => {
    expect(providerOf(declared({ id: 'github', name: 'GitHub' }))).toMatchObject({
      known: true,
      name: 'GitHub',
    })
    expect(providerOf(declared({ id: 'github' }))).toMatchObject({ known: true, name: 'github' })
  })

  test('none declared, none read, or one bound but unread: provider unknown, and why', () => {
    // a key that names a well-known service tells nothing: only the declaration does
    const titles = [declared(), undefined, declared({ file: 'src/runtime.ts', line: 4 })].map(
      (integration) => {
        const provider = providerOf(integration)
        expect(provider).toMatchObject({ known: false, name: PROVIDER_UNKNOWN })
        return provider.title
      },
    )
    expect(new Set(titles).size).toBe(3)
  })
})

describe('a call reads as the contract, the operation, the Provider', () => {
  const integrations: IntegrationLink[] = [
    {
      key: 'git',
      operations: [{ name: 'repository.read', replay: ['safe'] }],
    },
    {
      key: 'gitRepository',
      provider: { id: 'github', name: 'GitHub' },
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
    expect(callWords(call)).toBe('Git repository · readChanges · GitHub')
    expect(integrationCall(integrations, 'git.repository.read').operation).toBe('repository.read')
  })

  test('an undeclared Integration is still said by its contract, its Provider unknown', () => {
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
