import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const platforms = [
  { os: 'darwin', arch: 'arm64', unameS: 'Darwin', unameM: 'arm64' },
  { os: 'darwin', arch: 'x64', unameS: 'Darwin', unameM: 'x86_64' },
  { os: 'linux', arch: 'arm64', unameS: 'Linux', unameM: 'aarch64' },
  { os: 'linux', arch: 'x64', unameS: 'Linux', unameM: 'x86_64' },
]

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'astrale-install-script-'))
  const release = join(root, 'release')
  const payload = join(root, 'payload')
  const fakeBin = join(root, 'fake-bin')
  mkdirSync(payload, { recursive: true })
  mkdirSync(release, { recursive: true })
  mkdirSync(fakeBin, { recursive: true })

  writeFileSync(
    join(payload, 'astrale'),
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 1.0.0-beta.test; exit 0; fi\nprintf "%s\\n" "$*" >> "$ASTRALE_TEST_INVOCATIONS"\nif [ -n "${ASTRALE_TEST_TERMINAL:-}" ]; then printf "%s\\n" "$(tty)" > "$ASTRALE_TEST_TERMINAL"; fi\n',
  )
  chmodSync(join(payload, 'astrale'), 0o755)

  const checksums = []
  const assets = {}
  for (const { os, arch } of platforms) {
    const name = `astrale-${os}-${arch}.tar.gz`
    const path = join(release, name)
    execFileSync('tar', ['-C', payload, '-czf', path, 'astrale'])
    const sha256 = execFileSync('shasum', ['-a', '256', path], { encoding: 'utf8' }).split(
      /\s+/u,
    )[0]
    checksums.push(`${sha256}  ${name}`)
    assets[`${os}-${arch}`] = { name, sha256 }
  }
  writeFileSync(join(release, 'sha256sums.txt'), `${checksums.join('\n')}\n`)
  writeFileSync(
    join(release, 'manifest.json'),
    JSON.stringify(
      {
        version: '1.0.0-beta.test',
        binaryVersion: '1.0.0-beta.test',
        channel: 'beta',
        repo: 'astrale-os/cli',
        assets,
      },
      null,
      2,
    ),
  )
  writeFileSync(
    join(fakeBin, 'uname'),
    '#!/bin/sh\nif [ "$1" = "-s" ]; then printf "%s\\n" "$ASTRALE_TEST_UNAME_S"; else printf "%s\\n" "$ASTRALE_TEST_UNAME_M"; fi\n',
  )
  writeFileSync(
    join(fakeBin, 'mv'),
    '#!/bin/sh\nif [ "${ASTRALE_TEST_FAIL_METADATA:-}" = "1" ] && [ "${2:-}" = "$ASTRALE_HOME/install.json" ]; then exit 1; fi\nexec /bin/mv "$@"\n',
  )
  chmodSync(join(fakeBin, 'uname'), 0o755)
  chmodSync(join(fakeBin, 'mv'), 0o755)
  return { root, release, fakeBin }
}

function installEnvironment(owner, platform, name) {
  const install = join(owner.root, `install-${name}`)
  const state = join(owner.root, `state-${name}`)
  const invocations = join(owner.root, `invocations-${name}.log`)
  return {
    install,
    state,
    invocations,
    env: {
      ...process.env,
      PATH: `${owner.fakeBin}:${process.env.PATH}`,
      ASTRALE_DOWNLOAD_BASE: `file://${owner.release}`,
      ASTRALE_INSTALL_DIR: install,
      ASTRALE_HOME: state,
      ASTRALE_TEST_INVOCATIONS: invocations,
      ASTRALE_TEST_UNAME_S: platform.unameS,
      ASTRALE_TEST_UNAME_M: platform.unameM,
    },
  }
}

function runInstaller(environment) {
  return spawnSync('sh', ['install.sh'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: environment.env,
  })
}

test('current installer places only astrale on all four platforms without a companion', () => {
  const owner = fixture()
  try {
    for (const platform of platforms) {
      const environment = installEnvironment(owner, platform, `${platform.os}-${platform.arch}`)
      const result = runInstaller(environment)
      assert.equal(result.status, 0, result.stderr)
      const binary = join(environment.install, 'astrale')
      assert.equal(execFileSync(binary, ['--version'], { encoding: 'utf8' }), '1.0.0-beta.test\n')
      assert.equal(statSync(binary).mode & 0o777, 0o755)
      const metadata = JSON.parse(readFileSync(join(environment.state, 'install.json'), 'utf8'))
      assert.equal(metadata.version, '1.0.0-beta.test')
      assert.equal(metadata.bin, binary)
      assert.equal(metadata.cohort, undefined)
      assert.equal(existsSync(join(environment.install, 'astrale-cloudflared')), false)
      assert.equal(existsSync(join(environment.state, 'licenses')), false)
      assert.equal(existsSync(join(environment.install, '.astrale-install.lock')), false)
    }
  } finally {
    rmSync(owner.root, { recursive: true, force: true })
  }
})

