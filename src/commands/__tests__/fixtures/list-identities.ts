/**
 * Subprocess fixture for domain-list-instance.test.ts: what `domain list` answers through the real
 * registry connection, on a machine without any identity (`none`), with one that is not the default
 * (`undefaulted`), or whose default names one that is gone (`gone`).
 *
 * Env: ASTRALE_HOME (required). Stdout: the refusal, or how the registry was read, as JSON.
 */
import { createIdentity } from '../../../identity/registry'
import { updateIdentityStore } from '../../../state'
import { listInstalled } from '../../domain/installed-list'

const machine = process.argv[2]
if (machine !== 'none') {
  await createIdentity('ada')
  await updateIdentityStore((store) => ({
    next: { ...store, default: machine === 'gone' ? 'bob' : '' },
    value: undefined,
  }))
}

const url = 'https://crm.example'
const digest = (seed: string) => `sha256:${seed.repeat(64)}`
const release = {
  origin: 'crm.example',
  revision: digest('1'),
  issuer: url,
  url,
  pin: { kind: 'release', release: digest('2'), build: digest('3') },
  inFlight: [],
}
const said = await listInstalled({ url: 'https://kernel.example', creds: 'credential' } as never, {
  installed: async () => ({
    kernel: 'https://kernel.example',
    releases: [release as never],
    compatibility: new Map(),
  }),
  record: async () => undefined,
}).then(
  ({ registry }) => ({ registry }),
  ({ code, message, hint }: { code: string; message: string; hint?: string }) => ({
    code,
    message,
    hint,
  }),
)
console.log(JSON.stringify(said))
