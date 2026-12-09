import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { compareVersions, proposal } from './studio-bump.mjs'

describe('Studio bump', () => {
  it('orders versions by semver precedence', () => {
    const ordered = [
      '0.1.0-beta.0',
      '0.1.0-beta.2',
      '0.1.0-beta.10',
      '0.1.0-rc.1',
      '0.1.0',
      '0.1.1-beta.0',
      '0.2.0',
      '1.0.0',
    ]
    assert.deepEqual([...ordered].reverse().sort(compareVersions), ordered)
    assert.equal(compareVersions('0.1.0-beta.1', '0.1.0-beta.1'), 0)
  })

  it('proposes the newest of what Studio announced and its dist-tags, only when newer', () => {
    const tags = { latest: '0.1.0', beta: '0.2.0-beta.1' }
    assert.deepEqual(proposal({ pin: '0.1.0', tags }), { moved: true, version: '0.2.0-beta.1' })
    assert.deepEqual(proposal({ pin: '0.1.0', released: '0.2.0-beta.2', tags }), {
      moved: true,
      version: '0.2.0-beta.2',
    })
    // an announcement older than the pin, replayed, proposes nothing
    assert.equal(proposal({ pin: '0.3.0', released: '0.2.0-beta.2', tags }).moved, false)
  })

  it('proposes what a person names, older than the pin too', () => {
    assert.deepEqual(proposal({ pin: '0.2.0', version: '0.1.0', tags: {} }), {
      moved: true,
      version: '0.1.0',
    })
    assert.equal(proposal({ pin: '0.2.0', version: '0.2.0', tags: {} }).moved, false)
    assert.throws(() => proposal({ pin: '0.2.0', version: '^0.2.0' }), /not an exact version/u)
  })

  it('replaces the archive packed before the first publication, once Studio is on npm', () => {
    const pin = 'file:vendor/astrale-os-studio-0.1.0-beta.0.tgz'
    assert.deepEqual(proposal({ pin, tags: undefined }), {
      moved: false,
      reason: '@astrale-os/studio is not on npm yet',
    })
    assert.deepEqual(proposal({ pin, tags: { beta: '0.1.0-beta.0' } }), {
      moved: true,
      version: '0.1.0-beta.0',
    })
  })

  it('never pins the 0.0.0 placeholder that holds latest until the first release', () => {
    const pin = 'file:vendor/astrale-os-studio-0.1.0-beta.0.tgz'
    assert.deepEqual(proposal({ pin, tags: { latest: '0.0.0' } }), {
      moved: false,
      reason: '@astrale-os/studio is not on npm yet',
    })
    assert.equal(proposal({ pin, released: '0.0.0', tags: { latest: '0.0.0' } }).moved, false)
    const tags = { latest: '0.0.0', beta: '0.1.0-beta.1' }
    assert.deepEqual(proposal({ pin, tags }), { moved: true, version: '0.1.0-beta.1' })
    assert.equal(proposal({ pin: '0.1.0-beta.1', tags }).moved, false)
    assert.throws(() => proposal({ pin, version: '0.0.0', tags }), /placeholder/u)
  })
})