test('single-binary migration preserves inert companion files and rolls back on metadata failure', () => {
  const owner = fixture()
  try {
    const environment = installEnvironment(owner, platforms[0], 'migration')
    mkdirSync(environment.install, { recursive: true })
    mkdirSync(join(environment.state, 'licenses'), { recursive: true })
    const binary = join(environment.install, 'astrale')
    const companion = join(environment.install, 'astrale-cloudflared')
    const license = join(environment.state, 'licenses', 'cloudflared.txt')
    const metadata = join(environment.state, 'install.json')
    writeFileSync(binary, '#!/bin/sh\necho previous\n', { mode: 0o755 })
    writeFileSync(companion, 'retained provider')
    writeFileSync(license, 'retained license')
    writeFileSync(
      metadata,
      JSON.stringify({
        method: 'script',
        bin: binary,
        version: 'previous',
        cohort: { schemaVersion: 2, binaryVersion: 'previous', cloudflaredVersion: '2026.8.2' },
      }),
    )
    const before = [binary, companion, license, metadata].map((path) => readFileSync(path))
    const rejected = runInstaller({
      ...environment,
      env: { ...environment.env, ASTRALE_TEST_FAIL_METADATA: '1' },
    })
    assert.notEqual(rejected.status, 0)
    assert.match(rejected.stderr, /previous installation was restored/u)
    assert.deepEqual(
      [binary, companion, license, metadata].map((path) => readFileSync(path)),
      before,
    )
    const installed = runInstaller(environment)
    assert.equal(installed.status, 0, installed.stderr)
    assert.equal(execFileSync(binary, ['--version'], { encoding: 'utf8' }), '1.0.0-beta.test\n')
    assert.equal(JSON.parse(readFileSync(metadata, 'utf8')).cohort, undefined)
    assert.deepEqual(
      [companion, license].map((path) => readFileSync(path)),
      before.slice(1, 3),
    )
  } finally {
    rmSync(owner.root, { recursive: true, force: true })
  }
})

test('installer writes git-remote-astrale next to astrale, running its git helper mode', () => {
  const owner = fixture()
  try {
    const environment = installEnvironment(owner, platforms[0], 'git-helper')
    const installed = runInstaller(environment)
    assert.equal(installed.status, 0, installed.stderr)
    const helper = join(environment.install, 'git-remote-astrale')
    assert.equal(
      readFileSync(helper, 'utf8'),
      '#!/bin/sh\n# Git remote helper for astrale:: URLs, installed with the Astrale CLI.\nexec "$(dirname "$0")/astrale" __git-remote-helper "$@"\n',
    )
    assert.equal(statSync(helper).mode & 0o111, 0o111)
  } finally {
    rmSync(owner.root, { recursive: true, force: true })
  }
})

test('installer tells a person without git how to install it, macOS stub included', () => {
  const owner = fixture()
  try {
    const run = (platform, name, xcodeSelect) => {
      const environment = installEnvironment(owner, platform, name)
      const tools = join(owner.root, `tools-${name}`)
      mkdirSync(tools, { recursive: true })
      // /usr/bin/git without the Command Line Tools is the macOS stub: xcode-select -p fails.
      writeFileSync(join(tools, 'xcode-select'), `#!/bin/sh\nexit ${xcodeSelect}\n`)
      chmodSync(join(tools, 'xcode-select'), 0o755)
      const result = runInstaller({
        ...environment,
        env: { ...environment.env, PATH: `${owner.fakeBin}:${tools}:/usr/bin:/bin` },
      })
      assert.equal(result.status, 0, result.stderr)
      return result.stdout
    }
    const stub = run(platforms[0], 'git-stub', 2)
    assert.match(stub, /git is not installed/u)
    assert.match(stub, /xcode-select --install/u)
    assert.doesNotMatch(run(platforms[0], 'git-tools', 0), /git is not installed/u)
    assert.doesNotMatch(run(platforms[3], 'git-linux', 0), /git is not installed/u)
  } finally {
    rmSync(owner.root, { recursive: true, force: true })
  }
})

