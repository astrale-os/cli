import { afterEach, expect, spyOn, test } from 'bun:test'

import { announceCaller, callerChoice, callerLine, forgetAnnouncedCallers } from '../caller'

const target = { slug: 'erp-demo', url: 'https://erp-demo.eu.astrale.ai' }
const readDefault = async () => ({ name: 'marc' })

afterEach(() => forgetAnnouncedCallers())

test('the account resolves as the credential does: --as, then the bookmark, then the CLI default', async () => {
  expect(await callerChoice({ as: 'bot' }, { defaultIdentity: 'owner' }, readDefault)).toEqual({
    identity: 'bot',
    source: 'as',
  })
  expect(await callerChoice({}, { defaultIdentity: 'owner' }, readDefault)).toEqual({
    identity: 'owner',
    source: 'bookmark',
  })
  expect(await callerChoice({}, {}, readDefault)).toEqual({ identity: 'marc', source: 'default' })
  expect(await callerChoice({ creds: 'jwt' }, {}, readDefault)).toEqual({ source: 'creds' })
  expect(await callerChoice({ anonymous: true }, {}, readDefault)).toEqual({ source: 'anonymous' })
  // With --root, --as is who asks Admin, never who calls the instance.
  expect(await callerChoice({ root: true, as: 'owner' }, {}, readDefault)).toEqual({
    source: 'root',
  })
})

test('the line names the instance, the account and where the choice came from', () => {
  expect(callerLine(target, { identity: 'bot', source: 'as' })).toBe(
    '→ erp-demo.eu.astrale.ai · as bot (--as)',
  )
  expect(callerLine(target, { source: 'root' })).toBe('→ erp-demo.eu.astrale.ai · as root (--root)')
  expect(callerLine(target, { identity: 'owner', source: 'bookmark' })).toBe(
    '→ erp-demo.eu.astrale.ai · as owner (default of the erp-demo.eu.astrale.ai bookmark)',
  )
  expect(
    callerLine({ url: 'https://kernel.example.com/' }, { identity: 'marc', source: 'default' }),
  ).toBe('→ kernel.example.com · as marc (CLI default, `astrale use`)')
})

test('an agent on a default account, with several accounts signed in, is warned to pass --as', async () => {
  const stderr = spyOn(console, 'error').mockImplementation(() => {})
  const write = spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    await announceCaller(
      { json: true },
      target,
      { identity: 'marc', source: 'default' },
      async () => 2,
    )
    expect(stderr.mock.calls.flat().join(' ')).toContain('no --as. Pass --as marc')
    // said once per process
    await announceCaller(
      { json: true },
      target,
      { identity: 'marc', source: 'default' },
      async () => 2,
    )
    expect(stderr).toHaveBeenCalledTimes(1)
    // a machine naming its instance and its account hears nothing
    await announceCaller(
      { json: true, instance: 'erp-demo' },
      target,
      { identity: 'bot', source: 'as' },
      async () => 2,
    )
    expect(write).not.toHaveBeenCalled()
    // an explicit --as without -i is stated
    await announceCaller({ json: true }, target, { identity: 'bot', source: 'as' }, async () => 2)
    expect(write.mock.calls.flat().join('')).toContain('→ erp-demo.eu.astrale.ai · as bot (--as)')
    expect(stderr).toHaveBeenCalledTimes(1)
  } finally {
    stderr.mockRestore()
    write.mockRestore()
  }
})

test('one signed-in account is no ambiguity: the default is only stated', async () => {
  const stderr = spyOn(console, 'error').mockImplementation(() => {})
  const write = spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    await announceCaller(
      { json: true },
      target,
      { identity: 'marc', source: 'default' },
      async () => 1,
    )
    expect(stderr).not.toHaveBeenCalled()
    expect(write.mock.calls.flat().join('')).toContain('CLI default')
  } finally {
    stderr.mockRestore()
    write.mockRestore()
  }
})

test('a machine naming its account hears nothing about the Admin a command reaches by itself', async () => {
  const write = spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    const admin = { slug: 'admin', url: 'https://admin.astrale.ai' }
    await announceCaller({ json: true }, admin, { identity: 'bot', source: 'as' }, async () => 2, {
      admin: true,
    })
    expect(write).not.toHaveBeenCalled()
  } finally {
    write.mockRestore()
  }
})
