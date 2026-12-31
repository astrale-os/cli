import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** @evidence TEST-CLI-CONNECTION-NAMES-OUTDATED-IDENTITY */
test('a refused root identity whose key the Instance no longer publishes is said to be out of date', async () => {
  const home = await mkdtemp(join(tmpdir(), 'astrale-outdated-identity-'))
  try {
    const child = Bun.spawn(['bun', join(import.meta.dir, 'fixtures/outdated-identity.ts')], {
      env: { ...process.env, ASTRALE_HOME: home, NO_UPDATE_NOTIFIER: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(exit, stderr).toBe(0)
    const { kernel, ...results } = JSON.parse(stdout)
    const refusal = (code: number) => ({ code, message: 'refused' })
    expect(results).toEqual({
      current: refusal(2002),
      both: refusal(2002),
      changed: {
        code: 'IDENTITY_OUTDATED',
        message: `Identity "copy-root" is out of date: ${kernel} no longer uses the key it was exported with.`,
        hint: `Import it again with \`astrale instance root import ${new URL(kernel).host}\`, or from a new export.`,
      },
      otherRefusal: refusal(2004),
      offline: refusal(2002),
    })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