test('current installer rejects corrupt downloads and unsupported or mixed manifest formats before replacement', () => {
  const owner = fixture()
  try {
    const environment = installEnvironment(owner, platforms[0], 'invalid-current')
    assert.equal(runInstaller(environment).status, 0)
    const binary = join(environment.install, 'astrale')
    const metadata = join(environment.state, 'install.json')
    const before = [binary, metadata].map((path) => readFileSync(path))
    const manifestPath = join(owner.release, 'manifest.json')
    const original = JSON.parse(readFileSync(manifestPath, 'utf8'))
    for (const [extra, message] of [
      [{ schemaVersion: 3 }, /Unsupported release manifest schemaVersion/u],
      [{ schemaVersion: 2 }, /Unsupported release manifest schemaVersion/u],
      [{ binaryVersion: 'not-the-compiled-version' }, /version does not match/u],
    ]) {
      writeFileSync(manifestPath, JSON.stringify({ ...original, ...extra }, null, 2))
      const rejected = runInstaller(environment)
      assert.notEqual(rejected.status, 0)
      assert.match(rejected.stderr, message)
      assert.deepEqual(
        [binary, metadata].map((path) => readFileSync(path)),
        before,
      )
    }
    writeFileSync(manifestPath, JSON.stringify(original, null, 2))
    writeFileSync(join(owner.release, 'astrale-darwin-arm64.tar.gz'), 'corrupt archive')
    const corrupt = runInstaller(environment)
    assert.notEqual(corrupt.status, 0)
    assert.match(corrupt.stderr, /Checksum mismatch/u)
    assert.deepEqual(
      [binary, metadata].map((path) => readFileSync(path)),
      before,
    )
  } finally {
    rmSync(owner.root, { recursive: true, force: true })
  }
})

test('installer excludes a live writer, recovers a dead owner, and fails closed on malformed evidence', () => {
  const owner = fixture()
  try {
    const environment = installEnvironment(owner, platforms[0], 'locking')
    assert.equal(runInstaller(environment).status, 0)
    const before = readFileSync(join(environment.install, 'astrale'))
    const lock = join(environment.install, '.astrale-install.lock')

    mkdirSync(lock)
    writeFileSync(join(lock, 'owner'), `${process.pid} live-owner\n`)
    const concurrent = runInstaller(environment)
    assert.notEqual(concurrent.status, 0)
    assert.match(concurrent.stderr, /Another Astrale install or update is running/u)
    assert.deepEqual(readFileSync(join(environment.install, 'astrale')), before)

    rmSync(lock, { recursive: true })
    mkdirSync(lock)
    writeFileSync(join(lock, 'owner'), '99999999 dead-owner\n')
    const recovered = runInstaller(environment)
    assert.equal(recovered.status, 0, recovered.stderr)
    assert.equal(statSync(lock, { throwIfNoEntry: false }), undefined)

    mkdirSync(lock)
    writeFileSync(join(lock, 'owner'), 'unknown\n')
    const malformed = runInstaller(environment)
    assert.notEqual(malformed.status, 0)
    assert.match(malformed.stderr, /Invalid Astrale install lock/u)
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), 'unknown\n')
  } finally {
    rmSync(owner.root, { recursive: true, force: true })
  }
})

test('installer rejects an archive outside the exact archive closure before replacing files', () => {
  const owner = fixture()
  try {
    const environment = installEnvironment(owner, platforms[0], 'closure')
    assert.equal(runInstaller(environment).status, 0)
    const installed = readFileSync(join(environment.install, 'astrale'))
    const asset = join(owner.release, 'astrale-darwin-arm64.tar.gz')
    const payload = join(owner.root, 'bad-payload')
    mkdirSync(payload)
    writeFileSync(join(payload, 'extra'), 'unexpected')
    execFileSync('tar', ['-C', payload, '-czf', asset, 'extra'])
    const sha256 = execFileSync('shasum', ['-a', '256', asset], { encoding: 'utf8' }).split(
      /\s+/u,
    )[0]
    const lines = readFileSync(join(owner.release, 'sha256sums.txt'), 'utf8')
      .trim()
      .split('\n')
      .map((line) =>
        line.endsWith('astrale-darwin-arm64.tar.gz')
          ? `${sha256}  astrale-darwin-arm64.tar.gz`
          : line,
      )
    writeFileSync(join(owner.release, 'sha256sums.txt'), `${lines.join('\n')}\n`)

    const rejected = runInstaller(environment)
    assert.notEqual(rejected.status, 0)
    assert.match(rejected.stderr, /invalid archive closure/u)
    assert.deepEqual(readFileSync(join(environment.install, 'astrale')), installed)
  } finally {
    rmSync(owner.root, { recursive: true, force: true })
  }
})

