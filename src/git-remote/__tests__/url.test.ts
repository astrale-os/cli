import { describe, expect, test } from 'bun:test'

import { domainsRepositoryPath, gitUrl, instanceRootUrl, parseGitUrl } from '../url'

const PATH = '/:repositories.astrale.ai~"repositories.astrale.ai:class.repository"(domains)'

describe('parseGitUrl', () => {
  test('splits the instance and the Kernel path of the canonical URL', () => {
    expect(parseGitUrl(`https://marc.eu.astrale.ai${PATH}`)).toEqual({
      instanceUrl: 'https://marc.eu.astrale.ai',
      path: PATH,
      origin: 'repositories.astrale.ai',
    })
  })

  test('accepts the astrale:: prefix, a trailing slash and a percent-encoded path', () => {
    const encoded = `astrale::https://Marc.EU.astrale.ai${encodeURI(PATH)}/`
    expect(parseGitUrl(encoded)).toMatchObject({
      instanceUrl: 'https://marc.eu.astrale.ai',
      path: PATH,
    })
  })

  test('takes the origin of the path, so any Domain with git Functions works', () => {
    expect(
      parseGitUrl(
        'https://x.test/:repositories.astrale.ai~"repositories.astrale.ai:class.repository"(a)',
      ).origin,
    ).toBe('repositories.astrale.ai')
  })

  test('accepts a node id after the instance', () => {
    expect(parseGitUrl('https://x.test/@abc123')).toMatchObject({
      path: '@abc123',
      origin: 'repositories.astrale.ai',
    })
  })

  test('keeps a local port and http for a development Kernel', () => {
    expect(parseGitUrl(`http://localhost:8787${PATH}`).instanceUrl).toBe('http://localhost:8787')
  })

  test.each([
    ['ssh://x.test/repo', /must start with https/],
    ['https://x.test', /names no repository/],
    ['https://x.test/', /names no repository/],
    [`https://token@x.test${PATH}`, /user name or a token/],
    ['https://x.test/not a path', /not a Kernel path/],
    ['https://x.test/:repositories.astrale.ai:function.gitUploadPack', /not a callable/],
    ['https://x.test/%E0%A4%A', /percent-encoding/],
  ])('refuses %s', (url, message) => {
    expect(() => parseGitUrl(url)).toThrow(message)
  })
})

test('the Domains repository path and its Git URL', () => {
  expect(domainsRepositoryPath()).toBe(PATH)
  expect(gitUrl('https://marc.eu.astrale.ai/', PATH)).toBe(
    `astrale::https://marc.eu.astrale.ai${PATH}`,
  )
})

test('instanceRootUrl turns the Kernel URL of a routed instance back into the browser address', () => {
  expect(instanceRootUrl('https://marc.eu.astrale.ai/api')).toBe('https://marc.eu.astrale.ai')
  expect(instanceRootUrl('https://acme.on.astrale.cloud/api')).toBe('https://acme.on.astrale.cloud')
  expect(instanceRootUrl('https://kernel.example.com/')).toBe('https://kernel.example.com')
  expect(instanceRootUrl('http://localhost:8787')).toBe('http://localhost:8787')
})