/** Intercept only transport, without network access: the real installer builds every URL. */
function githubTransport(owner, pointerVersion) {
  const curl = join(owner.fakeBin, 'curl')
  writeFileSync(
    curl,
    [
      '#!/bin/sh',
      'printf "%s\\n" "$2" >> "$ASTRALE_TEST_URLS"',
      'case "$2" in',
      '  https://raw.githubusercontent.com/astrale-os/cli/release-channels/*/manifest.json)',
      '    sed "s/\\"version\\": \\"[^\\"]*\\"/\\"version\\": \\"$ASTRALE_TEST_POINTER\\"/" "$ASTRALE_TEST_RELEASE/manifest.json" > "$4" ;;',
      '  *) cp "$ASTRALE_TEST_RELEASE/${2##*/}" "$4" ;;',
      'esac',
      '',
    ].join('\n'),
  )
  chmodSync(curl, 0o755)
  return (target, name) => {
    delete target.env.ASTRALE_DOWNLOAD_BASE
    const urls = join(owner.root, `urls-${name}`)
    const result = spawnSync('sh', ['install.sh'], {
      encoding: 'utf8',
      env: {
        ...target.env,
        ASTRALE_TEST_URLS: urls,
        ASTRALE_TEST_RELEASE: owner.release,
        ASTRALE_TEST_POINTER: pointerVersion,
      },
    })
    return { result, urls: readFileSync(urls, 'utf8').trim().split('\n') }
  }
}

test('bare installs resolve latest and retain its channel; explicit beta still works', (t) => {
  const owner = fixture()
  t.after(() => rmSync(owner.root, { recursive: true, force: true }))
  const install = githubTransport(owner, '1.0.0-beta.test')
  const download = 'https://github.com/astrale-os/cli/releases/download'
  for (const channel of ['latest', 'beta']) {
    const manifestPath = join(owner.release, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, channel }, null, 2))
    const target = installEnvironment(owner, platforms[0], channel)
    delete target.env.ASTRALE_VERSION
    delete target.env.ASTRALE_CHANNEL
    if (channel === 'beta') target.env.ASTRALE_CHANNEL = 'beta'
    const { result, urls } = install(target, channel)
    assert.equal(result.status, 0, result.stderr)
    // The channel pointer names the version; every installed byte comes from its version release.
    assert.equal(
      urls[0],
      `https://raw.githubusercontent.com/astrale-os/cli/release-channels/${channel}/manifest.json`,
    )
    assert.ok(urls.slice(1).every((url) => url.startsWith(`${download}/cli/v1.0.0-beta.test/`)))
    assert.equal(
      JSON.parse(readFileSync(join(target.state, 'install.json'), 'utf8')).channel,
      channel,
    )
  }
})

test('installer refuses a version release that describes another version', (t) => {
  const owner = fixture()
  t.after(() => rmSync(owner.root, { recursive: true, force: true }))
  const install = githubTransport(owner, '1.0.0-beta.other')
  const target = installEnvironment(owner, platforms[0], 'mismatch')
  delete target.env.ASTRALE_VERSION
  delete target.env.ASTRALE_CHANNEL
  const { result, urls } = install(target, 'mismatch')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /describes another version/u)
  assert.ok(urls.slice(1).every((url) => url.includes('/cli/v1.0.0-beta.other/')))
  assert.equal(existsSync(join(target.install, 'astrale')), false)
})

test('the skills question reads the terminal by its own name, never /dev/tty', (t) => {
  const owner = fixture()
  t.after(() => rmSync(owner.root, { recursive: true, force: true }))
  const { env, invocations } = installEnvironment(owner, platforms[3], 'terminal')
  delete env.CI
  delete env.CONTINUOUS_INTEGRATION
  // The installed binary records the terminal it was given: `tty` says /dev/tty for /dev/tty itself.
  env.ASTRALE_TEST_TERMINAL = join(owner.root, 'terminal')
  // As `curl | sh` runs it: the script on standard input, in a session whose terminal is a new one.
  const session = [
    'import os, pty, sys',
    'pid, fd = pty.fork()',
    'if pid == 0: os.execvp("sh", ["sh", "-c", "cat install.sh | sh"])',
    'try:',
    '  while os.read(fd, 1024): pass',
    'except OSError: pass',
    'sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))',
  ].join('\n')
  const result = spawnSync('python3', ['-c', session], { encoding: 'utf8', env })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readFileSync(invocations, 'utf8'), 'skills configure --source install\n')
  assert.match(readFileSync(env.ASTRALE_TEST_TERMINAL, 'utf8'), /^\/dev\/(?:pts\/|ttys)\d+\n$/u)
})
